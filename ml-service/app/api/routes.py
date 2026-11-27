from datetime import datetime, timezone
from math import isfinite
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException
from starlette.concurrency import run_in_threadpool
from app.api.auth import require_service_token
from app.config import SERVICE_NAME, SERVICE_VERSION
from app.db import get_client, get_database
from app.datasets.audit import audit_sources
from app.jobs.tasks import audit_sources_task, train_model_task
from app.lifecycle.registry import MODEL_NAMES, STATUSES, ensure_registry, set_status
from app.schemas import TrainingRequest
from app.training.readiness import no_training_policy, phase_two_training_approved
from app.training.registry import get_trainer

router = APIRouter(prefix="/internal/v1", dependencies=[Depends(require_service_token)])
PREDICTION_INPUT_FIELDS = {
    "aircraft_recommendation": {"passengers", "minimumRangeNm", "budget", "purpose", "range", "capacity", "range_nm", "hourly_rate", "aircraft_class", "capacity_surplus"},
    "charter_pricing": {"aircraft_model", "route_distance_nm", "flight_duration_hours", "passengers", "booking_lead_days", "departure_month", "departure_weekday"},
    "demand_forecasting": {"origin", "destination", "date", "weekday", "month", "lag_1_day", "lag_7_days", "rolling_7_days", "history_days_before_target"},
    "customer_intelligence": {"recency_days", "completed_payment_count", "observed_paid_value", "booking_count"},
}


def _now():
    return datetime.now(timezone.utc)


def _clean_model(record):
    if not record:
        return None
    record.pop("_id", None)
    for field in ("created_at", "updated_at"):
        if record.get(field):
            record[field] = record[field].isoformat()
    return record


@router.get("/health")
async def health():
    try:
        await run_in_threadpool(get_client().admin.command, "ping")
        mongo_status = "connected"
    except Exception:
        mongo_status = "unavailable"
    return {
        "service": SERVICE_NAME,
        "version": SERVICE_VERSION,
        "status": "healthy" if mongo_status == "connected" else "degraded",
        "database": mongo_status,
    }


@router.get("/models")
async def list_models():
    db = get_database()
    await run_in_threadpool(ensure_registry, db["ml_model_registry"])
    records = await run_in_threadpool(lambda: list(db["ml_model_registry"].find({}, {"_id": 0}).sort("model_name", 1)))
    return {"models": records, "allowed_statuses": list(STATUSES)}


@router.get("/datasets/audit")
async def dataset_audit():
    try:
        report = await run_in_threadpool(audit_sources, get_database())
        db = get_database()
        ensure_registry(db["ml_model_registry"])
        for model_name, dataset in report["datasets"].items():
            status = "insufficient_data" if dataset["eligible_records"] == 0 else "not_trained"
            current = db["ml_model_registry"].find_one({"model_name": model_name})
            if current and current.get("status") in ("not_trained", "insufficient_data"):
                set_status(db["ml_model_registry"], model_name, status, dataset_audit=dataset)
        return report
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except Exception as error:
        raise HTTPException(status_code=503, detail=f"Dataset audit unavailable ({type(error).__name__}).") from error


@router.post("/ingestion/audit", status_code=202)
async def enqueue_ingestion_audit():
    job_id = str(uuid4())
    db = get_database()
    await run_in_threadpool(db["ml_jobs"].insert_one, {
        "_id": job_id,
        "type": "source_audit",
        "status": "queued",
        "created_at": _now(),
    })
    try:
        await run_in_threadpool(audit_sources_task.apply_async, (), {"job_id": job_id}, task_id=job_id)
    except Exception as error:
        await run_in_threadpool(db["ml_jobs"].update_one, {"_id": job_id}, {"$set": {"status": "failed", "error_type": type(error).__name__, "finished_at": _now()}})
        raise HTTPException(status_code=503, detail="Background queue is unavailable.") from error
    return {"job_id": job_id, "status": "queued"}


