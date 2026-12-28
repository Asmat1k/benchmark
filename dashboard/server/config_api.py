import os
import re
import sys
import tempfile
from pathlib import Path
from threading import Lock

import yaml

ROOT = Path(__file__).resolve().parents[2]
CONFIGS = ROOT / "configs"
TEMPLATE = "configs/benchmark.yaml"
NAME = re.compile(r"[A-Za-z0-9_-]+\.yaml")
WRITE_LOCK = Lock()

sys.path.insert(0, str(ROOT / "src/analysis"))
import benchmark_config


# Restrict selection to direct YAML children with CLI-safe names.
def path_for(config):
    if not isinstance(config, str) or not config.startswith("configs/") or not NAME.fullmatch(config[8:]):
        raise ValueError("Укажите файл configs/*.yaml с латинскими буквами, цифрами, дефисом или подчёркиванием.")
    path = CONFIGS / config[8:]
    if CONFIGS.is_symlink() or path.is_symlink():
        raise ValueError("Символические ссылки запрещены.")
    return path


# Validate the original text with the same parser used by the experiment.
def plan_for(source):
    if not isinstance(source, str):
        raise ValueError("Нужен текст конфигурации YAML.")
    try:
        if any(isinstance(token, yaml.tokens.AliasToken) for token in yaml.scan(source)):
            raise ValueError("Разверните ссылки YAML в явные значения.")
        compiled = benchmark_config.parse(source.encode())
    except (yaml.YAMLError, TypeError, RecursionError, OverflowError) as error:
        raise ValueError(f"Ошибка YAML. {error}") from error
    plan = compiled["plan"]
    design = compiled["policy"]["design"]
    limits = compiled["policy"]["limits"]
    deadline = compiled["thresholds"]["deadline_ms"]
    warnings = []
    for profile in compiled["profiles"]["profiles"]:
        rtt = profile["egress_delay_ms"] * 2
        if rtt >= deadline:
            warnings.append(
                f"Профиль {profile['id']}. Добавленный RTT {rtt} мс при дедлайне {deadline} мс. "
                "Даже без потерь ответ может опоздать."
            )
    active_ms = (plan["warmup_slots"] + plan["measurement_slots"]) * plan["interval_ms"]
    run_ms = active_ms + compiled["thresholds"]["horizon_ms"] + plan["min_pause_ms"] + plan["empty_queue_ms"]
    if run_ms * design["runs"] >= limits["series_budget_seconds"] * 1000:
        warnings.append("На прогоны с обязательными паузами уйдёт весь бюджет или больше. Часть прогонов может не начаться.")
    return {
        "warnings": warnings,
        "estimated_run_seconds": run_ms / 1000,
        **design,
        **limits,
        "frequency_hz": compiled["thresholds"]["frequency_hz"],
        "warmup_seconds": plan["warmup_slots"] * plan["interval_ms"] / 1000,
        "measurement_seconds": plan["measurement_slots"] * plan["interval_ms"] / 1000,
    }


# Keep broken drafts available for repair in the text editor.
def get(query):
    source = path_for(query.get("config", TEMPLATE)).read_bytes().decode()
    files = sorted(
        f"configs/{file.name}" for file in CONFIGS.glob("*.yaml")
        if NAME.fullmatch(file.name) and not file.is_symlink() and file.is_file()
    )
    result = dict(source=source, files=files, template=path_for(TEMPLATE).read_text())
    try:
        result["plan"] = plan_for(source)
    except ValueError as error:
        result.update(plan=None, problem=str(error))
    return result


# Publish a validated copy atomically after checking for concurrent edits.
def save(body):
    source = body.get("source")
    plan = plan_for(source)
    if body.get("preview"):
        return dict(plan=plan)
    path = path_for(body.get("config"))
    if path.name.lower() == "benchmark.yaml":
        raise ValueError("Сохраните настройки под новым именем. Исходный файл служит шаблоном.")
    with WRITE_LOCK:
        replacing = body.get("original") is not None
        if replacing and (not path.is_file() or path.read_bytes().decode() != body["original"]):
            raise ValueError("Файл изменён или удалён. Сохраните копию под другим именем.")
        with tempfile.NamedTemporaryFile(dir=CONFIGS, delete=False) as handle:
            draft = Path(handle.name)
            try:
                handle.write(source.encode())
                handle.close()
                if replacing:
                    draft.replace(path)
                else:
                    os.link(draft, path)
            except FileExistsError as error:
                raise ValueError("Такое имя уже занято. Выберите другое.") from error
            finally:
                draft.unlink(missing_ok=True)
    return get(body)
