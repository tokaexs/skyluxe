"""Consent-filtered RFM segmentation; does not claim churn, CLV, or propensity."""

from sklearn.cluster import KMeans
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

MODEL_NAME = "customer_intelligence"
NUMERIC_FEATURES = (
    "recency_days", "completed_payment_count", "observed_paid_value", "booking_count",
)
MODEL_CAVEAT = "Unsupervised segments only. No future customer outcome labels are available."


def build_model():
    return Pipeline([
        ("imputer", SimpleImputer(strategy="median", add_indicator=True)),
        ("scaler", StandardScaler()),
        ("estimator", KMeans(n_clusters=3, n_init=20, random_state=2026)),
    ])
