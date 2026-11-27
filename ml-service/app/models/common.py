"""Shared preprocessing for capability-specific scikit-learn estimators."""

from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler


def tabular_preprocessor(numeric_features: tuple[str, ...], categorical_features: tuple[str, ...]):
    numeric = Pipeline([
        ("imputer", SimpleImputer(strategy="median", add_indicator=True)),
        ("scaler", StandardScaler()),
    ])
    categorical = Pipeline([
        ("imputer", SimpleImputer(strategy="constant", fill_value="unknown")),
        ("one_hot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
    ])
    return ColumnTransformer([
        ("numeric", numeric, list(numeric_features)),
        ("categorical", categorical, list(categorical_features)),
    ], remainder="drop")


def supervised_pipeline(estimator, numeric_features: tuple[str, ...], categorical_features: tuple[str, ...]):
    return Pipeline([
        ("preprocessing", tabular_preprocessor(numeric_features, categorical_features)),
        ("estimator", estimator),
    ])
