import codecs
import fcntl
import json
import mimetypes
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import nullcontext
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "dashboard/client/dist"
MAIN = ROOT / "results/main"
LATEST = ROOT / "build/latest-experiment"
LOCK_ATTEMPTS = 100
LOCK_INTERVAL_SECONDS = 0.1
MAX_REQUEST = 256 * 1024
LOG_CHUNK = 64 * 1024
ALL = ("build", "validate-config", "show-plan", "smoke", "measurement-smoke")
CHECKS = (*ALL, "docker-test", "python-test", "analysis-test", "acceptance-test",
          "controller-test", "comparison-test", "quick", "quick-integration", "quick-calibration")


# Identify the active series from Linux file locks.
def running():
    paths = list(MAIN.glob("*/execution.flock"))
    if not paths:
        return None
    if sys.platform == "darwin":
        # Darwin struct flock uses two offsets, a PID, lock type and origin.
        layout = struct.Struct("qqihh")
        probe = layout.pack(0, 0, 0, fcntl.F_RDLCK, os.SEEK_SET)
        for path in paths:
            with path.open("rb") as stream:
                _, _, _, lock_type, _ = layout.unpack(fcntl.fcntl(stream, fcntl.F_GETLK, probe))
                if lock_type == fcntl.F_WRLCK:
                    return path.parent.name
        return None
    held = set()
    for line in Path("/proc/locks").read_text().splitlines():
        fields = line.split()
        if fields[1] == "FLOCK" and fields[3] == "WRITE":
            major, minor, inode = fields[5].split(":")
            held.add((os.makedev(int(major, 16), int(minor, 16)), int(inode)))
    for path in paths:
        stat = path.stat()
        if (stat.st_dev, stat.st_ino) in held:
            return path.parent.name
    return None


if __name__ == "__main__" and sys.argv[1:] == ["--running"]:
    print(running() or "")
    sys.exit(0)

import config_api
import data_api
import launch
import readiness


# Resolve the exact prepared snapshot used by the experiment script.
def prepared():
    if not LATEST.is_file():
        return None
    target = LATEST.read_text().strip()
    if not re.fullmatch(r"results/main/final-[a-zA-Z0-9_-]+", target):
        return None
    directory = ROOT / target
    admission = directory / "admission.json"
    if directory.resolve() != directory or not admission.is_file():
        return None
    document = json.loads(admission.read_text())
    return dict(id=directory.name, budget=document["limits"]["series_budget_seconds"],
                **launch.info(directory, document, ROOT))


# Bind the command to the reviewed series even if another preparation changes latest.
def experiment(series, env):
    current = prepared()
    if not current or current["id"] != series:
        raise ValueError("Подготовленная серия изменилась. Обновите страницу.")
    if current.get("blocked"):
        raise ValueError(current["blocked"])
    directory = MAIN / series
    outcomes = directory / "outcomes.json"
    if outcomes.exists():
        saved = json.loads(outcomes.read_text())
        if reason := launch.check_resume(saved, json.loads((directory / "admission.json").read_text())):
            raise ValueError(reason)
        if "deadline_utc" in saved:
            remaining = datetime.fromisoformat(saved["deadline_utc"].replace("Z", "+00:00")).timestamp() - time.time()
            if remaining <= 0:
                raise ValueError("Срок серии истёк.")
        if all(row["status"] not in ("planned", "running") for row in saved["runs"]):
            raise ValueError("Серия уже завершена.")
    tls = ROOT / "build/series-tls" / series
    if not (tls / "server/good/cert.pem").is_file():
        raise ValueError("Сертификат серии отсутствует. Подготовьте новую серию.")
    env["SERIES_TLS_DIR"] = str(tls)
    return ["make", "experiment", f"SERIES_DIR=results/main/{series}", "ALLOW_REAL_EXPERIMENTS=yes"]


