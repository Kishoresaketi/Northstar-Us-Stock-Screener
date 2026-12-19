"""Optional LLM layer for the Northstar chatbot.

Deterministic answers in chatbot.js are the default and need no key.
If NORTHSTAR_LLM_API_KEY is set in the Vercel environment, this endpoint
can rephrase a deterministic, cited answer. It never invents figures:
the model receives only the cited answer and must keep every number.
No key, no call, graceful fallback marker returned.

P0 audit hardening (this was the one endpoint with none of it): the
request body is size-capped before it is read, fields are type- and
length-checked, only application/json POSTs are accepted (a cross-site
form/text POST cannot trigger a paid LLM call), same-origin is enforced
when an Origin header is present, calls are per-IP rate limited, the
upstream reply is read with a byte cap, and the API key is only ever
sent to an https URL. Errors are fixed JSON, never exception text.
"""
import json
import os
import sys
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import lib.validate as validate

MAX_BODY_BYTES = 32768
MAX_QUESTION_CHARS = 2000
MAX_ANSWER_CHARS = 20000
MAX_UPSTREAM_BYTES = 262144
# LLM calls cost money: 10/minute/IP is generous for a chat panel and
# blunts a script draining the key. Per-instance best effort, like the
# other endpoints; the platform limit is the real control.
RATE_LIMIT_MAX = 10
RATE_LIMIT_WINDOW = 60
_rate_buckets = {}


def rephrase(question, cited_answer):
    key = os.environ.get("NORTHSTAR_LLM_API_KEY")
    if not key:
        return {"mode": "deterministic", "answer": cited_answer}
    url = os.environ.get("NORTHSTAR_LLM_URL", "https://api.openai.com/v1/chat/completions")
    # The bearer key must never travel over plain http or to a URL with
    # embedded credentials, even if the environment is misconfigured.
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        return {"mode": "deterministic", "answer": cited_answer}
    model = os.environ.get("NORTHSTAR_LLM_MODEL", "gpt-4o-mini")
    body = json.dumps({
        "model": model,
        "messages": [
            {"role": "system", "content": "Rephrase clearly. Keep every number and citation exactly. Add no facts."},
            {"role": "user", "content": f"Question: {question}\n\nCited answer:\n{cited_answer}"},
        ],
    }).encode()
    req = urllib.request.Request(url, data=body, headers={
        "Content-Type": "application/json", "Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            data = validate.read_json_bounded(r, MAX_UPSTREAM_BYTES)
        answer = data["choices"][0]["message"]["content"]
        if not isinstance(answer, str) or not answer.strip():
            raise ValueError("empty LLM answer")
        return {"mode": "llm", "answer": answer[:MAX_ANSWER_CHARS]}
    except Exception:
        return {"mode": "deterministic", "answer": cited_answer}


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if validate.rate_limited(_rate_buckets, self, RATE_LIMIT_MAX,
                                 RATE_LIMIT_WINDOW):
            self._send(429, {"error": "Too many requests, try again shortly"},
                       extra_headers={"Retry-After": "60"})
            return
        content_type = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if content_type != "application/json":
            self._send(415, {"error": "Content-Type must be application/json"})
            return
        # Same-origin only when the browser sends Origin (it always does
        # for a cross-site POST). No CORS headers are emitted, so a
        # cross-origin caller can neither trigger nor read a response.
        origin = self.headers.get("Origin")
        if origin:
            host = (self.headers.get("Host") or "").strip().lower()
            origin_host = urllib.parse.urlparse(origin).netloc.lower()
            if not host or origin_host != host:
                self._send(403, {"error": "Cross-origin requests are not accepted"})
                return
        raw_length = self.headers.get("Content-Length")
        try:
            length = int(raw_length) if raw_length is not None else 0
        except (TypeError, ValueError):
            self._send(400, {"error": "Invalid Content-Length"})
            return
        if length < 0 or length > MAX_BODY_BYTES:
            self._send(413, {"error": "Request body too large"})
            return
        try:
            payload = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            self._send(400, {"error": "Request body must be valid JSON"})
            return
        if not isinstance(payload, dict):
            self._send(400, {"error": "Request body must be a JSON object"})
            return
        question = payload.get("question", "")
        answer = payload.get("answer", "")
        if not isinstance(question, str) or not isinstance(answer, str):
            self._send(400, {"error": "question and answer must be strings"})
            return
        if len(question) > MAX_QUESTION_CHARS or len(answer) > MAX_ANSWER_CHARS:
            self._send(413, {"error": "question or answer too long"})
            return
        self._send(200, rephrase(question, answer))

    def _send(self, status, obj, extra_headers=None):
        # Early rejections (415/403/413/429) never read the request
        # body; closing the connection stops the leftover bytes being
        # parsed as the next request on a keep-alive connection.
        self.close_connection = True
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Connection", "close")
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        for name, value in (extra_headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass
