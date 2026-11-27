import hashlib
import json
import platform
import random
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Optional

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    log_loss,
    precision_recall_fscore_support,
    roc_auc_score,
)
from sklearn.model_selection import GridSearchCV, StratifiedKFold, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from app.aether.features import CATEGORICAL_FEATURES, FEATURE_COLUMNS, LABEL_CLASSES, NUMERIC_FEATURES
from app.aether.synthetic_data import DATASET_NAME, DEFAULT_ROWS, DEFAULT_SEED, write_dataset
from app.config import AETHER_AIRCRAFT_MODEL_DIR

MODEL_NAME = "aircraft_suitability_classifier"
MODEL_VERSION = "1.0.0"


def _pipeline(estimator):
    numeric = Pipeline([
        ("imputer", SimpleImputer(strategy="median", add_indicator=True)),
        ("scaler", StandardScaler()),
    ])
    categorical = Pipeline([
        ("imputer", SimpleImputer(strategy="constant", fill_value="unknown")),
        ("one_hot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
    ])
    preprocessing = ColumnTransformer([
        ("numeric", numeric, NUMERIC_FEATURES),
        ("categorical", categorical, CATEGORICAL_FEATURES),
    ])
    return Pipeline([("preprocessing", preprocessing), ("classifier", estimator)])


def _metrics(model, features, labels):
    predictions = model.predict(features)
    probabilities = model.predict_proba(features)
    class_order = list(model.classes_)
    labels_in_order = [label for label in LABEL_CLASSES if label in class_order]
    per_precision, per_recall, per_f1, per_support = precision_recall_fscore_support(
        labels, predictions, labels=LABEL_CLASSES, zero_division=0
    )
    one_hot = np.column_stack([(labels == label).astype(int) for label in class_order])
    try:
        auc = float(roc_auc_score(labels, probabilities, labels=class_order, multi_class="ovr", average="macro"))
    except ValueError:
        auc = None
    return {
        "accuracy": float(accuracy_score(labels, predictions)),
        "precision_macro": float(np.mean(per_precision)),
        "recall_macro": float(np.mean(per_recall)),
        "f1_macro": float(f1_score(labels, predictions, average="macro")),
        "f1_weighted": float(f1_score(labels, predictions, average="weighted")),
        "class_metrics": {
            label: {
                "precision": float(per_precision[index]),
                "recall": float(per_recall[index]),
                "f1": float(per_f1[index]),
                "support": int(per_support[index]),
            }
            for index, label in enumerate(LABEL_CLASSES)
        },
        "confusion_matrix_labels": LABEL_CLASSES,
        "confusion_matrix": confusion_matrix(labels, predictions, labels=LABEL_CLASSES).tolist(),
        "classification_report": classification_report(labels, predictions, labels=LABEL_CLASSES, output_dict=True, zero_division=0),
        "roc_auc_ovr_macro": auc,
        "multiclass_brier_score": float(np.mean(np.sum((probabilities - one_hot) ** 2, axis=1))),
        "log_loss": float(log_loss(labels, probabilities, labels=class_order)),
        "sample_count": int(len(labels)),
    }


def _digest(path: Path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _register_mongo(metadata: Dict):
    from pymongo import MongoClient
    from app.config import MONGO_DATABASE, MONGO_URI

    if not MONGO_URI:
        raise RuntimeError("MONGODB_URI is not configured; local artifacts were saved but MongoDB registry was not updated")
    client = MongoClient(MONGO_URI, serverSelectionTimeoutMS=5000, connectTimeoutMS=5000)
    try:
        client.admin.command("ping")
        collection = client[MONGO_DATABASE]["ml_model_registry"]
        collection.create_index("model_name", unique=True)
        now = datetime.now(timezone.utc)
        record = {
            "model_name": MODEL_NAME,
            "status": "trained_synthetic_prototype",
            "current_version": MODEL_VERSION,
            "dataset_type": "synthetic",
            "synthetic_only": True,
            "updated_at": now,
            "prototype_metadata": metadata,
            "versions": [{
                "version": MODEL_VERSION,
                "dataset_version": metadata["dataset_version"],
                "dataset_type": "synthetic",
                "artifact_path": metadata["artifact_path"],
                "training_timestamp": metadata["training_timestamp"],
                "sample_count": metadata["sample_count"],
                "validation_metrics": metadata["validation_metrics"],
                "test_metrics": metadata["test_metrics"],
                "trainer": metadata["trainer"],
                "synthetic_only": True,
            }],
            "evaluation_history": [{
                "version": MODEL_VERSION,
                "dataset_version": metadata["dataset_version"],
                "evaluated_at": metadata["training_timestamp"],
                "dataset_type": "synthetic",
                "metrics": metadata["test_metrics"],
                "synthetic_only": True,
            }],
            "created_at": now,
        }
        collection.update_one({"model_name": MODEL_NAME}, {"$set": record}, upsert=True)
    finally:
        client.close()


def train_model(
    dataset_path: Optional[Path] = None,
    metadata_path: Optional[Path] = None,
    artifact_dir: Optional[Path] = None,
    rows: int = DEFAULT_ROWS,
    seed: int = DEFAULT_SEED,
    register_mongo: bool = False,
) -> Dict:
    """Train candidate classifiers on synthetic examples and save a test-evaluated artifact."""
    random.seed(seed)
    np.random.seed(seed)
    artifact_dir = artifact_dir or Path(AETHER_AIRCRAFT_MODEL_DIR)
    if dataset_path is None:
        dataset_dir = Path(__file__).resolve().parents[2] / "data" / "synthetic"
        generated = write_dataset(dataset_dir, rows=rows, seed=seed)
        dataset_path = Path(generated["dataset_path"])
        metadata_path = Path(generated["metadata_path"])
    else:
        dataset_path = Path(dataset_path)
        metadata_path = Path(metadata_path) if metadata_path else dataset_path.with_suffix(".metadata.json")

    dataset_metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    if dataset_metadata.get("dataset_type") != "synthetic" or dataset_metadata.get("synthetic_only") is not True:
        raise ValueError("Aircraft suitability prototype training requires a clearly marked synthetic dataset")
    frame = pd.read_csv(dataset_path)
    expected_columns = FEATURE_COLUMNS + ["label"]
    if list(frame.columns) != expected_columns:
        raise ValueError("Synthetic dataset schema does not match the versioned feature contract")
    if frame.empty or frame["label"].isna().any() or set(frame["label"].unique()) != set(LABEL_CLASSES):
        raise ValueError("Dataset must have rows and contain every documented label class")
    features = frame[FEATURE_COLUMNS]
    labels = frame["label"]
    if features.dropna(how="all").empty:
        raise ValueError("Dataset has no usable feature values")

    x_train, x_remaining, y_train, y_remaining = train_test_split(
        features, labels, test_size=0.30, random_state=seed, stratify=labels
    )
    x_validation, x_test, y_validation, y_test = train_test_split(
        x_remaining, y_remaining, test_size=0.50, random_state=seed, stratify=y_remaining
    )

    cv = StratifiedKFold(n_splits=3, shuffle=True, random_state=seed)
    candidates = {
        "logistic_regression": (
            LogisticRegression(max_iter=1200, class_weight="balanced", random_state=seed),
            {"classifier__C": [0.5, 2.0]},
        ),
        "random_forest": (
            RandomForestClassifier(class_weight="balanced_subsample", random_state=seed, n_jobs=1, n_estimators=80),
            {"classifier__max_depth": [None, 14], "classifier__min_samples_leaf": [1]},
        ),
        "hist_gradient_boosting": (
            HistGradientBoostingClassifier(random_state=seed),
            {"classifier__max_iter": [80, 120], "classifier__max_leaf_nodes": [15], "classifier__l2_regularization": [0.0]},
        ),
    }

    comparison = {}
    fitted_candidates = {}
    for name, (estimator, grid) in candidates.items():
        search = GridSearchCV(
            _pipeline(estimator), grid, scoring="f1_macro", cv=cv, n_jobs=1, refit=True,
            return_train_score=False, error_score="raise",
        )
        search.fit(x_train, y_train)
        validation = _metrics(search.best_estimator_, x_validation, y_validation)
        comparison[name] = {
            "best_params": search.best_params_,
            "cross_validation_macro_f1_mean": float(search.best_score_),
            "cross_validation_macro_f1_std": float(search.cv_results_["std_test_score"][search.best_index_]),
            "validation_metrics": validation,
        }
        fitted_candidates[name] = (search.best_estimator_, validation)

    selected_name = max(
        comparison,
        key=lambda name: (
            comparison[name]["validation_metrics"]["f1_macro"],
            comparison[name]["validation_metrics"]["class_metrics"]["unsuitable"]["recall"],
            comparison[name]["validation_metrics"]["accuracy"],
        ),
    )
    selected_model, _ = fitted_candidates[selected_name]
    train_validation_x = pd.concat([x_train, x_validation], ignore_index=True)
    train_validation_y = pd.concat([y_train, y_validation], ignore_index=True)
    selected_model.fit(train_validation_x, train_validation_y)
    test_metrics = _metrics(selected_model, x_test, y_test)
    validation_metrics = comparison[selected_name]["validation_metrics"]
    importance = permutation_importance(
        selected_model, x_test, y_test, n_repeats=5, random_state=seed, scoring="f1_macro", n_jobs=1
    )
    feature_importance = [
        {"feature": feature, "importance_mean": float(mean), "importance_std": float(std)}
        for feature, mean, std in sorted(
            zip(FEATURE_COLUMNS, importance.importances_mean, importance.importances_std),
            key=lambda item: item[1], reverse=True,
        )
    ]

    artifact_dir.mkdir(parents=True, exist_ok=True)
    artifact_path = artifact_dir / "model.joblib"
    joblib.dump(selected_model, artifact_path, compress=3)
    now = datetime.now(timezone.utc).isoformat()
    metadata = {
        "model_name": MODEL_NAME,
        "model_version": MODEL_VERSION,
        "model_type": type(selected_model.named_steps["classifier"]).__name__,
        "selected_candidate": selected_name,
        "selection_reason": "Highest validation macro-F1; ties prefer unsuitable-class recall, then accuracy. Test set was not used for selection.",
        "training_timestamp": now,
        "dataset_name": dataset_metadata["dataset_name"],
        "dataset_type": "synthetic",
        "synthetic_only": True,
        "dataset_version": _digest(dataset_path),
        "random_seed": seed,
        "feature_schema": {"features": FEATURE_COLUMNS, "numeric": NUMERIC_FEATURES, "categorical": CATEGORICAL_FEATURES},
        "label_classes": LABEL_CLASSES,
        "sample_count": int(len(frame)),
        "splits": {"train": int(len(x_train)), "validation": int(len(x_validation)), "test": int(len(x_test)), "final_fit": int(len(train_validation_x))},
        "missing_values": {column: int(frame[column].isna().sum()) for column in FEATURE_COLUMNS},
        "candidate_comparison": comparison,
        "validation_metrics": validation_metrics,
        "test_metrics": test_metrics,
        "feature_importance": feature_importance,
        "artifact_path": str(artifact_path.resolve()),
        "model_status": "trained_synthetic_prototype",
        "limitations": [
            "Trained using synthetic examples and labels generated from explicit rules.",
            "Held-out performance measures approximation of synthetic labels, not real charter outcomes.",
            "Balanced synthetic class prevalence makes class probabilities unsuitable as real-world calibrated confidence.",
            "Does not establish aircraft availability, operator acceptance, flight safety, or final charter price.",
            "Speed values are informative features only and synthetic labels do not use speed as an operational safety criterion.",
        ],
        "python_version": platform.python_version(),
        "scikit_learn_version": sklearn.__version__,
        "numpy_version": np.__version__,
        "pandas_version": pd.__version__,
        "trainer": "app.aether.training.train_model",
    }
    (artifact_dir / "metadata.json").write_text(json.dumps(metadata, indent=2, sort_keys=True), encoding="utf-8")
    (artifact_dir / "candidate_comparison.json").write_text(json.dumps(comparison, indent=2, sort_keys=True), encoding="utf-8")
    (artifact_dir / "test_metrics.json").write_text(json.dumps(test_metrics, indent=2, sort_keys=True), encoding="utf-8")
    (artifact_dir / "feature_importance.json").write_text(json.dumps(feature_importance, indent=2, sort_keys=True), encoding="utf-8")
    with (artifact_dir / "confusion_matrix.csv").open("w", encoding="utf-8") as stream:
        stream.write("actual\\predicted," + ",".join(LABEL_CLASSES) + "\n")
        for label, row in zip(LABEL_CLASSES, test_metrics["confusion_matrix"]):
            stream.write(label + "," + ",".join(str(value) for value in row) + "\n")
    (artifact_dir / "training_config.json").write_text(json.dumps({
        "seed": seed,
        "dataset_path": str(dataset_path.resolve()),
        "split": {"train": 0.70, "validation": 0.15, "test": 0.15},
        "cross_validation": {"type": "StratifiedKFold", "splits": 3, "shuffle": True, "scoring": "macro_f1"},
        "candidates": {name: params for name, (_, params) in candidates.items()},
        "selected_candidate": selected_name,
    }, indent=2, sort_keys=True), encoding="utf-8")
    model_card = """# Aircraft Suitability Classifier Model Card\n\n- Status: trained_synthetic_prototype\n- Dataset: synthetic only; generated from documented rules.\n- Intended use: experimental demonstration of a learned suitability-category classifier.\n- Not intended for: aircraft availability, operator acceptance, flight safety, dispatch, or final charter pricing.\n- Evaluation: held-out synthetic test set. Metrics describe learning of synthetic labels only and do not establish performance on real charter outcomes.\n- Probability warning: balanced synthetic class probabilities are not calibrated real-world confidence.\n- Operational facts: aircraft specifications must come from the current SkyLuxe Fleet database.\n- Sensitive data: no customer, booking, or payment data is used in training.\n- Promotion: this prototype cannot be marked production deployed by the general model deployment endpoint.\n"""
    (artifact_dir / "MODEL_CARD.md").write_text(model_card, encoding="utf-8")
    registry_path = artifact_dir.parent / "registry.json"
    registry = {
        "model_name": MODEL_NAME,
        "status": "trained_synthetic_prototype",
        "current_version": MODEL_VERSION,
        "dataset_type": "synthetic",
        "synthetic_only": True,
        "versions": [{
            "version": MODEL_VERSION,
            "dataset_version": metadata["dataset_version"],
            "artifact_path": str(artifact_path.resolve()),
            "training_timestamp": now,
            "sample_count": int(len(frame)),
            "validation_metrics": validation_metrics,
            "test_metrics": test_metrics,
            "trainer": metadata["trainer"],
            "dataset_type": "synthetic",
        }],
        "evaluation_history": [{"version": MODEL_VERSION, "dataset_type": "synthetic", "metrics": test_metrics, "evaluated_at": now}],
    }
    registry_path.parent.mkdir(parents=True, exist_ok=True)
    registry_path.write_text(json.dumps(registry, indent=2, sort_keys=True), encoding="utf-8")
    if register_mongo:
        _register_mongo(metadata)
    return {**metadata, "registry_path": str(registry_path.resolve())}
