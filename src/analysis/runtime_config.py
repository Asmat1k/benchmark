import hashlib
import json
import os
import tempfile
from functools import cache
from pathlib import Path

CONFIGS = Path(__file__).resolve().parents[2] / "configs"


# Resolve relative paths before a diagnostic changes its working directory.
def source():
    return Path(os.environ.get("CONFIG", CONFIGS / "benchmark.yaml"))


# Compile each distinct input once and publish a complete immutable directory.
def materialize(data):
    from benchmark_config import compile_config, parse

    values = parse(data)
    fingerprint = hashlib.sha256(data + json.dumps(values, sort_keys=True).encode()).hexdigest()
    root = Path("build/config") / fingerprint
    root.parent.mkdir(parents=True, exist_ok=True)
    if not root.exists():
        with tempfile.TemporaryDirectory(dir=root.parent) as work:
            stage = Path(work) / "config"
            compile_config(values, stage)
            (stage / "benchmark.yaml").write_bytes(data)
            try:
                stage.rename(root)
            except OSError:
                if not root.exists():
                    raise
    if (root / "benchmark.yaml").read_bytes() != data or any(
        json.loads((root / f"{key}.json").read_text()) != value
        for key, value in values.items()
    ):
        raise ValueError(f"modified generated configuration: {root}")
    return root


# Use the shell-selected snapshot or compile the local YAML for standalone commands.
@cache
def runtime_root():
    selected = os.environ.get("BENCH_CONFIG_DIR")
    return Path(selected) if selected else materialize(source().read_bytes())


# Return a path suitable for binding to a report or freeze.
def config_path(name):
    return runtime_root() / f"{name}.json"


# Share parsed documents within the current process.
@cache
def config(name):
    if os.environ.get("BENCH_CONFIG_DIR"):
        return json.loads(config_path(name).read_text())
    return settings()[name]


# Load the user file once for Python callers without a prepared directory.
@cache
def settings():
    from benchmark_config import parse

    return parse(source().read_bytes())


if __name__ == "__main__":
    import sys

    print(materialize(sys.stdin.buffer.read()))
