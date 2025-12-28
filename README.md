# AI Production Incident Copilot (AIOps Demo)

An end-to-end incident dashboard that ingests synthetic production logs, detects anomalies, and presents incident summaries with an incident-scoped chat. If Gemini is unavailable or the API key is rejected, the backend returns a demo-safe mock analysis so the UI remains usable.

## Features

- Log ingestion API (`/ingest`) and in-memory incident detection (burst of ERROR logs in a 60s window)
- Incident list API (`/incidents`) powering a real-time polling dashboard
- Incident-scoped chat API (`/incidents/{id}/chat`) seeded with incident logs
- Resolve workflow (`/incidents/{id}/resolve`) that marks incidents resolved and generates a post-mortem
- “Request Spike” visualization in the incident detail view (simulated metrics)
- Graceful fallback to mock analysis when Gemini calls fail (e.g., `API_KEY_INVALID`)

<img width="1277" height="695" alt="Project WorkFLow" src="https://github.com/user-attachments/assets/1f5f98a0-0c4a-4172-9d40-3d71553deb97" />


## Repo Structure

- `backend/` FastAPI service (log ingestion, detection, Gemini integration, resolve endpoint)
- `frontend/` React + Vite + TypeScript + Tailwind dashboard

## Setup (Windows PowerShell)

### 1) Backend

From the project root:

```powershell
backend\.venv\Scripts\python -m pip install -r backend\requirements.txt
```

Create `backend\.env`:

```text
GEMINI_API_KEY=YOUR_KEY_HERE
```

Run the API:

```powershell
backend\.venv\Scripts\python -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload
```

Health check:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health
```

### 2) Frontend

```powershell
cd frontend
npm install
npm run dev
```

Open the dev server URL printed by Vite (default `http://127.0.0.1:5173`).

## 🐳 Docker Deployment

This project is fully containerized with Docker Compose to keep environment parity across machines and make demos feel production-like.

### Prerequisites

- Docker Desktop installed and running

### Run Commands

```bash
# Build and start both services
docker-compose up --build
```

### Access Links

- Frontend: http://localhost:5173
- Backend: http://localhost:8000

### Environment Mapping

Docker Compose automatically reads the `.env` file from the project root to configure `GEMINI_API_KEY` for the backend service.

## How To Use

1. Click **Generate Test Incident** to ingest 6 ERROR logs and trigger a new incident.
2. Select an incident in the sidebar to view summary, root cause guess, mitigations, request spike chart, and incident chat.
3. Click **Resolve** on an incident card (or **Resolve Incident** in the detail header) to mark it resolved and generate a post-mortem summary.

## CV-Ready Bullet Points

- Built an end-to-end AIOps incident copilot with FastAPI + React (TypeScript) including ingestion, detection, and incident workflows.
- Implemented real-time incident monitoring via polling dashboard, incident detail views, and incident-scoped conversational chat.
- Integrated LLM-based analysis with resilient fallbacks (mock analysis) to ensure demo-safe UX under API errors.
- Designed a resolve-and-postmortem flow to support incident lifecycle management and operational handoff.
- Architected a multi-container deployment using Docker Compose to ensure seamless environment orchestration.

## 🚀 Portfolio Impact

- Full-Stack AIOps: Built an end-to-end incident dashboard with FastAPI and React.
- LLM Integration: Orchestrated Google Gemini for automated root-cause analysis.
- Engineering Resilience: Designed mock-fallback logic to ensure 100% demo reliability.
- Modern DevOps: Implementation includes Docker Compose for containerized environment orchestration.
