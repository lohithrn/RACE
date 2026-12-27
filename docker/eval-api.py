#!/usr/bin/env python3
import hmac
import json
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
import zipfile
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

API_KEY = os.environ.get("API_SERVER_KEY", "").strip()
SCRIPTS_MAIN = "/home/dev/eval-scripts/main.mjs"
RESULTS_ROOT = "/home/dev/eval-results"
JOBS_ROOT = os.path.join(RESULTS_ROOT, "jobs")
HERMES_RUNS_URL = "http://127.0.0.1:8642/v1/runs"

JOB_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,80}$")
JOBS_LOCK = threading.Lock()
ACTIVE_JOBS = {}  # job_id -> metadata dict while running

os.makedirs(JOBS_ROOT, exist_ok=True)


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def authorized(headers) -> bool:
    if not API_KEY or len(API_KEY) < 16:
        return False
    auth = headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return False
    token = auth[len("Bearer "):].strip()
    return hmac.compare_digest(token, API_KEY)


def call_hermes_prompt(prompt: str, goal: str = "", params: dict | None = None) -> dict:
    payload = prompt
    if goal:
        payload = f"Goal: {goal}\n\n{prompt}" if prompt else f"Goal: {goal}"
    if params:
        payload = f"{payload}\n\nParams: {json.dumps(params)}"

    req = urllib.request.Request(
        HERMES_RUNS_URL,
        data=json.dumps({"input": payload}).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            return {"status": resp.status, "body": json.loads(resp.read().decode("utf-8"))}
    except urllib.error.HTTPError as exc:
        return {"status": exc.code, "error": exc.read().decode("utf-8", errors="replace")}
    except Exception as exc:
        return {"status": 502, "error": str(exc)}


def normalize_eval_tests(body: dict) -> str:
    raw = body.get("eval_tests", body.get("evals", ""))
    if isinstance(raw, list):
        return ",".join(str(x).strip() for x in raw if str(x).strip())
    return str(raw or "").strip()


def save_job_meta(job_dir: str, meta: dict):
    os.makedirs(job_dir, exist_ok=True)
    tmp_path = os.path.join(job_dir, "job.json.tmp")
    final_path = os.path.join(job_dir, "job.json")
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    os.replace(tmp_path, final_path)


def load_job_meta(job_id: str) -> dict | None:
    if not JOB_ID_RE.match(job_id):
        return None
    with JOBS_LOCK:
        if job_id in ACTIVE_JOBS:
            meta = dict(ACTIVE_JOBS[job_id])
            meta["elapsed_seconds"] = round(time.time() - meta.get("_started_ts", time.time()), 2)
            meta.pop("_started_ts", None)
            return meta

    meta_path = os.path.join(JOBS_ROOT, job_id, "job.json")
    if not os.path.isfile(meta_path):
        return None
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            meta = json.load(f)
        meta.pop("_started_ts", None)
        return meta
    except Exception:
        return None


def execute_job(eval_tests: str, prompt: str, goal: str, run_hermes: bool, params: dict, out_root: str) -> dict:
    result = {"ok": True, "exit_code": 0}

    if eval_tests:
        env = {
            **os.environ,
            "DISPLAY": ":1",
            "EVAL_PROMPT": prompt,
            "EVAL_GOAL": goal,
            "EVAL_PARAMS_JSON": json.dumps(params or {}),
            "EVAL_RESULTS_ROOT": out_root,
        }
        proc = subprocess.run(
            ["node", SCRIPTS_MAIN, eval_tests],
            capture_output=True,
            text=True,
            env=env,
        )
        with open(os.path.join(out_root, "stdout.log"), "w", encoding="utf-8") as f:
            f.write(proc.stdout or "")
        with open(os.path.join(out_root, "stderr.log"), "w", encoding="utf-8") as f:
            f.write(proc.stderr or "")

        summary = None
        summary_path = os.path.join(out_root, "summary.json")
        if os.path.isfile(summary_path):
            try:
                with open(summary_path, "r", encoding="utf-8") as f:
                    summary = json.load(f)
            except Exception:
                summary = None

        result["exit_code"] = proc.returncode
        result["ok"] = proc.returncode == 0
        result["summary"] = summary
        result["stdout"] = proc.stdout[-4000:] if proc.stdout else ""
        result["stderr"] = proc.stderr[-4000:] if proc.stderr else ""

    if (prompt or goal) and (run_hermes or not eval_tests):
        hermes_res = call_hermes_prompt(prompt, goal=goal, params=params)
        result["hermes"] = hermes_res
        hermes_ok = 200 <= hermes_res.get("status", 500) < 300
        with open(os.path.join(out_root, "hermes-response.json"), "w", encoding="utf-8") as f:
            json.dump(hermes_res, f, indent=2)
        if not eval_tests:
            result["ok"] = hermes_ok
            result["exit_code"] = 0 if hermes_ok else 1
        elif not hermes_ok:
            result["ok"] = False

    return result


def run_job_worker(job_id: str, job_dir: str, eval_tests: str, prompt: str, goal: str, run_hermes: bool, params: dict):
    started_ts = time.time()
    try:
        outcome = execute_job(eval_tests, prompt, goal, run_hermes, params, job_dir)
        status = "completed" if outcome.get("ok") else "failed"
    except Exception as exc:
        outcome = {"ok": False, "exit_code": 1, "error": str(exc)}
        status = "failed"

    with JOBS_LOCK:
        meta = dict(ACTIVE_JOBS.get(job_id, {}))
        meta.update({
            "job_id": job_id,
            "status": status,
            "active": False,
            "ok": outcome.get("ok", False),
            "exit_code": outcome.get("exit_code", 1),
            "finished_at": utc_now(),
            "elapsed_seconds": round(time.time() - started_ts, 2),
            "summary": outcome.get("summary"),
            "hermes": outcome.get("hermes"),
            "error": outcome.get("error"),
        })
        meta.pop("_started_ts", None)
        save_job_meta(job_dir, meta)
        ACTIVE_JOBS.pop(job_id, None)


def build_artifacts_zip(job_id: str, job_dir: str) -> str:
    fd, tmp_zip = tempfile.mkstemp(prefix=f"{job_id}-", suffix=".zip")
    os.close(fd)
    with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for root, _, files in os.walk(job_dir):
            for name in sorted(files):
                if name.endswith(".tmp"):
                    continue
                full = os.path.join(root, name)
                arcname = os.path.relpath(full, job_dir)
                zf.write(full, arcname=os.path.join(job_id, arcname))
    return tmp_zip


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _send_json(self, code: int, payload: dict):
        raw = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"ok": False, "error": "Invalid Content-Length"})
            return None
        raw_body = self.rfile.read(length) if length > 0 else b"{}"
        try:
            return json.loads(raw_body.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "Invalid JSON body"})
            return None

    def do_GET(self):
        path = urlparse(self.path).path.rstrip("/") or "/"

        if path == "/health":
            self._send_json(200, {"ok": True, "service": "race-eval-api"})
            return

        if not authorized(self.headers):
            self._send_json(401, {"ok": False, "error": "Unauthorized. Set Authorization: Bearer <API_SERVER_KEY>"})
            return

        if path == "/jobs":
            jobs = []
            if os.path.isdir(JOBS_ROOT):
                for entry in sorted(os.listdir(JOBS_ROOT), reverse=True)[:20]:
                    meta = load_job_meta(entry)
                    if meta:
                        jobs.append(meta)
            self._send_json(200, {"ok": True, "jobs": jobs})
            return

        m_art = re.match(r"^/jobs/([^/]+)/artifacts$", path)
        if m_art:
            job_id = m_art.group(1)
            meta = load_job_meta(job_id)
            if not meta:
                self._send_json(404, {"ok": False, "error": f"Job not found: {job_id}"})
                return
            if meta.get("active"):
                self._send_json(202, {
                    "ok": True,
                    "job_id": job_id,
                    "status": "running",
                    "active": True,
                    "message": "Job is still active and running",
                    "started_at": meta.get("started_at"),
                    "elapsed_seconds": meta.get("elapsed_seconds"),
                })
                return

            job_dir = os.path.join(JOBS_ROOT, job_id)
            zip_path = build_artifacts_zip(job_id, job_dir)
            try:
                size = os.path.getsize(zip_path)
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Disposition", f'attachment; filename="{job_id}-artifacts.zip"')
                self.send_header("Content-Length", str(size))
                self.send_header("X-Job-Status", str(meta.get("status", "completed")))
                self.end_headers()
                with open(zip_path, "rb") as zf:
                    while True:
                        chunk = zf.read(65536)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
            finally:
                try:
                    os.remove(zip_path)
                except OSError:
                    pass
            return

        m_job = re.match(r"^/jobs/([^/]+)$", path)
        if m_job:
            job_id = m_job.group(1)
            meta = load_job_meta(job_id)
            if not meta:
                self._send_json(404, {"ok": False, "error": f"Job not found: {job_id}"})
                return
            code = 202 if meta.get("active") else 200
            self._send_json(code, meta)
            return

        self._send_json(404, {"ok": False, "error": "Not found. Use POST /jobs, GET /jobs/<job_id>/artifacts, or POST /run"})

    def do_POST(self):
        path = urlparse(self.path).path.rstrip("/") or "/"
        if path not in ("/jobs", "/run"):
            self._send_json(404, {"ok": False, "error": "Not found. Use POST /jobs or POST /run"})
            return

        if not authorized(self.headers):
            self._send_json(401, {"ok": False, "error": "Unauthorized. Set Authorization: Bearer <API_SERVER_KEY>"})
            return

        body = self._read_json()
        if body is None:
            return

        eval_tests = normalize_eval_tests(body)
        prompt = str(body.get("prompt", "") or "").strip()
        goal = str(body.get("goal", "") or "").strip()
        run_hermes = bool(body.get("run_hermes", False))
        raw_params = body.get("params")
        params: dict = raw_params if isinstance(raw_params, dict) else {}

        if not eval_tests and not prompt and not goal:
            self._send_json(400, {"ok": False, "error": "Provide 'eval_tests' (e.g. '*' or 'verify-desktop'), 'goal', and/or 'prompt'"})
            return

        if path == "/run":
            res = execute_job(eval_tests, prompt, goal, run_hermes, params, RESULTS_ROOT)
            res["eval_tests"] = eval_tests or None
            res["prompt"] = prompt or None
            res["goal"] = goal or None
            self._send_json(200, res)
            return

        # Async POST /jobs
        ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
        job_id = f"job_{ts}_{uuid.uuid4().hex[:6]}"
        job_dir = os.path.join(JOBS_ROOT, job_id)
        os.makedirs(job_dir, exist_ok=True)

        meta = {
            "ok": True,
            "job_id": job_id,
            "status": "running",
            "active": True,
            "eval_tests": eval_tests or None,
            "goal": goal or None,
            "prompt": prompt or None,
            "run_hermes": run_hermes,
            "params": params,
            "started_at": utc_now(),
            "_started_ts": time.time(),
            "status_url": f"/jobs/{job_id}",
            "artifacts_url": f"/jobs/{job_id}/artifacts",
        }
        with JOBS_LOCK:
            ACTIVE_JOBS[job_id] = meta
            save_job_meta(job_dir, {k: v for k, v in meta.items() if k != "_started_ts"})

        t = threading.Thread(
            target=run_job_worker,
            args=(job_id, job_dir, eval_tests, prompt, goal, run_hermes, params),
            daemon=True,
        )
        t.start()

        public_meta = {k: v for k, v in meta.items() if k != "_started_ts"}
        self._send_json(202, public_meta)


print("RACE Eval API listening on :8700")
ThreadingHTTPServer(("0.0.0.0", 8700), Handler).serve_forever()
