"""Route/day search-count forecast contract using only prior-day lag features."""

from sklearn.ensemble import HistGradientBoostingRegressor

from app.models.common import supervised_pipeline

MODEL_NAME = "demand_forecasting"
TARGET_COLUMN = "target_searches"
LEAKAGE_GUARD = "date and target_searches are excluded from input features."
NUMERIC_FEATURES = (
    "weekday", "month", "lag_1_day", "lag_7_days", "rolling_7_days", "history_days_before_target",
)
CATEGORICAL_FEATURES = ("origin", "destination")


def build_model():
    estimator = HistGradientBoostingRegressor(
        max_iter=150,
        learning_rate=0.06,
        l2_regularization=1.0,
        random_state=2026,
    )
    return supervised_pipeline(estimator, NUMERIC_FEATURES, CATEGORICAL_FEATURES)
