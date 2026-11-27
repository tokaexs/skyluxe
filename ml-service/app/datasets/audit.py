from datetime import datetime, timezone
import hashlib
import json
from typing import Any
from pymongo.database import Database
from app.datasets.builders import (
    build_charter_pricing_rows,
    build_customer_feature_rows,
    build_demand_rows,
    build_recommendation_rows,
)
from app.datasets.quality import validate_rows
from app.datasets.splitting import assert_no_target_leakage

SOURCE_FIELDS = {
    "fleets": ("model", "range", "capacity", "hourlyRate", "classType"),
    "bookings": ("user", "totalPrice", "status", "createdAt"),
    "payments": ("user", "amount", "currency", "status", "type", "createdAt"),
    "flightsearches": ("from", "to", "passengers", "timestamp"),
    "users": ("createdAt", "privacy.analyticsConsent"),
    "analyticsevents": ("eventId", "eventType", "eventCategory", "timestamp", "consent.analytics"),
}


def _range(collection, date_field):
    row = collection.aggregate([
        {"$group": {
            "_id": None,
            "first": {"$min": f"${date_field}"},
            "last": {"$max": f"${date_field}"},
        }}
    ]).try_next()
    return row or {"first": None, "last": None}


def _missing(collection, fields: tuple[str, ...], date_field: str) -> dict[str, int]:
    missing = {}
    for field in fields:
        missing[field] = collection.count_documents({"$or": [{field: {"$exists": False}}, {field: None}, {field: ""}]})
    missing["invalid_or_missing_timestamp"] = collection.count_documents(
        {date_field: {"$not": {"$type": "date"}}}
    )
    return missing


def _source_report(db: Database, name: str, fields: tuple[str, ...]) -> dict[str, Any]:
    collection = db[name]
    count = collection.count_documents({})
    date_field = "timestamp" if name in ("flightsearches", "analyticsevents") else "createdAt"
    date_range = _range(collection, date_field)
    missing = _missing(collection, fields, date_field)
    duplicates = None
    if name == "analyticsevents":
        identified_events = collection.count_documents({"eventId": {"$type": "string"}})
        event_ids = list(collection.aggregate([
            {"$match": {"eventId": {"$type": "string"}}},
            {"$group": {"_id": "$eventId", "count": {"$sum": 1}}},
            {"$match": {"count": {"$gt": 1}}},
            {"$count": "duplicate_keys"},
        ]))
        duplicates = (event_ids[0]["duplicate_keys"] if event_ids else 0) if identified_events else None
    return {
        "collection": name,
        "records": count,
        "missing_fields": missing,
        "duplicate_records": duplicates,
        "duplicate_check": "eventId among identified events" if name == "analyticsevents" else "not measured; MongoDB _id is unique",
        "date_coverage": {"first": _iso(date_range.get("first")), "last": _iso(date_range.get("last"))},
    }


def _iso(value):
    if isinstance(value, datetime):
        normalized = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value
        return normalized.astimezone(timezone.utc).isoformat()
    return None


def audit_sources(db: Database) -> dict[str, Any]:
    sources = {name: _source_report(db, name, fields) for name, fields in SOURCE_FIELDS.items()}
    events = db["analyticsevents"]
    eligible_counts = list(events.aggregate([
        {"$match": {"trainingEligible": True, "consent.analytics": True, "userId": {"$ne": None}}},
        {"$group": {"_id": "$eventCategory", "count": {"$sum": 1}}},
    ]))
    by_category = {row["_id"]: row["count"] for row in eligible_counts}

    recommendation_rows = build_recommendation_rows(db)
    pricing_rows = build_charter_pricing_rows(db)
    demand_rows = build_demand_rows(db)
    customer_rows = build_customer_feature_rows(db)
    for row in recommendation_rows:
        assert_no_target_leakage(list(row.get("features", {})), "selected")
    for row in pricing_rows:
        assert_no_target_leakage(list(row.get("features", {})), "actual_paid_price")
    for row in demand_rows:
        assert_no_target_leakage([key for key in row if key != "target_searches"], "target_searches")
    for row in customer_rows:
        assert_no_target_leakage(list(row), "target_label")
    datasets = {
        "aircraft_recommendation": {
            "rows": recommendation_rows,
            "quality": validate_rows(recommendation_rows, ("aircraft_id", "selected"), ("recommendation_id", "aircraft_id")),
            "sources": ["analyticsevents", "fleets"],
            "limitations": ["Selection is a weak label; an unselected displayed option is not a reliable negative."],
            "leakage_check": "passed",
        },
        "charter_pricing": {
            "rows": pricing_rows,
            "quality": validate_rows(
                [{"aircraft_model": row["features"]["aircraft_model"], "target": row["target"], "row_index": index} for index, row in enumerate(pricing_rows)],
                ("aircraft_model", "target"), ("row_index",),
            ),
            "sources": ["analyticsevents", "bookings", "payments"],
            "limitations": ["Fuel, airport, positioning, and operational costs are not present."],
            "leakage_check": "passed",
        },
        "demand_forecasting": {
            "rows": demand_rows,
            "quality": validate_rows(demand_rows, ("origin", "destination", "date", "target_searches"), ("origin", "destination", "date")),
            "sources": ["analyticsevents"],
            "limitations": ["Only consented new search events are eligible; legacy search rows lack consent provenance."],
            "leakage_check": "passed",
        },
        "customer_intelligence": {
            "rows": customer_rows,
            "quality": validate_rows(
                [{**row, "row_index": index} for index, row in enumerate(customer_rows)],
                ("completed_payment_count", "booking_count"), ("row_index",),
            ),
            "sources": ["users", "bookings", "payments"],
            "limitations": ["No future outcome labels exist for CLV, churn, or membership propensity."],
            "leakage_check": "passed",
        },
    }
    definitions = {
        name: {
            "eligible_records": dataset["quality"]["row_count"],
            "sources": dataset["sources"],
            "quality": {key: value for key, value in dataset["quality"].items() if key != "row_count"},
            "limitations": dataset["limitations"],
            "leakage_check": dataset["leakage_check"],
            "blockers": [],
        }
        for name, dataset in datasets.items()
    }
    for name, dataset in definitions.items():
        if dataset["eligible_records"] == 0:
            dataset["blockers"].append("No consented, training-eligible records with verified event provenance.")
        dataset["ready_for_training"] = False  # Phase 2 is gated pending label and temporal quality review.
        dataset["blockers"].append("Training remains disabled until the Phase 2 data-readiness review approves labels and validation policy.")
        dataset["dataset_version"] = _digest({
            "name": name,
            "eligible": dataset["eligible_records"],
            "sources": dataset["sources"],
            "source_last_seen": {key: value["date_coverage"]["last"] for key, value in sources.items()},
        })

    return {
        "audited_at": datetime.now(timezone.utc).isoformat(),
        "sources": sources,
        "eligible_event_counts": by_category,
        "datasets": definitions,
        "training_started": False,
    }


def _digest(value: dict) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()[:16]