class Jobs:
    # Keep one local command and its output for all browser tabs.
    def __init__(self):
        self.lock = threading.Lock()
        self.job = None
        self.last_deleted = None
        self.closing = False
        self.log = tempfile.TemporaryFile(buffering=0)

    # Report active measurements even after restarting the dashboard.
    def status(self):
        active = running()
        busy = bool(active or (self.job and self.job["exit"] is None))
        status = dict(busy=busy, running=active, prepared=prepared(), job=self.job)
        if self.last_deleted:
            status["last_deleted"] = self.last_deleted
        return status

    # Read a bounded chunk without seeking the subprocess output descriptor.
    def output(self, offset):
        size = os.fstat(self.log.fileno()).st_size
        if not 0 <= offset <= size:
            offset = 0
        chunk = os.pread(self.log.fileno(), LOG_CHUNK, offset)
        text, consumed = codecs.utf_8_decode(chunk, "replace", False)
        return dict(text=text, offset=offset + consumed)

    # Serialize edits and launches to prevent a config change during preparation.
    def submit(self, path, body):
        with self.lock:
            if self.closing:
                raise ValueError("Панель завершает работу.")
            if path == "/api/exit":
                if self.job and self.job["exit"] is None and self.job["action"] != "start":
                    raise ValueError("Дождитесь окончания проверки или подготовки.")
                self.closing = True
                return dict(closing=True)
            if self.status()["busy"]:
                raise ValueError("Стенд занят. Дождитесь окончания текущей задачи.")
            if path == "/api/delete":
                directory = data_api.series_directory(MAIN, body.get("id"))
                series = directory.name
                if directory not in MAIN.iterdir():
                    raise ValueError("Укажите точное имя серии.")
                latest = LATEST.is_file() and LATEST.read_text().strip() == f"results/main/{series}"
                if latest and LATEST.resolve() != LATEST:
                    raise ValueError("Недопустимый путь к указателю серии.")
                shutil.rmtree(directory)
                if self.job and (series in (self.job.get("series"), self.job.get("analysis_id"))
                                 or (latest and self.job["action"] == "prepare")):
                    self.job = None
                    self.log.seek(0)
                    self.log.truncate()
                self.last_deleted = series
                if latest:
                    try:
                        if LATEST.read_text().strip() == f"results/main/{series}":
                            LATEST.unlink(missing_ok=True)
                    except FileNotFoundError:
                        pass
                    except OSError:
                        return dict(deleted=series, warning="Не удалось очистить указатель последней серии.")
                return dict(deleted=series)
            if path == "/api/config":
                return data_api.save(body)
            if path != "/api/run":
                raise FileNotFoundError()
            action = body.get("action")
            env = os.environ.copy()
            for key in ("CONFIG", "SERIES_TLS_DIR", "ALLOW_REAL_EXPERIMENTS", "MAKEFLAGS"):
                env.pop(key, None)
            series = body.get("series")
            isolated = action == "start" and body.get("isolated", True) is True
            if action == "start":
                command = experiment(series, env)
            elif action == "analyze":
                if not isinstance(series, str) or not re.fullmatch(r"[a-zA-Z0-9_-]+", series):
                    raise ValueError("Недопустимый идентификатор серии.")
                directory = data_api.child(MAIN, series)
                if not data_api.analysis_code(directory) or not data_api.child(directory, "config/benchmark.yaml").is_file():
                    raise ValueError("Повторный анализ доступен после ошибки анализа серии со снимком.")
                command = ["make", "analyze", f"SERIES=results/main/{series}"]
            elif action in (*CHECKS, "all", "prepare"):
                config = config_api.path_for(body.get("config") or "configs/benchmark.yaml")
                if not config.is_file():
                    raise ValueError("Сохраните конфигурацию перед запуском.")
                env["CONFIG"] = str(config.relative_to(ROOT))
                if action == "prepare":
                    config_api.plan_for(config.read_text())
                    command = ["./scripts/prepare-experiment.sh"]
                else:
                    command = ["make", *(ALL if action == "all" else (action,))]
            else:
                raise ValueError("Неизвестная команда.")
            self.log.seek(0)
            self.log.truncate()
            self.log.write(("$ " + " ".join(command) + "\n").encode())
            target = nullcontext(self.log)
            if action == "start":
                target = (MAIN / series / "overnight.log").open("ab")
            with target as output:
                process = subprocess.Popen(command, cwd=ROOT, env=env, stdin=subprocess.DEVNULL,
                                           stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
            self.job = dict(action=action, started=time.time(), exit=None, isolated=isolated,
                            series=series if action == "start" else None)
            if action == "analyze":
                self.job["analysis_id"] = series
            if isolated:
                until = time.monotonic() + LOCK_ATTEMPTS * LOCK_INTERVAL_SECONDS
                while time.monotonic() < until:
                    if process.poll() is not None:
                        break
                    try:
                        if running() == series:
                            return self.job
                    except OSError:
                        break
                    time.sleep(LOCK_INTERVAL_SECONDS)
                self.job["isolated"] = False
            threading.Thread(target=self.wait, args=(process, self.job), daemon=action == "start").start()
            return self.job

    # Leave the detached executor independent of dashboard shutdown.
    def wait(self, process, job):
        code = process.wait()
        if job["action"] == "analyze" and not code:
            try:
                key = data_api.retry_key(MAIN / job["analysis_id"])
                if key:
                    data_api.RETRIES.mkdir(exist_ok=True)
                    data_api.child(data_api.RETRIES, key).touch()
            except (OSError, ValueError):
                self.log.write("Не удалось сохранить статус анализа в панели.\n".encode())
        job["exit"] = code


class Handler(BaseHTTPRequestHandler):
    # Disable repetitive access logging during measurements.
    def log_message(self, *args):
        pass

    # Serve local assets and JSON under a same-origin policy.
    def respond(self, value, status=200):
        if isinstance(value, tuple):
            content, mime = value
        else:
            content, mime = json.dumps(value, ensure_ascii=False).encode(), "application/json"
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(content)

    # Reject foreign browser requests and translate errors for the UI.
    def dispatch(self):
        host = self.headers.get("Host")
        port = self.server.server_port
        if host not in (f"127.0.0.1:{port}", f"localhost:{port}") or self.headers.get("Origin") not in (None, f"http://{host}"):
            return self.respond({"error": "Доступ только с локального адреса."}, 403)
        url = urlsplit(self.path)
        try:
            if self.command == "POST":
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= MAX_REQUEST or self.headers.get_content_type() != "application/json":
                    raise ValueError("Ожидается JSON до 256 КБ.")
                body = json.loads(self.rfile.read(size))
                if not isinstance(body, dict):
                    raise ValueError("Ожидается объект JSON.")
                result = self.server.jobs.submit(url.path, body)
                if url.path == "/api/exit" or (url.path == "/api/run" and result["isolated"]):
                    try:
                        return self.respond(result)
                    finally:
                        threading.Thread(target=self.server.shutdown).start()
            else:
                result = self.read(url.path, dict(parse_qsl(url.query)))
            self.respond(result)
        except FileNotFoundError:
            self.respond({"error": "Файл или команда не найдены."}, 404)
        except (ValueError, KeyError, TypeError, OSError) as exc:
            self.respond({"error": str(exc)}, 400)

    do_GET = do_POST = dispatch

    # Route read-only requests and constrain static paths to the built frontend.
    def read(self, path, query):
        if path == "/api/readiness":
            with self.server.jobs.lock:
                if self.server.jobs.status()["busy"]:
                    raise ValueError("Диагностика недоступна во время работы стенда.")
                return readiness.inspect_environment()
        if path == "/api/launch":
            if self.server.jobs.status()["busy"]:
                raise ValueError("Сравнение доступно после освобождения стенда.")
            return launch.compare(MAIN, prepared(), query)
        if path == "/api/status":
            return self.server.jobs.status()
        if path == "/api/log" and "id" not in query:
            return self.server.jobs.output(int(query.get("offset", "0")))
        if path in ("/api/results", "/api/file", "/api/comparison") and self.server.jobs.status()["busy"]:
            raise ValueError("Аналитика приостановлена до завершения работы стенда.")
        if path == "/api/file" and query.get("name") == "command.log" and "id" not in query:
            jobs = self.server.jobs
            with jobs.lock:
                if jobs.status()["busy"]:
                    raise ValueError("Дождитесь окончания команды.")
                return os.pread(jobs.log.fileno(), os.fstat(jobs.log.fileno()).st_size, 0), "text/plain"
        if path.startswith("/api/"):
            return data_api.get(path, query)
        asset = (DIST / (path.lstrip("/") or "index.html")).resolve()
        if DIST not in asset.parents or not asset.is_file():
            raise FileNotFoundError()
        return asset.read_bytes(), mimetypes.guess_type(str(asset))[0] or "application/octet-stream"


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8080), Handler) as server:
        server.jobs = Jobs()
        print("Панель стенда доступна на http://127.0.0.1:8080", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
