export type LogEntry = {
  timestamp: string;
  level: "DEBUG" | "INFO" | "WARNING" | "ERROR" | "CRITICAL";
  service_name: string;
  message: string;
};

export type IncidentReport = {
  id: string;
  severity: "low" | "medium" | "high" | "critical";
  service_name?: string;
  status?: "open" | "resolved";
  summary: string;
  root_cause_guess: string;
  suggestion: string;
  post_mortem_summary?: string | null;
};

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type ChatResponse = {
  reply: string;
  history: ChatMessage[];
};

const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "http://127.0.0.1:8000";

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {})
    }
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${res.status} ${res.statusText}${text ? `: ${text}` : ""}`);
  }

  return (await res.json()) as T;
}

export async function fetchIncidents(): Promise<IncidentReport[]> {
  return requestJson<IncidentReport[]>("/incidents");
}

export async function ingestLogs(logs: LogEntry[]): Promise<{ ingested: number; incidents_created: number }> {
  return requestJson<{ ingested: number; incidents_created: number }>("/ingest", {
    method: "POST",
    body: JSON.stringify(logs)
  });
}

export async function generateTestIncident(): Promise<{ ingested: number; incidents_created: number }> {
  const now = new Date().toISOString();
  const service = "PaymentGateway";
  const logs: LogEntry[] = Array.from({ length: 6 }).map(() => ({
    timestamp: now,
    level: "ERROR",
    service_name: service,
    message: "Connection Timeout"
  }));

  return ingestLogs(logs);
}

export async function chatIncident(
  incidentId: string,
  message: string,
  history: ChatMessage[]
): Promise<ChatResponse> {
  return requestJson<ChatResponse>(`/incidents/${encodeURIComponent(incidentId)}/chat`, {
    method: "POST",
    body: JSON.stringify({ message, history })
  });
}

export async function resolveIncident(incidentId: string): Promise<IncidentReport> {
  return requestJson<IncidentReport>(`/incidents/${encodeURIComponent(incidentId)}/resolve`, {
    method: "POST"
  });
}
