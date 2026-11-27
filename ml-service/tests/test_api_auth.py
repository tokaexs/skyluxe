from fastapi.testclient import TestClient

from app.api import auth
from app.main import app


def test_internal_api_requires_shared_service_token(monkeypatch):
    monkeypatch.setattr(auth, "SERVICE_TOKEN", "phase-one-test-token")
    client = TestClient(app)
    assert client.get("/internal/v1/health").status_code == 401
    assert client.get("/internal/v1/health", headers={"X-ML-Service-Token": "wrong"}).status_code == 401
    response = client.get("/internal/v1/health", headers={"X-ML-Service-Token": "phase-one-test-token"})
    assert response.status_code == 200
    assert response.json()["service"] == "skyluxe-ml-service"
    aether_status = client.get("/internal/v1/models/aircraft-suitability/status")
    assert aether_status.status_code == 401
    aether_status = client.get(
        "/internal/v1/models/aircraft-suitability/status",
        headers={"X-ML-Service-Token": "phase-one-test-token"},
    )
    assert aether_status.status_code == 200
    assert aether_status.json()["model"] == "aircraft_suitability_classifier"
    private_input = client.post(
        "/internal/v1/predict/customer_intelligence",
        headers={"X-ML-Service-Token": "phase-one-test-token"},
        json={"userId": "another-customer"},
    )
    assert private_input.status_code == 400