@router.get("/jobs/{job_id}")
async def get_job(job_id: str):
    job = await run_in_threadpool(get_database()["ml_jobs"].find_one, {"_id": job_id}, {"_id": 0})
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@router.post("/models/{model_name}/train", status_code=202)
async def request_training(model_name: str, request: TrainingRequest):
    if model_name not in MODEL_NAMES:
        raise HTTPException(status_code=404, detail="Unknown model")
    if model_name == "aircraft_suitability_classifier":
        raise HTTPException(status_code=409, detail={
            "status": "trained_synthetic_prototype",
            "reason": "This experimental classifier is trained locally with the documented synthetic-data script and cannot use production-data training or deployment controls.",
        })
    db = get_database()
    report = await run_in_threadpool(audit_sources, db)
    dataset = report["datasets"][model_name]
    models = db["ml_model_registry"]
    await run_in_threadpool(ensure_registry, models)

    if dataset["eligible_records"] == 0:
        current = models.find_one({"model_name": model_name})
        if current and current.get("status") in ("not_trained", "insufficient_data"):
            await run_in_threadpool(set_status, models, model_name, "insufficient_data", dataset_audit=dataset)
        raise HTTPException(status_code=409, detail={"status": "insufficient_data", "dataset": dataset})
    if not dataset["ready_for_training"] or not phase_two_training_approved():
        raise HTTPException(status_code=409, detail={"status": "not_trained", "reason": no_training_policy(model_name), "dataset": dataset})
    if request.dataset_version and request.dataset_version != dataset["dataset_version"]:
        raise HTTPException(status_code=409, detail="Dataset version does not match the latest audited dataset.")
    if get_trainer(model_name) is None:
        raise HTTPException(status_code=501, detail={"status": "not_trained", "reason": "No training implementation is registered for this model."})

    current = models.find_one({"model_name": model_name})
    if current and current.get("status") == "deployed":
        raise HTTPException(status_code=409, detail="Deprecate the current version before training a replacement.")
    job_id = str(uuid4())
    await run_in_threadpool(set_status, models, model_name, "queued", dataset_audit=dataset, job_id=job_id)
    await run_in_threadpool(db["ml_jobs"].insert_one, {
        "_id": job_id,
        "type": "model_training",
        "model_name": model_name,
        "dataset_version": request.dataset_version or dataset["dataset_version"],
        "requested_by": request.requested_by,
        "status": "queued",
        "created_at": _now(),
    })
    try:
        await run_in_threadpool(
            train_model_task.apply_async,
            (model_name, request.dataset_version or dataset["dataset_version"], request.requested_by or "system"),
            task_id=job_id,
        )
    except Exception as error:
        await run_in_threadpool(set_status, models, model_name, "not_trained", job_id=None)
        await run_in_threadpool(db["ml_jobs"].update_one, {"_id": job_id}, {"$set": {"status": "failed", "error_type": type(error).__name__, "finished_at": _now()}})
        raise HTTPException(status_code=503, detail="Background queue is unavailable.") from error
    return {"job_id": job_id, "model_name": model_name, "status": "queued"}


@router.post("/models/{model_name}/deploy")
async def deploy_model(model_name: str, payload: dict):
    if model_name not in MODEL_NAMES:
        raise HTTPException(status_code=404, detail="Unknown model")
    version = payload.get("version") if isinstance(payload, dict) else None
    if not isinstance(version, str) or not version:
        raise HTTPException(status_code=400, detail="A trained model version is required")
    models = get_database()["ml_model_registry"]
    record = models.find_one({"model_name": model_name})
    candidate = next((item for item in (record or {}).get("versions", []) if item.get("version") == version), None)
    if not record or record.get("status") != "trained" or not candidate or not candidate.get("evaluation_metrics"):
        raise HTTPException(status_code=409, detail="Only an evaluated trained version can be deployed")
    updated = await run_in_threadpool(
        set_status,
        models,
        model_name,
        "deployed",
        current_version=version,
        deployment_updated_at=_now(),
    )
    return {"model_name": model_name, "status": updated["status"], "version": version}


@router.post("/models/{model_name}/deprecate")
async def deprecate_model(model_name: str):
    if model_name not in MODEL_NAMES:
        raise HTTPException(status_code=404, detail="Unknown model")
    models = get_database()["ml_model_registry"]
    current = models.find_one({"model_name": model_name})
    if not current or current.get("status") not in ("trained", "deployed", "evaluation_failed", "trained_synthetic_prototype"):
        raise HTTPException(status_code=409, detail="Model version cannot be deprecated from its current state")
    updated = await run_in_threadpool(set_status, models, model_name, "deprecated", current_version=None)
    return {"model_name": model_name, "status": updated["status"]}


@router.post("/predict/{model_name}")
async def predict(model_name: str, payload: dict):
    if model_name not in MODEL_NAMES:
        raise HTTPException(status_code=404, detail="Unknown model")
    if model_name == "aircraft_suitability_classifier":
        raise HTTPException(status_code=400, detail="Use /internal/v1/models/aircraft-suitability/predict for the experimental prototype.")
    allowed = PREDICTION_INPUT_FIELDS[model_name]
    if not payload or any(
        key not in allowed
        or isinstance(value, (dict, list))
        or not isinstance(value, (str, int, float, bool))
        or isinstance(value, str) and len(value) > 120
        or isinstance(value, float) and not isfinite(value)
        for key, value in payload.items()
    ):
        raise HTTPException(status_code=400, detail="Prediction input contains unsupported or invalid feature fields")
    record = get_database()["ml_model_registry"].find_one({"model_name": model_name})
    if not record or record.get("status") != "deployed" or not record.get("current_version"):
        raise HTTPException(status_code=409, detail={"status": "not_trained", "message": "No deployed model is available."})
    raise HTTPException(status_code=501, detail="No inference adapter is registered for this model.")
