from typing import Any, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field

ModelName = Literal[
    "aircraft_recommendation",
    "charter_pricing",
    "demand_forecasting",
    "customer_intelligence",
]


class DatasetAudit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model_name: ModelName
    source_collections: list[str]
    total_records: int = Field(ge=0)
    eligible_records: int = Field(ge=0)
    missing_fields: dict[str, int]
    duplicate_records: int = Field(ge=0)
    date_coverage: dict[str, Optional[str]]
    blockers: list[str]
    ready_for_training: bool
    dataset_version: str


class ModelStatus(BaseModel):
    model_config = ConfigDict(extra="allow")
    model_name: str
    status: str
    current_version: Optional[str] = None
    versions: list[dict[str, Any]] = []
    evaluation_history: list[dict[str, Any]] = []
    updated_at: Optional[str] = None


class TrainingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    dataset_version: Optional[str] = None
    requested_by: Optional[str] = Field(default=None, max_length=64)
