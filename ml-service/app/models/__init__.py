"""Capability-specific Python estimators. No trainer is registered by default."""

from app.models.aircraft_recommendation import build_model as build_aircraft_recommendation_model
from app.models.charter_pricing import build_model as build_charter_pricing_model
from app.models.customer_intelligence import build_model as build_customer_intelligence_model
from app.models.demand_forecasting import build_model as build_demand_forecasting_model

MODEL_BUILDERS = {
    "aircraft_recommendation": build_aircraft_recommendation_model,
    "charter_pricing": build_charter_pricing_model,
    "demand_forecasting": build_demand_forecasting_model,
    "customer_intelligence": build_customer_intelligence_model,
}


def build_model(model_name: str):
    """Build an unfitted estimator. Readiness/approval checks remain separate."""
    try:
        return MODEL_BUILDERS[model_name]()
    except KeyError as error:
        raise ValueError(f"Unknown model capability: {model_name}") from error
