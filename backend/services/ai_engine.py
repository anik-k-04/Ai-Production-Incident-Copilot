from __future__ import annotations

import json
import logging
import os
import re
from typing import Dict, List, Mapping, Optional

logger = logging.getLogger("ai_engine")

DEMO_CHAT_FALLBACK = (
    "DEMO MODE: I am currently in offline mode. Based on the logs, I recommend checking the database connection and verifying the service credentials."
)


def _first_json_object(text: str) -> Optional[dict]:
    match = re.search(r"\{[\s\S]*\}", text)
    if not match:
        return None
    try:
        return json.loads(match.group(0))
    except json.JSONDecodeError:
        return None


class IncidentAnalyzer:
    def __init__(self, model: str = "gemini-2.0-flash") -> None:
        env_model = (os.getenv("GEMINI_MODEL") or "").strip()
        self.model = env_model or model
        self.api_key = (os.getenv("GEMINI_API_KEY") or "").strip()
        self._client = None
        print(f"INFO: Gemini Key detected: {'Yes' if os.environ.get('GEMINI_API_KEY') else 'No'}")

        if not self.api_key:
            logger.warning("GEMINI_API_KEY is missing; AI incident analysis disabled.")
            return

        try:
            from google import genai

            self._client = genai.Client(api_key=self.api_key)
        except Exception:
            logger.exception("Failed to initialize Gemini client; AI incident analysis disabled.")
            self._client = None

    def chat_incident(self, *, incident_logs: List[dict], history: List[dict], message: str) -> str:
        system_instruction = (
            "You are an expert AIOps assistant. You have access to the incident logs. "
            "Answer the engineer's technical questions accurately based only on the provided context."
        )

        if not self._client:
            return DEMO_CHAT_FALLBACK

        seeded_history: List[dict] = [
            {
                "role": "user",
                "parts": [
                    {
                        "text": "Incident logs (JSON array):\n"
                        + json.dumps(incident_logs, ensure_ascii=False)
                        + "\n"
                    }
                ]
            }
        ]
        seeded_history.extend(history)

        try:
            chat = self._client.chats.create(
                model=self.model,
                config={"system_instruction": system_instruction},
                history=seeded_history
            )
            response = chat.send_message(message)
            return getattr(response, "text", None) or "No response text returned."
        except Exception as exc:
            _print_critical_key_rejected_message(exc)
            _print_genai_error_details(exc)
            logger.exception("Gemini chat request failed.")
            return DEMO_CHAT_FALLBACK

    def analyze_incident(self, logs: List[dict]) -> Dict[str, str]:
        if not self._client:
            return {
                "summary": "AI analysis unavailable because GEMINI_API_KEY is not configured.",
                "root_cause_guess": "Unknown (AI disabled).",
                "suggestion": "Set GEMINI_API_KEY and retry analysis."
            }

        prompt = (
            "You are an SRE incident assistant. Analyze the following production logs.\n\n"
            f"Logs (JSON array):\n{json.dumps(logs, ensure_ascii=False)}\n\n"
            "Return ONLY valid JSON with these keys:\n"
            '- "summary": string, exactly 2 sentences\n'
            '- "root_cause": string\n'
            '- "mitigations": array of exactly 3 strings\n'
        )

        try:
            response = self._client.models.generate_content(model=self.model, contents=prompt)
            text = getattr(response, "text", None) or ""
        except Exception as exc:
            _print_critical_key_rejected_message(exc)
            _print_genai_error_details(exc)
            logger.exception("Gemini request failed; returning fallback analysis.")
            if _should_fallback_to_mock(exc):
                return _mock_analysis(logs)
            return {
                "summary": "AI Analysis Error: Please check your API key settings",
                "root_cause_guess": "Unknown (AI error).",
                "suggestion": "Verify GEMINI_API_KEY validity, API enablement, and restrictions."
            }

        data = _first_json_object(text) or {}
        summary = str(data.get("summary") or "").strip()
        root_cause = str(data.get("root_cause") or data.get("rootCause") or "").strip()
        mitigations = data.get("mitigations")

        if isinstance(mitigations, list):
            mitigations_list = [str(x).strip() for x in mitigations if str(x).strip()]
        else:
            mitigations_list = []

        if not summary:
            summary = text.strip()[:400] or "AI response was empty."
        if not root_cause:
            root_cause = "Unknown"
        if len(mitigations_list) < 3:
            mitigations_list = (mitigations_list + ["Investigate recent deployments.", "Check downstream dependencies.", "Mitigate impact and monitor."])[:3]

        return {
            "summary": summary,
            "root_cause_guess": root_cause,
            "suggestion": "\n".join(f"{i + 1}. {m}" for i, m in enumerate(mitigations_list))
        }

    def post_mortem(self, logs: List[dict]) -> str:
        if not self._client:
            return "Post-Mortem: AI is unavailable because GEMINI_API_KEY is not configured."

        prompt = (
            "You are an SRE writing a concise incident post-mortem.\n\n"
            f"Incident logs (JSON array):\n{json.dumps(logs, ensure_ascii=False)}\n\n"
            "Return a short post-mortem with:\n"
            "- What happened (1 paragraph)\n"
            "- Root cause (1 bullet)\n"
            "- Action items (3 bullets)\n"
        )

        try:
            response = self._client.models.generate_content(model=self.model, contents=prompt)
            text = (getattr(response, "text", None) or "").strip()
            return text or "Post-Mortem: AI returned an empty response."
        except Exception as exc:
            _print_critical_key_rejected_message(exc)
            _print_genai_error_details(exc)
            logger.exception("Gemini post-mortem request failed; returning fallback post-mortem.")
            if _should_fallback_to_mock(exc):
                return _mock_post_mortem(logs)
            return "Post-Mortem: AI Analysis Error: Please check your API key settings"


