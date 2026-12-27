from datetime import datetime, timedelta, timezone

import yaml

import config_api
from data_api import child, read

CLEANUP_WINDOWS = 2


# Match the controller's admission horizon without rereading the schedule on each poll.
def info(directory, document, root):
    limits = document["limits"]
    result = {"created_utc": document.get("created_utc"), "series_end_utc": document.get("series_end_utc")}
    if result["series_end_utc"]:
        end = datetime.fromisoformat(result["series_end_utc"].replace("Z", "+00:00"))
        resume = (directory / "outcomes.json").is_file()
        required = limits["run_timeout_seconds" if resume else "series_budget_seconds"]
        latest = end - timedelta(seconds=required)
        result["latest_start_utc"] = latest.isoformat()
        if latest < datetime.now(timezone.utc):
            result["blocked"] = "До конца допуска недостаточно времени. Подготовьте новую серию."
    if not (root / "build/series-tls" / directory.name / "server/good/cert.pem").is_file():
        result.setdefault("blocked", "Сертификат серии отсутствует. Подготовьте новую серию.")
    return result


# Preserve recovery of interrupted work even if another planned run cannot fit.
def check_resume(saved, document):
    statuses = {row["status"] for row in saved.get("runs", [])}
    if "planned" not in statuses or "running" in statuses or not saved.get("deadline_utc"):
        return None
    limits = document["limits"]
    if "run_timeout_seconds" not in limits or "cleanup_timeout_seconds" not in limits:
        return None
    reserve = limits["run_timeout_seconds"] + CLEANUP_WINDOWS * limits["cleanup_timeout_seconds"]
    deadline = datetime.fromisoformat(saved["deadline_utc"].replace("Z", "+00:00"))
    if deadline - datetime.now(timezone.utc) < timedelta(seconds=reserve):
        return f"Для следующего прогона и очистки нужно {reserve} с. Остатка бюджета недостаточно."
    return None


# Keep lists together so profile additions and transport changes stay readable.
def settings(source, prefix=""):
    for name, value in source.items():
        key = prefix + name
        if isinstance(value, dict):
            yield from settings(value, key + ".")
        else:
            yield key, value


# Compare validated values rather than YAML whitespace or comments.
def compare(main, prepared, query):
    if not prepared or query.get("id") != prepared["id"]:
        raise ValueError("Подготовленная серия изменилась. Обновите страницу.")
    directory = main / prepared["id"]
    saved = read(directory, "outcomes.json")
    if saved and (blocked := check_resume(saved, read(directory, "admission.json"))):
        return dict(blocked=blocked)
    snapshot = child(directory, "config/benchmark.yaml")
    if not snapshot.is_file():
        raise ValueError("Снимок конфигурации отсутствует. Подготовьте новую серию.")
    source = snapshot.read_text()
    plan = config_api.plan_for(source)
    path = config_api.path_for(query.get("config"))
    try:
        current = path.read_text()
        selected = config_api.plan_for(current)
    except (OSError, ValueError):
        return dict(plan=plan, changes=[], warning="Выбранный файл недоступен или некорректен. Запуск использует снимок серии.")
    before = dict(settings(yaml.safe_load(source)), runs=plan["runs"])
    after = dict(settings(yaml.safe_load(current)), runs=selected["runs"])
    changes = [
        dict(key=key, snapshot=value, selected=after[key])
        for key, value in before.items() if value != after[key]
    ]
    return dict(plan=plan, changes=changes)
