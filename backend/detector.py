from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import List, Optional
from uuid import uuid4

from schemas.models import IncidentReport, LogEntry
from services.ai_engine import IncidentAnalyzer


def _to_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@dataclass
class DetectedIncident:
    report: IncidentReport
    logs: List[LogEntry]


@dataclass
class IncidentDetector:
    analyzer: IncidentAnalyzer
    threshold: int = 5
    window_seconds: int = 60

    def __post_init__(self) -> None:
        self._error_buffer: List[LogEntry] = []
        self._last_incident_at: Optional[datetime] = None

    def ingest(self, logs: List[LogEntry]) -> List[DetectedIncident]:
        if not logs:
            return []

        now = max(_to_utc(l.timestamp) for l in logs)
        window_start = now - timedelta(seconds=self.window_seconds)

        self._error_buffer.extend([l for l in logs if l.level == "ERROR"])
        self._error_buffer = [l for l in self._error_buffer if _to_utc(l.timestamp) >= window_start]

        if len(self._error_buffer) <= self.threshold:
            return []

        if self._last_incident_at and (now - self._last_incident_at) < timedelta(seconds=self.window_seconds):
            return []

        cluster = list(self._error_buffer)
        self._error_buffer.clear()
        self._last_incident_at = now

        analysis = self.analyzer.analyze_incident(
            [
                {
                    "timestamp": _to_utc(l.timestamp).isoformat(),
                    "level": l.level,
                    "service_name": l.service_name,
                    "message": l.message
                }
                for l in cluster
            ]
        )

        severity = "high" if len(cluster) < 15 else "critical"
        service_name = Counter(l.service_name for l in cluster).most_common(1)[0][0]

        report = IncidentReport(
                id=str(uuid4()),
                severity=severity,
                service_name=service_name,
                summary=analysis["summary"],
                root_cause_guess=analysis["root_cause_guess"],
                suggestion=analysis["suggestion"]
        )

        return [DetectedIncident(report=report, logs=cluster)]
