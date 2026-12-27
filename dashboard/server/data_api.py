import codecs
import json
import mimetypes
import re
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import config_api

MAIN = Path(__file__).resolve().parents[2] / "results/main"
CHUNK = 65536
LOG = re.compile(r"(overnight|analysis\.(stdout|stderr)|execution-logs/[\w-]+\.(stdout|stderr))\.log")
EXPORT = re.compile(r"(figures/[\w-]+\.(png|svg|pdf)|[\w-]+\.(csv|md|json|npz))")


# Restrict reads to real descendants, excluding symlinked files and folders.
def child(root, name):
    path = root / name
    if path.resolve() != path or not path.is_relative_to(root):
        raise ValueError("Недопустимый путь")
    return path


# Read optional state published by the experiment controller.
def read(directory, name):
    path = child(directory, name)
    return json.loads(path.read_bytes()) if path.is_file() else {}


# Enumerate saved main series including prepared schedules without outcomes.
def history():
    if not MAIN.is_dir() or MAIN.is_symlink():
        return []
    return sorted(
        (folder for folder in MAIN.iterdir()
         if folder.is_dir() and not folder.is_symlink()
         and (folder / "schedule.json").is_file()),
        key=lambda folder: folder.stat().st_mtime_ns, reverse=True,
    )


# Forecast remaining collection time without counting pauses between runs.
def remaining_seconds(rows, now):
    durations = []
    pending = 0
    active_seconds = 0
    for row in rows:
        if row["status"] in ("running", "planned"):
            pending += 1
            if row["status"] == "running" and row["started_utc"]:
                active_seconds = max(0, (now - timestamp(row["started_utc"])).total_seconds())
        elif (row["status"] != "interrupted" and row["reason"] != "recovered published run"
              and row["started_utc"] and row["ended_utc"]):
            elapsed = (timestamp(row["ended_utc"]) - timestamp(row["started_utc"])).total_seconds()
            if elapsed > 0:
                durations.append(elapsed)
    if not pending:
        return 0
    if not durations:
        return None
    average = sum(durations) / len(durations)
    if pending == 1 and active_seconds >= average:
        return None
    return round(average * pending - min(active_seconds, average))


# Accept UTC timestamps with either an explicit offset or a Z suffix on Python 3.10.
def timestamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


# Join outcomes to the immutable schedule without scanning raw observations.
def progress(directory, detail=True):
    state = read(directory, "outcomes.json")
    outcomes = {run["run_id"]: run for run in state.get("runs", [])}
    schedule = read(directory, "schedule.json")["runs"]
    counts = Counter(run["status"] for run in outcomes.values())
    failed = sum(counts[key] for key in ("rejected", "failed", "interrupted"))
    summary = dict(
        id=directory.name, total=len(schedule), complete=counts["complete"],
        running=counts["running"], failed=failed, finished=counts["complete"] + failed,
        report=child(directory, "derived/report.md").is_file(),
        deadline_utc=state.get("deadline_utc"), started_utc=state.get("started_utc"),
    )
    if detail:
        rows = []
        for run in schedule:
            result = outcomes.get(run["run_id"], {})
            rows.append(dict(
                run_id=run["run_id"], mode=run["mode"], profile=run["profile"],
                block=run.get("block_id", run["run_id"]), session=run.get("session_id"),
                status=result.get("status", "planned"),
                started_utc=result.get("started_utc"), ended_utc=result.get("ended_utc"),
                reason=result.get("reason"),
            ))
        now = datetime.now(timezone.utc)
        limits = read(directory, "admission.json").get("limits", {})
        summary.update(runs=rows, updated_utc=now.isoformat(),
                       run_timeout_seconds=limits.get("run_timeout_seconds"),
                       remaining_seconds=remaining_seconds(rows, now))
    return summary


# Tail a bounded portion and keep the cursor at a UTF-8 character boundary.
def log_chunk(directory, query):
    name = query.get("name", "overnight.log")
    if not LOG.fullmatch(name):
        raise ValueError("Неизвестный журнал")
    path = child(directory, name)
    if not path.is_file():
        return dict(text="", offset=0)
    with path.open("rb") as stream:
        size = stream.seek(0, 2)
        start = int(query.get("offset", max(0, size - CHUNK)))
        stream.seek(start if 0 <= start <= size else 0)
        data = stream.read(CHUNK)
        decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        text = decoder.decode(data)
        pending, _ = decoder.getstate()
        return dict(text=text, offset=stream.tell() - len(pending))


# Locate comparison figures published separately by older analyzer versions.
def figures(directory):
    derived = child(directory, "derived/figures")
    if (derived / "comparison-rtt-ecdf.png").is_file():
        return derived
    reports = child(directory, "analysis-reports")
    for report in sorted(reports.glob("comparisons-*"), reverse=True):
        folder = child(directory, report.relative_to(directory) / "figures")
        if (folder / "comparison-rtt-ecdf.png").is_file():
            return folder
    return derived


# Keep statistical decisions and missing observations as recorded by the analyzer.
def results(directory):
    derived = child(directory, "derived")
    analysis = read(derived, "analysis.json")
    keys = ("run_id", "mode", "profile", "status", "reason", "Q_ms", "S_pct", "U_pct")
    runs = [{key: run.get(key) for key in keys} for run in analysis.get("runs", [])]
    files = []
    images = figures(directory)
    for path in [*derived.glob("*"), *images.glob("*")]:
        name = path.name if path.parent == derived else "figures/" + path.name
        if EXPORT.fullmatch(name) and path.is_file() and path.resolve() == path:
            files.append(name)
    if child(directory, "config/benchmark.yaml").is_file():
        files.append("benchmark.yaml")
    return dict(runs=runs, pairs=(analysis.get("paired_statistics") or {}).get("profiles", []),
                files=sorted(files), exit_code=read(directory, "analysis-exit.json").get("exit_code"))


# Route dashboard requests to read-only series data or the configuration editor.
def get(path, query):
    if path == "/api/config":
        return config_api.get(query)
    if path == "/api/history":
        summaries = []
        for folder in history():
            try:
                summaries.append(progress(folder, False))
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                continue
        return summaries
    series_id = query.get("id")
    if series_id:
        if not re.fullmatch(r"[\w-][\w.-]*", series_id):
            raise ValueError("Недопустимый идентификатор серии")
        directory = child(MAIN, series_id)
        if not child(directory, "schedule.json").is_file():
            raise ValueError("Серия не найдена")
    else:
        folders = history()
        if not folders:
            if path == "/api/progress":
                return None
            raise ValueError("Серия не найдена")
        directory = folders[0]
    if path == "/api/progress":
        return progress(directory)
    if path == "/api/log":
        return log_chunk(directory, query)
    if path == "/api/results":
        return results(directory)
    if path == "/api/file":
        name = query.get("name", "")
        if LOG.fullmatch(name):
            return child(directory, name).read_bytes(), "text/plain"
        if name == "benchmark.yaml":
            return child(directory, "config/benchmark.yaml").read_bytes(), "text/plain"
        if EXPORT.fullmatch(name):
            folder = figures(directory) if name.startswith("figures/") else child(directory, "derived")
            mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
            return child(folder, Path(name).name).read_bytes(), mime
    raise ValueError("Неизвестный запрос")


# Save validated configuration through the editor.
def save(body):
    return config_api.save(body)
