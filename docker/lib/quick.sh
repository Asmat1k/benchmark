set -eu
. docker/lib/config.sh
run_dir=${QUICK_DIR:?use make quick-integration or quick-calibration}
project=${QUICK_PROJECT:?missing isolated project}

# Restrict Compose operations to this diagnostic run.
compose() { docker compose -p "$project" "$@"; }
