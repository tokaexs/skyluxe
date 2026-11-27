import logging
from fastapi import APIRouter, Depends, HTTPException

from app.api.auth import require_service_token
from app.aether.inference import ModelUnavailable, predict, status
from app.aether.schemas import AircraftSuitabilityRequest, AircraftSuitabilityResponse

logger = logging.getLogger(__name__)
router = APIRouter(
    prefix="/internal/v1/models/aircraft-suitability",
    tags=["AETHER aircraft suitability"],
    dependencies=[Depends(require_service_token)],
)


@router.get("/status")
async def aircraft_suitability_status():
    return status()


@router.post("/predict", response_model=AircraftSuitabilityResponse)
async def aircraft_suitability_predict(payload: AircraftSuitabilityRequest):
    try:
        return predict(payload)
    except ModelUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except Exception as error:
        logger.exception("AETHER aircraft suitability inference failed")
        raise HTTPException(status_code=500, detail="Aircraft suitability inference failed.") from error
