"""Aircraft recommendation ranking prototype contract.

The target is a weak selection label. A displayed but unselected aircraft is not
a reliable negative; this estimator is not trained or deployed by default.
"""

from sklearn.ensemble import RandomForestClassifier

from app.models.common import supervised_pipeline

MODEL_NAME = "aircraft_recommendation"
TARGET_COLUMN = "selected"
LABEL_CAVEAT = "Member selection is a weak exposure label, not a verified suitability outcome."
NUMERIC_FEATURES = (
    "passengers", "capacity", "capacity_surplus", "range_nm", "minimum_range_nm", "hourly_rate",
)
CATEGORICAL_FEATURES = ("aircraft_class", "purpose", "budget_band")


def build_model():
    estimator = RandomForestClassifier(
        n_estimators=300,
        min_samples_leaf=3,
        class_weight="balanced_subsample",
        random_state=2026,
        n_jobs=-1,
    )
    return supervised_pipeline(estimator, NUMERIC_FEATURES, CATEGORICAL_FEATURES)
