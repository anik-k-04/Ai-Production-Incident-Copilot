from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field


class LogEntry(BaseModel):
    timestamp: datetime
    level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]
    service_name: str = Field(min_length=1)
    message: str = Field(min_length=1)


class IncidentReport(BaseModel):
    id: str = Field(min_length=1)
    severity: Literal["low", "medium", "high", "critical"]
    service_name: str = Field(min_length=1)
    status: Literal["open", "resolved"] = "open"
    summary: str = Field(min_length=1)
    root_cause_guess: str = Field(min_length=1)
    suggestion: str = Field(min_length=1)
    post_mortem_summary: Optional[str] = None
