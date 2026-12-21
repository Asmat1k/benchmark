set -eu
run_dir=${QUICK_DIR:?use make quick-integration, quick-calibration or quick-aa}
project=${QUICK_PROJECT:?missing isolated project}

# Restrict Compose operations to this diagnostic run.
compose() { docker compose -p "$project" "$@"; }
