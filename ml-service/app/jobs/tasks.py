from datetime import datetime, timezone
from app.db import get_database
from app.jobs.celery_app import celery_app
from app.datasets.audit import audit_sources
from app.lifecycle.registry import set_status
from app.training.registry import get_trainer


def now():
    return datetime.now(timezone.utc)


@celery_app.task(name="skyluxe.ml.audit_sources", bind=True, max_retries=2)
def audit_sources_task(self, job_id: str):
    db = get_database()
    jobs = db["ml_jobs"]
    jobs.update_one({"_id": job_id}, {"$set": {"status": "running", "started_at": now()}}, upsert=True)
    try:
        report = audit_sources(db)
        jobs.update_one({"_id": job_id}, {"$set": {"status": "completed", "finished_at": now(), "report": report}})
        return {"job_id": job_id, "status": "completed"}
    except Exception as exc:
        jobs.update_one({"_id": job_id}, {"$set": {"status": "failed", "finished_at": now(), "error_type": type(exc).__name__}})
        raise


@celery_app.task(name="skyluxe.ml.train_model", bind=True, max_retries=0)
def train_model_task(self, model_name: str, dataset_version: str, requested_by: str):
    db = get_database()
    models = db["ml_model_registry"]
    set_status(models, model_name, "training", active_dataset_version=dataset_version, requested_by=requested_by)
    trainer = get_trainer(model_name)
    if trainer is None:
        set_status(models, model_name, "evaluation_failed", failure_reason="No model trainer is registered.")
        raise RuntimeError("No trainer is registered for this model")

    started_at = now()
    try:
        result = trainer(db=db, dataset_version=dataset_version, model_name=model_name)
        metrics = result.get("evaluation_metrics") if isinstance(result, dict) else None
        artifact_path = result.get("artifact_path") if isinstance(result, dict) else None
        if not isinstance(metrics, dict) or not metrics or not artifact_path:
            raise ValueError("Trainer did not return a verified artifact and evaluated metrics")
        version = result.get("version")
        if not isinstance(version, str) or not version.strip():
            raise ValueError("Trainer did not return a model version")
        version_record = {
            "version": version,
            "dataset_version": dataset_version,
            "artifact_path": artifact_path,
            "training_started_at": started_at,
            "training_finished_at": now(),
            "sample_count": int(result.get("sample_count", 0)),
            "evaluation_metrics": metrics,
            "trainer": result.get("trainer_name"),
        }
        models.update_one({"model_name": model_name}, {
            "$set": {"status": "trained", "updated_at": now(), "active_dataset_version": dataset_version},
            "$push": {"versions": version_record, "evaluation_history": {"version": version, "dataset_version": dataset_version, "evaluated_at": now(), "metrics": metrics}},
        })
        return {"model_name": model_name, "status": "trained", "version": version}
    except Exception as exc:
        set_status(models, model_name, "evaluation_failed", failure_reason=type(exc).__name__)
        raise
