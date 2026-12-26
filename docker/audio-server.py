#!/usr/bin/env python3
import glob
import os
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ENABLE_AUDIO = os.environ.get("ENABLE_AUDIO", "false").strip().lower() in ("1", "true", "yes")
if not ENABLE_AUDIO:
    print("Browser audio disabled (ENABLE_AUDIO=false). Exiting cleanly.")
    sys.exit(0)

RUNTIME_DIR = os.environ.get("XDG_RUNTIME_DIR", "/tmp/runtime-dev")
os.makedirs(RUNTIME_DIR, mode=0o700, exist_ok=True)
os.chmod(RUNTIME_DIR, 0o700)

VNC_WEB_PORT = os.environ.get("HOST_VNC_WEB_PORT", "6080")

# Start PulseAudio in background for this session
pulse_proc = subprocess.Popen(
    ["pulseaudio", "--daemonize=no", "--exit-idle-time=-1"],
    env={**os.environ, "XDG_RUNTIME_DIR": RUNTIME_DIR},
    stdout=subprocess.DEVNULL,
    stderr=subprocess.STDOUT,
)
time.sleep(1.5)

subprocess.run(
    ["pactl", "load-module", "module-null-sink", "sink_name=virtual_speaker", "sink_properties=device.description=VirtualSpeaker"],
    env={**os.environ, "XDG_RUNTIME_DIR": RUNTIME_DIR},
    check=False,
)
subprocess.run(
    ["pactl", "set-default-sink", "virtual_speaker"],
    env={**os.environ, "XDG_RUNTIME_DIR": RUNTIME_DIR},
    check=False,
)

ffmpeg_candidates = sorted(glob.glob("/home/dev/.hermes/tools/ffmpeg-*/bin/ffmpeg"))
FFMPEG_BIN = ffmpeg_candidates[-1] if ffmpeg_candidates else "ffmpeg"

HTML_PAGE = f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Remote Agents Desktop + Audio</title>
  <style>
    html, body {{ margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #111; }}
    iframe {{ width: 100%; height: 100%; border: 0; }}
    #audio-btn {{
      position: fixed; top: 10px; right: 14px; z-index: 9999;
      padding: 7px 14px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.2);
      background: rgba(20,20,24,0.85); color: #fff; font: 600 13px system-ui, sans-serif;
      cursor: pointer; backdrop-filter: blur(8px);
    }}
    #audio-btn.on {{ background: #16a34a; border-color: #22c55e; }}
  </style>
</head>
<body>
  <iframe src="http://127.0.0.1:{VNC_WEB_PORT}/vnc.html?autoconnect=true&resize=scale" allow="clipboard-read; clipboard-write"></iframe>
  <button id="audio-btn" type="button">Sound: Off (click to enable)</button>
  <audio id="player"></audio>
  <script>
    const btn = document.getElementById('audio-btn');
    const player = document.getElementById('player');
    let on = false;
    btn.addEventListener('click', () => {{
      on = !on;
      if (on) {{
        player.src = '/stream.mp3?t=' + Date.now();
        player.play().catch(() => {{}});
        btn.textContent = 'Sound: On';
        btn.classList.add('on');
      }} else {{
        player.pause();
        player.removeAttribute('src');
        player.load();
        btn.textContent = 'Sound: Off (click to enable)';
        btn.classList.remove('on');
      }}
    }});
  </script>
</body>
</html>
""".encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def do_GET(self):
        if self.path.startswith("/stream.mp3"):
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            env = {**os.environ, "XDG_RUNTIME_DIR": RUNTIME_DIR}
            parec = subprocess.Popen(
                ["parec", "-d", "virtual_speaker.monitor", "--format=s16le", "--rate=48000", "--channels=2", "--latency-msec=60"],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env=env,
            )
            ff = subprocess.Popen(
                [FFMPEG_BIN, "-fflags", "nobuffer", "-flags", "low_delay", "-f", "s16le", "-ar", "48000", "-ac", "2", "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3", "-"],
                stdin=parec.stdout,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env=env,
            )
            if parec.stdout:
                parec.stdout.close()
            try:
                while True:
                    chunk = ff.stdout.read(4096) if ff.stdout else b""
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                pass
            finally:
                for p in (ff, parec):
                    try:
                        p.terminate()
                        p.wait(timeout=2)
                    except Exception:
                        p.kill()
            return

        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(HTML_PAGE)))
        self.end_headers()
        self.wfile.write(HTML_PAGE)


print("Browser audio wrapper listening on :6090")
try:
    ThreadingHTTPServer(("0.0.0.0", 6090), Handler).serve_forever()
finally:
    pulse_proc.terminate()
