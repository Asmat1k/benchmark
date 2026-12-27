import ipaddress
import json
import shutil
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GIB = 1024**3
MIN_DISK = 10 * GIB
CPUS = 2
MEMORY = 4109484032
SUBNETS = tuple(ipaddress.ip_network(value) for value in ("172.28.10.0/24", "172.28.20.0/24"))
TIMEOUT_SECONDS = 5


# Read Docker metadata without starting or modifying any container.
def docker(*args):
    try:
        return subprocess.run(
            ["docker", *args], check=True, capture_output=True, text=True, timeout=TIMEOUT_SECONDS
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None


# Identify existing Docker networks overlapping either measurement subnet.
def network_check():
    ids = docker("network", "ls", "-q")
    data = docker("network", "inspect", *ids.split()) if ids else "[]"
    if ids is None or not data:
        return None, "Не удалось прочитать сети Docker"
    conflicts = set()
    for network in json.loads(data):
        for config in network.get("IPAM", {}).get("Config") or []:
            if config.get("Subnet"):
                subnet = ipaddress.ip_network(config["Subnet"], strict=False)
                if any(subnet.version == lab.version and subnet.overlaps(lab) for lab in SUBNETS):
                    conflicts.add(network["Name"])
    return not conflicts, ", ".join(sorted(conflicts)) or "Свободны"


# Report preliminary checks separately from admission and active smoke tests.
def inspect_environment():
    checks = []

    # Keep unavailable checks distinct from failed requirements.
    def add(name, ok, value, advice):
        checks.append(dict(name=name, ok=ok, value=value, advice=advice))

    free = shutil.disk_usage(ROOT).free
    add("Диск хоста", free >= MIN_DISK, f"{free / GIB:.2f} ГиБ свободно",
        "Для записи результатов нужно минимум 10 ГиБ.")
    compose = docker("compose", "version", "--short")
    add("Docker Compose", bool(compose), compose or "Недоступен",
        "Проверьте установку командой docker compose version.")
    raw = docker("info", "--format", "{{json .}}")
    add("Docker Engine", bool(raw), "Доступен" if raw else "Недоступен",
        "Запустите Docker и проверьте доступ командой docker info.")
    if raw:
        info = json.loads(raw)
        system, arch = info["OSType"], info["Architecture"]
        add("Платформа Docker", system == "linux" and arch in ("arm64", "aarch64"),
            f"{system} / {arch}", "Для сборки нужен Linux ARM64 без эмуляции.")
        add("Процессоры", info["NCPU"] == CPUS, str(info["NCPU"]),
            f"Для допуска выделите Docker ровно {CPUS} CPU.")
        add("Память Docker", info["MemTotal"] == MEMORY, f"{info['MemTotal']:,} байт".replace(",", " "),
            "Для допуска Docker должен сообщать ровно 4 109 484 032 байт памяти.")
        available, detail = network_check()
        add("Подсети Docker", available, detail,
            "Проверьте сети Docker. Для измерений нужны свободные 172.28.10.0/24 и 172.28.20.0/24.")
    else:
        add("Платформа, CPU, память и подсети", None, "Нет данных", "Повторите после запуска Docker.")
    add("Диск внутри Docker", None, "При запуске серии",
        "Нужно минимум 10 ГиБ. Проверку выполняет контроллер внутри контейнера.")
    return dict(checked_at=time.time(), checks=checks)
