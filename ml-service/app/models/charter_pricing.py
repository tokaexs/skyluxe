"""Charter paid-price regression contract; never treated as a cost/profit model."""

from sklearn.ensemble import HistGradientBoostingRegressor

from app.models.common import supervised_pipeline

MODEL_NAME = "charter_pricing"
TARGET_COLUMN = "actual_paid_price"
TARGET_CAVEAT = "Observed paid price only; fuel, repositioning, fees, and operating costs are not available."
NUMERIC_FEATURES = (
    "route_distance_nm", "flight_duration_hours", "passengers", "booking_lead_days",
    "departure_month", "departure_weekday",
)
CATEGORICAL_FEATURES = ("aircraft_model",)


def build_model():
    estimator = HistGradientBoostingRegressor(
        max_iter=150,
        learning_rate=0.08,
        l2_regularization=1.0,
        random_state=2026,
    )
    return supervised_pipeline(estimator, NUMERIC_FEATURES, CATEGORICAL_FEATURES)
