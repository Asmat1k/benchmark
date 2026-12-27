#!/bin/sh
set -eu
test -n "${1:-}" || {
  echo 'Usage: make analyze SERIES=path/to/series' >&2
  exit 2
}
test -d "$1" || {
  echo 'Series directory missing' >&2
  exit 2
}
analysis_series_path=$(cd "$1" && pwd -P)
shift
if [ -d "$analysis_series_path/config" ]; then
  export BENCH_CONFIG_DIR=/series/config
else
  . docker/lib/config.sh
fi
docker run --rm --network none -e BENCH_CONFIG_DIR --cpus 2 --memory 2g \
  -e PYTHONDONTWRITEBYTECODE=1 -e MPLCONFIGDIR=/tmp/matplotlib \
  -v "$PWD:/bench" -v "$analysis_series_path:/series" -w /bench wswt-bench-analyzer:dev \
  python -m reporting.analyze /series "$@"
