from __future__ import annotations

from datetime import date
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator


class RouteOptimizerRequest(BaseModel):
    airports: list[str] = Field(min_length=2, max_length=10)
    objective: Literal["time", "price"] = "time"
    cabin: Literal["economy", "business", "first"] = "economy"
    departureAfter: Optional[date] = None

    @field_validator("airports")
    @classmethod
    def normalize_airports(cls, value: list[str]) -> list[str]:
        codes = [item.strip().upper() for item in value]
        if any(not 3 <= len(code) <= 4 or not code.isalnum() for code in codes):
            raise ValueError("Airport codes must be three or four alphanumeric characters.")
        if len(set(codes)) != len(codes):
            raise ValueError("Airport codes must be unique.")
        return codes


class AgentChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    history: list[dict] = Field(default_factory=list, max_length=10)
    context: dict

    @field_validator("message")
    @classmethod
    def trim_message(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Message is required.")
        return value
