import hmac
from typing import Optional
from fastapi import Header, HTTPException
from app.config import SERVICE_TOKEN


def require_service_token(x_ml_service_token: Optional[str] = Header(default=None)) -> None:
    if not SERVICE_TOKEN:
        raise HTTPException(status_code=503, detail="ML service authentication is not configured")
    if not x_ml_service_token or not hmac.compare_digest(x_ml_service_token, SERVICE_TOKEN):
        raise HTTPException(status_code=401, detail="Unauthorized")
