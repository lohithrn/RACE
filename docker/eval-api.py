#!/usr/bin/env python3
import hmac
import json
import os
import subprocess
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

API_KEY = os.environ.get("API_SERVER_KEY", "").strip()
SCRIPTS_MAIN = "/home/dev/eval-scripts/main.mjs"
SUMMARY_PATH = "/home/dev/eval-results/summary.json"
HERMES_RUNS_URL = "http://127.0.0.1:8642/v1/runs"


def authorized(headers) -> bool:
    if not API_KEY or len(API_KEY) < 16:
        return False
    auth = headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return False
    token = auth[len("Bearer "):].strip()
    return hmac.compare_digest(token, API_KEY)


def call_hermes_prompt(prompt: str) -> dict:
    req = urllib.request.Request(
        HERMES_RUNS_URL,
        data=json.dumps({"input": prompt}).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return {"status": resp.status, "body": json.loads(resp.read().decode("utf-8"))}
    except urllib.error.HTTPError as exc:
        return {"status": exc.code, "error": exc.read().decode("utf-8", errors="replace")}
    except Exception as exc:
        return {"status": 502, "error": str(exc)}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _send(self, code: int, payload: dict):
        raw = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/health":
            self._send(200, {"ok": True, "service": "race-eval-api"})
            return
        self._send(404, {"ok": False, "error": "Not found. POST /run or GET /health"})

    def do_POST(self):
        if self.path != "/run":
            self._send(404, {"ok": False, "error": "Not found. Use POST /run"})
            return

        if not authorized(self.headers):
            self._send(401, {"ok": False, "error": "Unauthorized. Set Authorization: Bearer <API_SERVER_KEY>"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send(400, {"ok": False, "error": "Invalid Content-Length"})
            return

        raw_body = self.rfile.read(length) if length > 0 else b"{}"
        try:
            body = json.loads(raw_body.decode("utf-8"))
        except Exception:
            self._send(400, {"ok": False, "error": "Invalid JSON body"})
            return

        eval_tests = body.get("eval_tests", "")
        if isinstance(eval_tests, list):
            eval_tests = ",".join(str(x).strip() for x in eval_tests if str(x).strip())
        else:
            eval_tests = str(eval_tests or "").strip()

        prompt = str(body.get("prompt", "") or "").strip()
        run_hermes = bool(body.get("run_hermes", False))

        if not eval_tests and not prompt:
            self._send(400, {"ok": False, "error": "Provide 'eval_tests' (e.g. '*' or 'verify-desktop') and/or 'prompt'"})
            return

        response = {"ok": True, "eval_tests": eval_tests or None, "prompt": prompt or None}

        if eval_tests:
            env = {**os.environ, "DISPLAY": ":1", "EVAL_PROMPT": prompt}
            proc = subprocess.run(
                ["node", SCRIPTS_MAIN, eval_tests],
                capture_output=True,
                text=True,
                env=env,
            )
            summary = None
            if os.path.exists(SUMMARY_PATH):
                try:
                    with open(SUMMARY_PATH, "r", encoding="utf-8") as f:
                        summary = json.load(f)
                except Exception:
                    summary = None
            response["exit_code"] = proc.returncode
            response["ok"] = proc.returncode == 0
            response["summary"] = summary
            response["stdout"] = proc.stdout[-4000:] if proc.stdout else ""
            response["stderr"] = proc.stderr[-4000:] if proc.stderr else ""

        if prompt and (run_hermes or not eval_tests):
            hermes_res = call_hermes_prompt(prompt)
            response["hermes"] = hermes_res
            if not eval_tests:
                response["ok"] = 200 <= hermes_res.get("status", 500) < 300

        self._send(200, response)


print("RACE Eval API listening on :8700")
ThreadingHTTPServer(("0.0.0.0", 8700), Handler).serve_forever()
