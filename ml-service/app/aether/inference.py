import json
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict

import joblib
import pandas as pd

from app.aether.features import FEATURE_COLUMNS
from app.aether.schemas import AircraftSuitabilityRequest
from app.config import AETHER_AIRCRAFT_MODEL_DIR

MODEL_NAME = "aircraft_suitability_classifier"


class ModelUnavailable(RuntimeError):
    pass


@lru_cache(maxsize=1)
def load_artifact(model_dir: str = None):
    model_dir = model_dir or AETHER_AIRCRAFT_MODEL_DIR
    path = Path(model_dir).resolve()
    artifact = path / "model.joblib"
    metadata_file = path / "metadata.json"
    if not artifact.is_file() or not metadata_file.is_file():
        raise ModelUnavailable("The aircraft suitability prototype artifact is not installed.")
    try:
        metadata = json.loads(metadata_file.read_text(encoding="utf-8"))
        if metadata.get("model_name") != MODEL_NAME or metadata.get("dataset_type") != "synthetic" or metadata.get("synthetic_only") is not True:
            raise ModelUnavailable("The installed aircraft model is missing required synthetic-prototype metadata.")
        model = joblib.load(artifact)
        if not hasattr(model, "predict_proba") or list(model.feature_names_in_) != FEATURE_COLUMNS:
            raise ModelUnavailable("The installed artifact does not match the aircraft feature contract.")
        return model, metadata
    except ModelUnavailable:
        raise
    except Exception as error:
        raise ModelUnavailable(f"The aircraft suitability artifact could not be loaded ({type(error).__name__}).") from error


def predict(payload: AircraftSuitabilityRequest) -> Dict[str, Any]:
    model, metadata = load_artifact()
    from app.aether.features import build_feature_row

    feature_row = build_feature_row(payload.request.model_dump(), payload.aircraft.model_dump())
    frame = pd.DataFrame([{column: feature_row.get(column) for column in FEATURE_COLUMNS}], columns=FEATURE_COLUMNS)
    probabilities = model.predict_proba(frame)[0]
    class_probabilities = {
        label: float(probabilities[index])
        for index, label in enumerate(model.classes_)
    }
    return {
        "model": MODEL_NAME,
        "model_version": metadata["model_version"],
        "model_status": "trained_synthetic_prototype",
        "dataset_type": "synthetic",
        "prediction": str(model.classes_[int(probabilities.argmax())]),
        "class_probabilities": class_probabilities,
        "probability_interpretation": "Model probabilities under the balanced synthetic training distribution; not calibrated confidence for real charter outcomes.",
        "limitations": metadata["limitations"],
    }


def status() -> Dict[str, Any]:
    try:
        _, metadata = load_artifact()
        return {
            "model": MODEL_NAME,
            "model_version": metadata["model_version"],
            "model_status": "trained_synthetic_prototype",
            "dataset_type": "synthetic",
            "synthetic_only": True,
            "artifact_available": True,
            "test_metrics": metadata["test_metrics"],
            "limitations": metadata["limitations"],
        }
    except ModelUnavailable as error:
        return {
            "model": MODEL_NAME,
            "model_status": "not_trained",
            "dataset_type": "synthetic",
            "synthetic_only": True,
            "artifact_available": False,
            "message": str(error),
        }
