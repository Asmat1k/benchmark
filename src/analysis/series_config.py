from runtime_config import runtime_root
from measurement.raw import digest, read, require

BROWSER_START_MS = 15000
SMOKE_TIMEOUT_SECONDS = 30
DOCUMENTS = ("plan", "profiles", "thresholds")
FILES = ("benchmark.yaml", "policy.json", *(f"{name}.json" for name in DOCUMENTS))


# Bind both the operator's input and the actual runtime documents.
def config_hashes(root):
    return {name: digest(root / name) for name in FILES}


# Select a validated series snapshot or the compiled diagnostic settings.
def config_root(directory):
    root = directory / "config"
    admission = directory / "admission.json"
    if admission.is_file():
        value = read(admission)
        if "config_hashes" in value:
            require(
                value["execution_policy"] == "exploratory-browser-study-v2"
                and value["config_hashes"] == config_hashes(root),
                "series configuration changed",
            )
            return root
        require(not root.exists(), "unexpected series configuration")
    elif root.exists():
        require(
            read(directory / "schedule.json")["series"] == "smoke",
            "unbound configuration",
        )
        check_compiled(root)
        return root
    return runtime_root()


# Read the exact configuration recorded with each run.
def documents(root):
    return {name: read(root / f"{name}.json") for name in DOCUMENTS}


# Verify the frozen JSON files against their YAML input outside the measurement loop.
def check_compiled(root):
    from benchmark_config import load

    require(
        load(root / "benchmark.yaml")
        == dict(documents(root), policy=read(root / "policy.json")),
        "compiled configuration differs from YAML",
    )