def _redact_headers(headers: Mapping[str, str]) -> Dict[str, str]:
    redacted: Dict[str, str] = {}
    for k, v in headers.items():
        lk = k.lower()
        if "authorization" in lk or "api-key" in lk or "apikey" in lk or "key" == lk:
            redacted[k] = "[REDACTED]"
        else:
            redacted[k] = v
    return redacted


def _print_genai_error_details(exc: Exception) -> None:
    try:
        from google.genai import errors as genai_errors

        if isinstance(exc, genai_errors.APIError):
            print(f"GEMINI_API_ERROR: {exc!r}")
            status_code = getattr(exc, "status_code", None)
            if status_code is not None:
                print(f"GEMINI_API_ERROR_STATUS: {status_code}")
            response_json = getattr(exc, "response_json", None)
            if response_json is not None:
                print(f"GEMINI_API_ERROR_BODY: {response_json}")
            response = getattr(exc, "response", None)
            if response is not None:
                headers = getattr(response, "headers", None)
                if headers is not None:
                    print(f"GEMINI_API_RESPONSE_HEADERS: {_redact_headers(dict(headers))}")
    except Exception:
        return


def _print_critical_key_rejected_message(exc: Exception) -> None:
    try:
        from google.genai import errors as genai_errors

        if not isinstance(exc, genai_errors.APIError):
            return
        if getattr(exc, "status_code", None) != 400:
            return

        response_json = getattr(exc, "response_json", None)
        if response_json is not None:
            raw = json.dumps(response_json, ensure_ascii=False)
            if re.search(r"INVALID_ARGUMENT", raw, re.IGNORECASE):
                print("CRITICAL: Key rejected by Google. Please verify project enablement in AI Studio.")
                return

        if re.search(r"INVALID_ARGUMENT", repr(exc), re.IGNORECASE):
            print("CRITICAL: Key rejected by Google. Please verify project enablement in AI Studio.")
    except Exception:
        return


def _should_fallback_to_mock(exc: Exception) -> bool:
    try:
        from google.genai import errors as genai_errors

        if isinstance(exc, genai_errors.APIError):
            status_code = getattr(exc, "status_code", None)
            if status_code in (400, 401, 403):
                return True
            payload = getattr(exc, "response_json", None)
            if payload is not None:
                raw = json.dumps(payload, ensure_ascii=False)
                if re.search(r"API_KEY_INVALID|INVALID_ARGUMENT|invalid\\s*api\\s*key", raw, re.IGNORECASE):
                    return True
            raw = repr(exc)
            if re.search(r"API_KEY_INVALID|INVALID_ARGUMENT|invalid\\s*api\\s*key", raw, re.IGNORECASE):
                return True
            return False
    except Exception:
        pass

    raw = repr(exc)
    return re.search(r"API_KEY_INVALID|INVALID_ARGUMENT|invalid\\s*api\\s*key", raw, re.IGNORECASE) is not None


def _mock_analysis(logs: List[dict]) -> Dict[str, str]:
    service = "UnknownService"
    if logs:
        service = str(logs[0].get("service_name") or service)
    return {
        "summary": f"Mock AI Summary: Elevated errors detected for {service}. The service experienced a request spike and downstream timeouts.",
        "root_cause_guess": f"Mock Root Cause: {service} dependency timeout / transient connectivity issue.",
        "suggestion": "\n".join(
            [
                "1. Check service logs and recent deploys around the spike window.",
                "2. Verify upstream/downstream dependency health and timeouts.",
                "3. Apply mitigation (rollback, circuit breaker, scaling) and monitor recovery.",
            ]
        ),
    }


def _mock_post_mortem(logs: List[dict]) -> str:
    service = "UnknownService"
    if logs:
        service = str(logs[0].get("service_name") or service)
    return "\n".join(
        [
            f"Post-Mortem (Mock): {service} experienced elevated error rates during a simulated request spike.",
            "",
            "- Root cause: Downstream timeout / dependency saturation (simulated).",
            "- Action items:",
            "  - Add tighter SLO-based alerting and dashboards for latency/error rate.",
            "  - Introduce retries with backoff + circuit breaker for dependency calls.",
            "  - Review capacity planning and autoscaling thresholds for peak traffic.",
        ]
    )
