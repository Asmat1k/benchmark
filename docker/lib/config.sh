# Prepare immutable documents before starting any services.
BENCH_CONFIG_DIR=$(docker run --rm -i --network none -v "$PWD:/bench" -w /bench \
  wswt-bench-analyzer:dev python -B -m runtime_config < "${CONFIG:-configs/benchmark.yaml}")
export BENCH_CONFIG_DIR
BENCH_PROFILES_FILE="$PWD/$BENCH_CONFIG_DIR/profiles.json"
export BENCH_PROFILES_FILE
# Read only numeric settings and validated identifiers from the generated documents.
config_values=$(python3 - "$BENCH_CONFIG_DIR" <<'PY'
import json
import sys
from pathlib import Path

root = Path(sys.argv[1])
plan = json.loads((root / "plan.json").read_text())
limits = json.loads((root / "thresholds.json").read_text())
profiles = json.loads((root / "profiles.json").read_text())
print(plan["frame_bytes"], plan["master_seed"], limits["frequency_hz"], limits["reserve_hz"],
      *(p["id"] for p in profiles["profiles"]))
PY
)
# Keep the caller's positional arguments intact.
set_benchmark_values() {
  BENCH_FRAME_BYTES=$1
  BENCH_SEED=$2
  BENCH_FREQUENCIES="$3 $4"
  shift 4
  BENCH_PROFILES="$*"
  export BENCH_FRAME_BYTES BENCH_SEED BENCH_FREQUENCIES BENCH_PROFILES
}
set_benchmark_values $config_values
