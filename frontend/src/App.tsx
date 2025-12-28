import { useEffect, useMemo, useRef, useState } from "react";
import {
  chatIncident,
  fetchIncidents,
  generateTestIncident,
  resolveIncident,
  type ChatMessage,
  type IncidentReport
} from "./services/incidents";

const severityStyles: Record<IncidentReport["severity"], { badge: string; dot: string }> = {
  low: {
    badge: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30",
    dot: "bg-emerald-400"
  },
  medium: {
    badge: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30",
    dot: "bg-amber-400"
  },
  high: {
    badge: "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30",
    dot: "bg-rose-400"
  },
  critical: {
    badge: "bg-fuchsia-500/15 text-fuchsia-300 ring-1 ring-fuchsia-500/30",
    dot: "bg-fuchsia-400"
  }
};

function splitMitigations(suggestion: string): string[] {
  const lines = suggestion
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^\d+\.\s*/, ""));
  return lines.length ? lines : [suggestion];
}

export default function App() {
  const [incidents, setIncidents] = useState<IncidentReport[]>([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [resolving, setResolving] = useState<Record<string, boolean>>({});

  const pollingRef = useRef<number | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [chatByIncidentId, setChatByIncidentId] = useState<Record<string, ChatMessage[]>>({});
  const [chatInput, setChatInput] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const selectedIncident = useMemo(() => {
    if (!selectedIncidentId) return incidents[0] ?? null;
    return incidents.find((i) => i.id === selectedIncidentId) ?? incidents[0] ?? null;
  }, [incidents, selectedIncidentId]);

  const selectedChat = useMemo(() => {
    if (!selectedIncident) return [];
    return chatByIncidentId[selectedIncident.id] ?? [];
  }, [chatByIncidentId, selectedIncident]);

  const isDemoMode = useMemo(() => {
    if (!selectedIncident) return false;
    const haystack = [
      selectedIncident.summary,
      selectedIncident.root_cause_guess,
      selectedIncident.suggestion,
      selectedIncident.post_mortem_summary ?? ""
    ]
      .join("\n")
      .toLowerCase();
    return (
      haystack.includes("mock ai summary") ||
      haystack.includes("post-mortem (mock)") ||
      haystack.includes("api key") ||
      haystack.includes("gemini_api_key") ||
      haystack.includes("ai analysis error")
    );
  }, [selectedIncident]);

  const requestSeries = useMemo(() => {
    if (!selectedIncident) return [];

    const seed = selectedIncident.id;
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    }

    function nextRand() {
      hash = (hash * 1664525 + 1013904223) >>> 0;
      return hash / 2 ** 32;
    }

    const points = Array.from({ length: 24 }, (_, idx) => {
      const base = 40 + Math.floor(nextRand() * 25);
      const jitter = Math.floor(nextRand() * 10);
      const trend = Math.floor((idx / 23) * 15);
      return base + jitter + trend;
    });

    for (let i = 18; i < points.length; i++) {
      points[i] = points[i] + 40 + Math.floor(nextRand() * 30);
    }

    return points;
  }, [selectedIncident]);

  async function refreshIncidents() {
    try {
      setFetchError(null);
      const data = await fetchIncidents();
      setIncidents(data);
      setLastUpdatedAt(new Date());
      if (data.length && (!selectedIncidentId || !data.some((x) => x.id === selectedIncidentId))) {
        setSelectedIncidentId(data[0].id);
      }
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Failed to fetch incidents.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshIncidents();
    pollingRef.current = window.setInterval(() => {
      refreshIncidents();
    }, 10_000);

    return () => {
      if (pollingRef.current) window.clearInterval(pollingRef.current);
    };
  }, []);

  useEffect(() => {
    setChatError(null);
    setChatInput("");
  }, [selectedIncident?.id]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [selectedIncident?.id, selectedChat.length]);

  async function onGenerateTestIncident() {
    try {
      setGenerating(true);
      setFetchError(null);
      const before = new Set(incidents.map((i) => i.id));
      await generateTestIncident();

      const startedAt = Date.now();
      while (Date.now() - startedAt < 30_000) {
        const data = await fetchIncidents();
        const hasNew = data.some((i) => !before.has(i.id));
        setIncidents(data);
        setLastUpdatedAt(new Date());
        if (data.length && (!selectedIncidentId || !data.some((x) => x.id === selectedIncidentId))) {
          setSelectedIncidentId(data[0].id);
        }
        if (hasNew) return;
        await new Promise((r) => setTimeout(r, 1000));
      }
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Failed to generate test incident.");
    } finally {
      setGenerating(false);
    }
  }

  async function onResolveIncident(incidentId: string) {
    if (resolving[incidentId]) return;
    setResolving((prev) => ({ ...prev, [incidentId]: true }));
    try {
      const updated = await resolveIncident(incidentId);
      setIncidents((prev) => prev.map((i) => (i.id === incidentId ? updated : i)));
      setLastUpdatedAt(new Date());
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Failed to resolve incident.");
    } finally {
      setResolving((prev) => ({ ...prev, [incidentId]: false }));
    }
  }

  async function sendChat() {
    if (!selectedIncident) return;
    const trimmed = chatInput.trim();
    if (!trimmed || chatSending) return;

    setChatSending(true);
    setChatError(null);

    const incidentId = selectedIncident.id;
    const existing = chatByIncidentId[incidentId] ?? [];
    const optimistic = [...existing, { role: "user", content: trimmed } satisfies ChatMessage];
    setChatByIncidentId((prev) => ({ ...prev, [incidentId]: optimistic }));
    setChatInput("");

    try {
      const resp = await chatIncident(incidentId, trimmed, existing);
      setChatByIncidentId((prev) => ({ ...prev, [incidentId]: resp.history }));
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Failed to send chat message.");
    } finally {
      setChatSending(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="sticky top-0 z-10 border-b border-slate-800 bg-slate-950/75 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold tracking-wide text-slate-100">
              AI Production Incident Copilot
            </div>
            <div className="truncate text-xs text-slate-400">
              {lastUpdatedAt ? `Last update: ${lastUpdatedAt.toLocaleTimeString()}` : "Waiting for first update..."}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onGenerateTestIncident}
              disabled={generating}
              className="h-9 rounded-lg bg-indigo-600 px-3 text-sm font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {generating ? "Generating..." : "Generate Test Incident"}
            </button>
          </div>
        </div>
      </div>

      <div className="mx-auto grid min-h-[calc(100vh-57px)] max-w-7xl grid-cols-1 md:grid-cols-[360px_1fr]">
        <aside className="border-b border-slate-800 bg-slate-950/60 p-4 md:border-b-0 md:border-r">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-200">Real-time Incidents</div>
              <div className="text-xs text-slate-400">Polling every 10s</div>
            </div>
            <div className="rounded-md bg-slate-900 px-2 py-1 text-xs text-slate-300 ring-1 ring-slate-800">
              {incidents.length}
            </div>
          </div>

          {fetchError ? (
            <div className="mt-4 rounded-lg bg-rose-500/10 p-3 text-xs text-rose-200 ring-1 ring-rose-500/20">
              {fetchError}
            </div>
          ) : null}

          <div className="mt-4 max-h-[calc(100vh-180px)] space-y-2 overflow-auto pr-1">
            {loading ? (
              <div className="rounded-lg bg-slate-900/40 p-3 text-sm text-slate-300 ring-1 ring-slate-800">
                Loading incidents...
              </div>
            ) : incidents.length === 0 ? (
              <div className="rounded-lg bg-slate-900/30 p-4 text-sm text-slate-300 ring-1 ring-slate-800">
                <div className="font-medium text-slate-200">No incidents yet</div>
                <div className="mt-1 text-xs text-slate-400">
                  Click “Generate Test Incident” to validate the end-to-end flow.
                </div>
              </div>
            ) : (
              incidents.map((incident) => {
                const active = incident.id === selectedIncidentId || (!selectedIncidentId && incident.id === incidents[0]?.id);
                const serviceName = incident.service_name ?? "Unknown Service";
                const styles = severityStyles[incident.severity];
                const isResolved = incident.status === "resolved";
                const dotClass = isResolved ? "bg-emerald-400" : styles.dot;
                return (
                  <div
                    key={incident.id}
                    onClick={() => setSelectedIncidentId(incident.id)}
                    className={[
                      "w-full cursor-pointer rounded-xl p-3 text-left ring-1 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40",
                      active
                        ? "bg-slate-900 ring-slate-700"
                        : "bg-slate-950 ring-slate-800 hover:bg-slate-900/40 hover:ring-slate-700"
                    ].join(" ")}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedIncidentId(incident.id);
                      }
                    }}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                        <div className="truncate pr-2 text-sm font-semibold text-slate-200">{incident.id}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {isResolved ? (
                          <div className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300 ring-1 ring-emerald-500/30">
                            <svg
                              viewBox="0 0 20 20"
                              fill="currentColor"
                              className="h-3.5 w-3.5 text-emerald-300"
                              aria-hidden="true"
                            >
                              <path
                                fillRule="evenodd"
                                d="M16.704 5.29a1 1 0 01.006 1.414l-7.5 7.6a1 1 0 01-1.43.006l-3.5-3.5a1 1 0 011.414-1.414l2.786 2.786 6.79-6.882a1 1 0 011.434-.01z"
                                clipRule="evenodd"
                              />
                            </svg>
                            Resolved
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onResolveIncident(incident.id);
                              }}
                              disabled={!!resolving[incident.id]}
                              className="h-6 rounded-md bg-emerald-600 px-2 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {resolving[incident.id] ? "Resolving..." : "Resolve"}
                            </button>
                            <div className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${styles.badge}`}>
                              {incident.severity}
                            </div>
                          </>
                        )}
                        </div>
                    </div>
                    <div className="mt-1 truncate text-xs text-slate-400">{serviceName}</div>
                    <div className="mt-2 line-clamp-2 text-sm text-slate-300">{incident.summary}</div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        <main className="p-4">
          {selectedIncident ? (
            <div className="mx-auto w-full max-w-3xl">
              <div className="rounded-2xl bg-gradient-to-b from-slate-900/60 to-slate-950 p-5 ring-1 ring-slate-800">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-lg font-semibold text-slate-100">{selectedIncident.id}</div>
                    <div className="truncate text-sm text-slate-400">
                      {selectedIncident.service_name ?? "Unknown Service"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedIncident.status !== "resolved" ? (
                      <button
                        type="button"
                        onClick={() => onResolveIncident(selectedIncident.id)}
                        disabled={!!resolving[selectedIncident.id]}
                        className="h-8 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {resolving[selectedIncident.id] ? "Resolving..." : "Resolve Incident"}
                      </button>
                    ) : null}
                    <div
                      className={[
                        "shrink-0 rounded-full px-2 py-1 text-xs ring-1",
                        selectedIncident.status === "resolved"
                          ? "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30"
                          : severityStyles[selectedIncident.severity].badge
                      ].join(" ")}
                    >
                      {selectedIncident.status === "resolved" ? "resolved" : selectedIncident.severity}
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-4 space-y-4">
                <section className="rounded-2xl bg-slate-950/60 p-5 ring-1 ring-slate-800">
                  <div className="text-sm font-semibold text-slate-200">Incident Summary</div>
                  {isDemoMode ? (
                    <div className="mt-2 inline-flex items-center rounded-full bg-indigo-500/15 px-2 py-1 text-xs font-medium text-indigo-200 ring-1 ring-indigo-500/25">
                      Demo Mode: Mock Data
                    </div>
                  ) : null}
                  <div className="mt-2 text-sm leading-relaxed text-slate-300">{selectedIncident.summary}</div>
                </section>

                <section className="rounded-2xl bg-slate-950/60 p-5 ring-1 ring-slate-800">
                  <div className="text-sm font-semibold text-slate-200">Root Cause Analysis</div>
                  <div className="mt-2 text-sm leading-relaxed text-slate-300">{selectedIncident.root_cause_guess}</div>
                </section>

                <section className="rounded-2xl bg-slate-950/60 p-5 ring-1 ring-slate-800">
                  <div className="text-sm font-semibold text-slate-200">Suggested Mitigation</div>
                  <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm text-slate-300">
                    {splitMitigations(selectedIncident.suggestion).map((s, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {s}
                      </li>
                    ))}
                  </ol>
                </section>

                <section className="rounded-2xl bg-slate-950/60 p-5 ring-1 ring-slate-800">
                  <div className="text-sm font-semibold text-slate-200">Request Spike</div>
                  <div className="mt-3 rounded-xl bg-slate-900/30 p-3 ring-1 ring-slate-800">
                    <svg viewBox="0 0 640 180" className="h-[180px] w-full">
                      <defs>
                        <linearGradient id="lineGradient" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#818cf8" stopOpacity="0.9" />
                          <stop offset="100%" stopColor="#818cf8" stopOpacity="0.2" />
                        </linearGradient>
                      </defs>
                      <rect x="0" y="0" width="640" height="180" fill="transparent" />
                      <path
                        d={`M 20 160 L 620 160`}
                        stroke="rgba(148,163,184,0.25)"
                        strokeWidth="1"
                        fill="none"
                      />
                      {(() => {
                        const series = requestSeries;
                        if (!series.length) return null;
                        const max = Math.max(...series, 1);
                        const min = Math.min(...series, 0);
                        const w = 600;
                        const h = 130;
                        const left = 20;
                        const top = 20;
                        const scaleY = (v: number) => top + h - ((v - min) / Math.max(max - min, 1)) * h;
                        const scaleX = (i: number) => left + (i / (series.length - 1)) * w;
                        const d = series
                          .map((v, i) => `${i === 0 ? "M" : "L"} ${scaleX(i).toFixed(2)} ${scaleY(v).toFixed(2)}`)
                          .join(" ");
                        const area = `${d} L ${scaleX(series.length - 1).toFixed(2)} ${(top + h).toFixed(2)} L ${scaleX(0).toFixed(
                          2
                        )} ${(top + h).toFixed(2)} Z`;
                        return (
                          <>
                            <path d={area} fill="url(#lineGradient)" stroke="none" />
                            <path d={d} stroke="#818cf8" strokeWidth="2.5" fill="none" />
                          </>
                        );
                      })()}
                    </svg>
                  </div>
                  <div className="mt-2 text-xs text-slate-400">Simulated requests/min leading up to the incident.</div>
                </section>

                {selectedIncident.status === "resolved" && selectedIncident.post_mortem_summary ? (
                  <section className="rounded-2xl bg-slate-950/60 p-5 ring-1 ring-slate-800">
                    <div className="text-sm font-semibold text-slate-200">Post-Mortem</div>
                    <pre className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-300">
                      {selectedIncident.post_mortem_summary}
                    </pre>
                  </section>
                ) : null}

                <section className="rounded-2xl bg-slate-950/60 ring-1 ring-slate-800">
                  <div className="border-b border-slate-800 px-5 py-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-sm font-semibold text-slate-200">Incident Chat</div>
                      {chatSending ? (
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <svg
                            className="h-4 w-4 animate-spin text-slate-300"
                            xmlns="http://www.w3.org/2000/svg"
                            fill="none"
                            viewBox="0 0 24 24"
                          >
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path
                              className="opacity-75"
                              fill="currentColor"
                              d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
                            />
                          </svg>
                          Thinking...
                        </div>
                      ) : null}
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      Ask technical questions about this incident. Chat is incident-scoped.
                    </div>
                    {chatError ? (
                      <div className="mt-3 rounded-lg bg-rose-500/10 p-3 text-xs text-rose-200 ring-1 ring-rose-500/20">
                        {chatError}
                      </div>
                    ) : null}
                  </div>

                  <div className="max-h-[280px] overflow-auto px-5 py-4">
                    {selectedChat.length === 0 ? (
                      <div className="rounded-xl bg-slate-900/30 p-4 text-sm text-slate-300 ring-1 ring-slate-800">
                        <div className="font-medium text-slate-200">No messages yet</div>
                        <div className="mt-1 text-xs text-slate-400">
                          Try: “What should I check first?” or “Is this likely a timeout, DNS, or dependency issue?”
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3">
                        {selectedChat.map((m, idx) => (
                          <div
                            key={idx}
                            className={[
                              "max-w-[90%] rounded-2xl px-4 py-3 text-sm leading-relaxed ring-1",
                              m.role === "user"
                                ? "ml-auto bg-slate-900 text-slate-100 ring-slate-800"
                                : "mr-auto bg-slate-950 text-slate-200 ring-slate-800"
                            ].join(" ")}
                          >
                            {m.content}
                          </div>
                        ))}
                        <div ref={chatEndRef} />
                      </div>
                    )}
                  </div>

                  <div className="border-t border-slate-800 px-5 py-4">
                    <div className="flex items-end gap-2">
                      <textarea
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        placeholder="Ask about root cause, mitigations, or what to verify next…"
                        className="min-h-[44px] flex-1 resize-none rounded-xl bg-slate-900 px-3 py-2 text-sm text-slate-100 ring-1 ring-slate-800 placeholder:text-slate-500 focus:outline-none focus:ring-slate-600"
                        rows={2}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            sendChat();
                          }
                        }}
                        disabled={!selectedIncident || chatSending}
                      />
                      <button
                        type="button"
                        onClick={sendChat}
                        disabled={!selectedIncident || chatSending || !chatInput.trim()}
                        className="h-[44px] rounded-xl bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Send
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-3xl flex-col items-start gap-3 rounded-2xl bg-slate-950/60 p-6 ring-1 ring-slate-800">
              <div className="text-lg font-semibold text-slate-100">No incidents to display</div>
              <div className="text-sm text-slate-400">
                Generate a test incident or wait for the backend detector to create one.
              </div>
              <button
                type="button"
                onClick={onGenerateTestIncident}
                disabled={generating}
                className="mt-2 h-9 rounded-lg bg-indigo-600 px-3 text-sm font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {generating ? "Generating..." : "Generate Test Incident"}
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
