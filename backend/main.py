import logging
import os
from pathlib import Path
import re
from typing import Dict, List, Optional

from dotenv import load_dotenv

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from detector import DetectedIncident, IncidentDetector
from schemas.chat import ChatRequest, ChatResponse
from schemas.models import IncidentReport, LogEntry
from services.ai_engine import DEMO_CHAT_FALLBACK, IncidentAnalyzer

app = FastAPI(title="AI Production Incident Copilot")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)

LOG_STORE: List[LogEntry] = []
INCIDENTS: List[IncidentReport] = []
INCIDENT_LOGS: Dict[str, List[LogEntry]] = {}

logger = logging.getLogger("startup")

analyzer: Optional[IncidentAnalyzer] = None
detector: Optional[IncidentDetector] = None


@app.on_event("startup")
def on_startup() -> None:
    global analyzer, detector

    base_dir = Path(__file__).resolve().parent
    env_path = base_dir / ".env"
    load_dotenv(dotenv_path=env_path, override=True)
    env_raw = b""
    if env_path.exists():
        env_raw = env_path.read_bytes()

    parsed_value: Optional[str] = None
    if env_raw:
        raw = env_raw
        for enc in ("utf-8-sig", "utf-16", "utf-16-le", "utf-16-be", "latin-1"):
            try:
                text = raw.decode(enc)
            except Exception:
                continue

            match = re.search(
                r"(?m)^\ufeff?\s*(?:export\s+)?GEMINI_API_KEY\s*=\s*(?P<value>.*?)\s*$",
                text,
            )
            if not match:
                continue

            candidate = (match.group("value") or "").strip()
            if "#" in candidate:
                candidate = candidate.split("#", 1)[0].rstrip()
            candidate = candidate.strip().strip("'").strip('"').strip("`")
            parsed_value = candidate
            break

    if not os.getenv("GEMINI_API_KEY") and parsed_value:
        os.environ["GEMINI_API_KEY"] = parsed_value

    print(f"--- ENV DEBUG ---")
    print(f"Looking for .env at: {env_path}")
    print(f".env file exists: {env_path.exists()}")
    key = os.getenv("GEMINI_API_KEY")
    if key:
        print(f"✅ SUCCESS: Gemini Key loaded.")
        print(f"✅ Key Loaded Successfully! (Starts with: {key[:8]}...)")
    else:
        print(f"❌ Key is STILL missing from os.environ")
    print(f"-----------------")

    if os.getenv("GEMINI_API_KEY"):
        logger.info("Gemini API Key loaded successfully")
    else:
        if env_raw and b"GEMINI_API_KEY" in env_raw:
            if parsed_value == "":
                logger.warning("GEMINI_API_KEY is empty in backend/.env; AI incident analysis disabled.")
            else:
                logger.warning("GEMINI_API_KEY is present but could not be loaded; AI incident analysis disabled.")
        else:
            logger.warning("GEMINI_API_KEY is missing; AI incident analysis disabled.")

    analyzer = IncidentAnalyzer()
    detector = IncidentDetector(analyzer=analyzer)


@app.get("/health")
def health_check() -> dict:
    return {"status": "ok"}


@app.post("/ingest")
def ingest_logs(logs: List[LogEntry]) -> dict:
    if detector is None:
        raise HTTPException(status_code=503, detail="Detector not initialized")

    if not logs:
        return {"ingested": 0, "incidents_created": 0}

    LOG_STORE.extend(logs)
    created: List[DetectedIncident] = detector.ingest(logs)
    for item in created:
        INCIDENTS.append(item.report)
        INCIDENT_LOGS[item.report.id] = item.logs

    return {"ingested": len(logs), "incidents_created": len(created)}


@app.get("/incidents")
def list_incidents() -> List[IncidentReport]:
    return INCIDENTS


@app.post("/incidents/{incident_id}/resolve")
def resolve_incident(incident_id: str) -> IncidentReport:
    if analyzer is None:
        raise HTTPException(status_code=503, detail="Analyzer not initialized")

    incident = next((i for i in INCIDENTS if i.id == incident_id), None)
    if incident is None:
        raise HTTPException(status_code=404, detail="Incident not found")

    logs = INCIDENT_LOGS.get(incident_id, [])
    incident_logs = [
        {
            "timestamp": l.timestamp.isoformat(),
            "level": l.level,
            "service_name": l.service_name,
            "message": l.message,
        }
        for l in logs
    ]

    incident.status = "resolved"
    incident.post_mortem_summary = analyzer.post_mortem(incident_logs)
    return incident


@app.post("/incidents/{incident_id}/chat")
def incident_chat(incident_id: str, body: ChatRequest) -> ChatResponse:
    if analyzer is None:
        raise HTTPException(status_code=503, detail="Analyzer not initialized")

    logs = INCIDENT_LOGS.get(incident_id)
    if logs is None:
        raise HTTPException(status_code=404, detail="Incident not found")

    incident_logs = [
        {
            "timestamp": l.timestamp.isoformat(),
            "level": l.level,
            "service_name": l.service_name,
            "message": l.message
        }
        for l in logs
    ]

    history = []
    for m in body.history:
        role = "user" if m.role == "user" else "model"
        history.append({"role": role, "parts": [{"text": m.content}]})

    try:
        reply = analyzer.chat_incident(incident_logs=incident_logs, history=history, message=body.message)
    except Exception:
        reply = DEMO_CHAT_FALLBACK
    updated = body.history + [{"role": "user", "content": body.message}, {"role": "assistant", "content": reply}]
    return ChatResponse(reply=reply, history=updated)
