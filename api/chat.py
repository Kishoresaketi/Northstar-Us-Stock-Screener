"""Optional LLM layer for the Northstar chatbot.

Deterministic answers in chatbot.js are the default and need no key.
If NORTHSTAR_LLM_API_KEY is set in the Vercel environment, this endpoint
can rephrase a deterministic, cited answer. It never invents figures:
the model receives only the cited answer and must keep every number.
No key, no call, graceful fallback marker returned.
"""
import json
import os
import urllib.request
from http.server import BaseHTTPRequestHandler


def rephrase(question, cited_answer):
    key = os.environ.get("NORTHSTAR_LLM_API_KEY")
    if not key:
        return {"mode": "deterministic", "answer": cited_answer}
    url = os.environ.get("NORTHSTAR_LLM_URL", "https://api.openai.com/v1/chat/completions")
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
            data = json.load(r)
        return {"mode": "llm", "answer": data["choices"][0]["message"]["content"]}
    except Exception:
        return {"mode": "deterministic", "answer": cited_answer}


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        payload = json.loads(self.rfile.read(n) or b"{}")
        out = rephrase(payload.get("question", ""), payload.get("answer", ""))
        raw = json.dumps(out).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)
