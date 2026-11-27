from datetime import datetime, timezone
from pymongo.collection import Collection

MODEL_NAMES = (
    "aircraft_recommendation",
    "charter_pricing",
    "demand_forecasting",
    "customer_intelligence",
    "aircraft_suitability_classifier",
)
STATUSES = (
    "not_trained", "insufficient_data", "queued", "training", "trained",
    "evaluation_failed", "deployed", "deprecated", "trained_synthetic_prototype",
)
TRANSITIONS = {
    "not_trained": {"insufficient_data", "queued", "deprecated", "trained_synthetic_prototype"},
    "insufficient_data": {"not_trained", "queued", "deprecated"},
    "queued": {"training", "not_trained", "insufficient_data", "evaluation_failed"},
    "training": {"trained", "evaluation_failed", "insufficient_data"},
    "trained": {"queued", "deployed", "deprecated", "evaluation_failed"},
    "evaluation_failed": {"queued", "not_trained", "deprecated"},
    "deployed": {"deprecated", "queued"},
    "deprecated": {"not_trained"},
    "trained_synthetic_prototype": {"deprecated"},
}


def ensure_registry(collection: Collection) -> None:
    collection.create_index("model_name", unique=True)
    for name in MODEL_NAMES:
        collection.update_one(
            {"model_name": name},
            {"$setOnInsert": {
                "model_name": name,
                "status": "not_trained",
                "current_version": None,
                "versions": [],
                "evaluation_history": [],
                "created_at": datetime.now(timezone.utc),
                "updated_at": datetime.now(timezone.utc),
            }},
            upsert=True,
        )


def set_status(collection: Collection, model_name: str, status: str, **fields):
    if status not in STATUSES:
        raise ValueError("Unknown model status")
    current = collection.find_one({"model_name": model_name})
    if not current:
        ensure_registry(collection)
        current = collection.find_one({"model_name": model_name})
    previous = current["status"]
    if status != previous and status not in TRANSITIONS[previous]:
        raise ValueError(f"Invalid model lifecycle transition: {previous} -> {status}")
    collection.update_one(
        {"model_name": model_name},
        {"$set": {"status": status, "updated_at": datetime.now(timezone.utc), **fields}},
    )
    return collection.find_one({"model_name": model_name}, {"_id": 0})
