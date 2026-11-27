import csv
import json
from collections import Counter

import joblib
import pytest
from fastapi.testclient import TestClient

from app.aether.features import FEATURE_COLUMNS, LABEL_CLASSES
from app.aether.inference import load_artifact
from app.aether.schemas import AircraftSuitabilityRequest
from app.aether.synthetic_data import write_dataset
from app.aether.training import train_model


def test_synthetic_dataset_is_reproducible_balanced_and_contains_no_identity(tmp_path):
    first = write_dataset(tmp_path / "first", rows=300, seed=19)
    second = write_dataset(tmp_path / "second", rows=300, seed=19)
    assert (tmp_path / "first" / "aircraft_suitability_synthetic_v1.csv").read_bytes() == (
        tmp_path / "second" / "aircraft_suitability_synthetic_v1.csv"
    ).read_bytes()
    with open(first["dataset_path"], newline="", encoding="utf-8") as stream:
        records = list(csv.DictReader(stream))
    assert len(records) == 300
    assert set(records[0]) == set(FEATURE_COLUMNS + ["label"])
    assert Counter(row["label"] for row in records) == {label: 100 for label in LABEL_CLASSES}
    assert not any("user" in name.lower() or "email" in name.lower() for name in records[0])
    metadata = json.loads(open(first["metadata_path"], encoding="utf-8").read())
    assert metadata["synthetic_only"] is True
    assert metadata["operational_database_writes"] is False


def test_training_compares_three_models_and_saves_held_out_metrics(tmp_path):
    generated = write_dataset(tmp_path / "dataset", rows=450, seed=23)
    artifact_dir = tmp_path / "model" / "1.0.0"
    result = train_model(
        dataset_path=generated["dataset_path"],
        metadata_path=generated["metadata_path"],
        artifact_dir=artifact_dir,
        seed=23,
    )
    assert set(result["candidate_comparison"]) == {"logistic_regression", "random_forest", "hist_gradient_boosting"}
    assert result["splits"] == {"train": 315, "validation": 67, "test": 68, "final_fit": 382}
    assert result["model_status"] == "trained_synthetic_prototype"
    assert result["dataset_type"] == "synthetic"
    assert result["test_metrics"]["sample_count"] == 68
    assert set(result["test_metrics"]["class_metrics"]) == set(LABEL_CLASSES)
    assert sum(sum(row) for row in result["test_metrics"]["confusion_matrix"]) == 68
    assert (artifact_dir / "model.joblib").is_file()
    assert (artifact_dir / "MODEL_CARD.md").is_file()
    assert joblib.load(artifact_dir / "model.joblib").predict_proba(
        __import__("pandas").read_csv(generated["dataset_path"])[FEATURE_COLUMNS].head(2)
    ).shape == (2, 3)


def test_inference_returns_real_model_probabilities_and_rejects_bad_inputs(tmp_path, monkeypatch):
    generated = write_dataset(tmp_path / "dataset", rows=300, seed=29)
    artifact_dir = tmp_path / "model" / "1.0.0"
    train_model(dataset_path=generated["dataset_path"], metadata_path=generated["metadata_path"], artifact_dir=artifact_dir, seed=29)
    import app.aether.inference as inference

    monkeypatch.setattr(inference, "AETHER_AIRCRAFT_MODEL_DIR", str(artifact_dir))
    load_artifact.cache_clear()
    payload = AircraftSuitabilityRequest.model_validate({
        "request": {"passengers": 8, "required_range_km": 4500, "max_hourly_budget_usd": 12000},
        "aircraft": {"capacity": 12, "range_km": 7000, "speed_kmh": 900, "hourly_rate_usd": 10000, "category": "Heavy Jet"},
    })
    from app.aether.inference import predict
    response = predict(payload)
    assert response["model_status"] == "trained_synthetic_prototype"
    assert response["dataset_type"] == "synthetic"
    assert set(response["class_probabilities"]) == set(LABEL_CLASSES)
    assert all(0 <= value <= 1 for value in response["class_probabilities"].values())
    assert sum(response["class_probabilities"].values()) == pytest.approx(1.0)
    assert "not calibrated" in response["probability_interpretation"]
    with pytest.raises(Exception):
        AircraftSuitabilityRequest.model_validate({
            "request": {"passengers": 0, "required_range_km": -1}, "aircraft": {"capacity": 12}
        })


def test_fastapi_inference_requires_service_auth_and_handles_missing_artifact(tmp_path, monkeypatch):
    import app.aether.inference as inference
    import app.main as main
    from app.api.auth import require_service_token

    monkeypatch.setattr(inference, "AETHER_AIRCRAFT_MODEL_DIR", str(tmp_path / "missing"))
    load_artifact.cache_clear()
    main.app.dependency_overrides[require_service_token] = lambda: None
    try:
        with TestClient(main.app) as client:
            status = client.get("/internal/v1/models/aircraft-suitability/status")
            assert status.status_code == 200
            assert status.json()["artifact_available"] is False
            prediction = client.post("/internal/v1/models/aircraft-suitability/predict", json={
                "request": {"passengers": 8, "required_range_km": 4500},
                "aircraft": {"capacity": 12, "range_km": 7000, "hourly_rate_usd": 10000},
            })
            assert prediction.status_code == 503
            assert "not installed" in prediction.json()["detail"]
    finally:
        main.app.dependency_overrides.pop(require_service_token, None)
        load_artifact.cache_clear()


def test_fastapi_prediction_endpoint_returns_trained_model_output(tmp_path, monkeypatch):
    generated = write_dataset(tmp_path / "dataset", rows=300, seed=31)
    artifact_dir = tmp_path / "model" / "1.0.0"
    train_model(dataset_path=generated["dataset_path"], metadata_path=generated["metadata_path"], artifact_dir=artifact_dir, seed=31)
    import app.aether.inference as inference
    import app.main as main
    from app.api.auth import require_service_token

    monkeypatch.setattr(inference, "AETHER_AIRCRAFT_MODEL_DIR", str(artifact_dir))
    load_artifact.cache_clear()
    main.app.dependency_overrides[require_service_token] = lambda: None
    try:
        with TestClient(main.app) as client:
            response = client.post("/internal/v1/models/aircraft-suitability/predict", json={
                "request": {"passengers": 8, "required_range_km": 4500, "max_hourly_budget_usd": 12000},
                "aircraft": {"capacity": 12, "range_km": 7000, "speed_kmh": 900, "hourly_rate_usd": 10000, "category": "Heavy Jet"},
            })
            assert response.status_code == 200
            body = response.json()
            assert body["model_status"] == "trained_synthetic_prototype"
            assert body["dataset_type"] == "synthetic"
            assert set(body["class_probabilities"]) == set(LABEL_CLASSES)
            assert sum(body["class_probabilities"].values()) == pytest.approx(1)
    finally:
        main.app.dependency_overrides.pop(require_service_token, None)
        load_artifact.cache_clear()
