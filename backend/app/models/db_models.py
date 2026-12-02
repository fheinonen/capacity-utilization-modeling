"""SQLModel table definitions for embedded SQLite persistence."""

from __future__ import annotations

from datetime import UTC, datetime
from sqlmodel import Field, SQLModel


class ScenarioRecord(SQLModel, table=True):
    """Stores a full ScenarioConfig serialized as validated JSON."""

    __tablename__ = "scenarios"

    id: str = Field(primary_key=True, index=True)
    name: str = Field(index=True)
    description: str = Field(default="")
    currency: str = Field(default="EUR")
    horizon_months: int = Field(default=6)
    payload_json: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
