set -eu
. docker/lib/config.sh
sh docker/lib/release-state.sh
docker run --rm -e BENCH_CONFIG_DIR --network none -e PYTHONDONTWRITEBYTECODE=1 -v "$PWD:/bench" -w /bench wswt-bench-analyzer:dev python -B -m execution.experiments "$@"
