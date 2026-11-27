from typing import Dict, Optional
from pydantic import BaseModel, ConfigDict, Field


class CharterRequirements(BaseModel):
    model_config = ConfigDict(extra="forbid")
    passengers: int = Field(ge=1, le=100)
    required_range_km: float = Field(gt=0, le=30000, allow_inf_nan=False)
    max_hourly_budget_usd: Optional[float] = Field(default=None, gt=0, le=1000000, allow_inf_nan=False)
    requested_category: Optional[str] = Field(default=None, max_length=80)
    mission_type: Optional[str] = Field(default=None, max_length=80)


class AircraftCharacteristics(BaseModel):
    model_config = ConfigDict(extra="forbid")
    capacity: Optional[int] = Field(default=None, ge=1, le=1000)
    range_km: Optional[float] = Field(default=None, gt=0, le=50000, allow_inf_nan=False)
    speed_kmh: Optional[float] = Field(default=None, gt=0, le=3000, allow_inf_nan=False)
    hourly_rate_usd: Optional[float] = Field(default=None, gt=0, le=1000000, allow_inf_nan=False)
    category: Optional[str] = Field(default=None, max_length=80)


class AircraftSuitabilityRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request: CharterRequirements
    aircraft: AircraftCharacteristics


class AircraftSuitabilityResponse(BaseModel):
    model: str
    model_version: str
    model_status: str
    dataset_type: str
    prediction: str
    class_probabilities: Dict[str, float]
    probability_interpretation: str
    limitations: list[str]
