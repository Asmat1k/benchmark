set -eu
PYTHONPATH="$PWD/src/analysis${PYTHONPATH:+:$PYTHONPATH}"
export PYTHONPATH
. docker/lib/config.sh
diagnostic_seconds=$(sender_probe_seconds)
reserve_hz=${BENCH_FREQUENCIES##* }
sample_count=$((diagnostic_seconds + 3))
case "${1:-trace}" in
trace)
  collections="baseline-before $BENCH_RESPONSE_PROFILE-response baseline-repeat"
  probe_script=sender_diagnostic_probe.py
  ;;
control)
  collections=baseline-control
  probe_script=sender_diagnostic_plain.py
  ;;
qualification)
  collections="baseline-q1 baseline-q2 baseline-q3"
  probe_script=sender_qualification_probe.py
  sample_count=$(((BENCH_PROBE_SLOTS + reserve_hz - 1) / reserve_hz + 5))
  ;;
*) exit 2 ;;
esac
: "${SERIES_TLS_DIR:?set to the admitted certificate directory}"
test -f "$SERIES_TLS_DIR/server/good/cert.pem"
export BENCH_TLS_DIR="$SERIES_TLS_DIR"
mkdir -p results/verify/diagnostic
run_dir=$(mktemp -d results/verify/diagnostic/sender-diagnostic.XXXXXXXX)
project="wswt-$(basename "$run_dir" | tr '[:upper:].' '[:lower:]-')"
# Run Docker Compose for this project.
compose() { docker compose -p "$project" "$@"; }
work=$(mktemp -d)
# Run the analyzer container.
analyze() { docker run --rm --network none -e BENCH_CONFIG_DIR -v "$PWD:/bench" -w /bench wswt-bench-analyzer:dev python -B "$@"; }
# Clean up resources when the command exits.
cleanup() {
  code=$?
  trap - EXIT
  if [ "$code" != 0 ] && [ -n "${dir:-}" ]; then
    for endpoint in server browser; do
      compose cp "router:/tmp/$endpoint.pcap" "$dir/$endpoint.interrupted.pcap" 2>/dev/null || true
      compose exec -T router cat "/tmp/$endpoint.log" >"$dir/$endpoint.interrupted.log" 2>/dev/null || true
    done
  fi
  for role in browser server; do
    name="$project-probe-$role"
    if docker container inspect "$name" >/dev/null 2>&1; then
      docker rm -f "$name" >/dev/null || code=1
    fi
  done
  compose down --timeout 2 || code=1
  exec 9>&-
  if [ -n "${lock_pid:-}" ]; then wait "$lock_pid" || code=1; fi
  rm -rf "$work"
  date -u +%FT%TZ >"$run_dir/ended"
  echo "$code" >"$run_dir/exit"
  echo "$run_dir"
  if command -v source_snapshot >/dev/null 2>&1; then source_snapshot after; fi
  set +x
  python3 - "$run_dir" <<'PYTHON'
import hashlib
import json
from pathlib import Path
import sys
run = Path(sys.argv[1])
rows = [dict(path=str(p), sha256=hashlib.sha256(p.read_bytes()).hexdigest())
        for p in sorted(run.rglob('*')) if p.is_file() and p.name != 'captured.json']
(run/'captured.json').write_text(json.dumps(rows,indent=2)+'\n')
PYTHON
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
mkfifo "$work/lock"
docker run --rm -i --network none -v "$PWD:/bench" -w /bench wswt-bench-analyzer:dev python -B -m execution.series hold <"$work/lock" >"$work/status" &
lock_pid=$!
exec 9>"$work/lock"
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  [ ! -s "$work/status" ] || break
  sleep 1
done
test "$(cat "$work/status")" = locked
cp "$0" "$run_dir/collector.sh"
if [ "$probe_script" = sender_qualification_probe.py ]; then
  cp "$BENCH_CONFIG_DIR/thresholds.json" "$run_dir/plan.json"
else
  cp results/verify/readiness/sender-diagnostic/plan.md "$run_dir/plan.md"
fi
# Run source snapshot for this command.
source_snapshot() {
  python3 - "$run_dir/sources-$1.json" "$BENCH_CONFIG_DIR" <<'PYTHON'
import hashlib
import json
from pathlib import Path
import sys
files = ['docker/diagnostics/calibration_probe.py', 'docker/diagnostics/sender_diagnostic_probe.py',
         'docker/diagnostics/sender_diagnostic_plain.py', 'docker/diagnostics/sender_diagnostic_resources.py',
         'docker/diagnostics/sender_qualification_probe.py', 'src/analysis/calibration/sender_quality.py', 'docker/lib/config.sh',
         'docker/commands/sender-diagnostic.sh', 'docker/lib/links.sh', 'docker/lib/calibration-neighbors.sh',
         'docker/runtime/network.sh', 'compose.yaml', 'src/analysis/benchmark_config.py', 'src/analysis/runtime_config.py']
files.extend(str(p) for p in Path(sys.argv[2]).iterdir() if p.is_file())
Path(sys.argv[1]).write_text(json.dumps({p:hashlib.sha256(Path(p).read_bytes()).hexdigest() for p in files},indent=2)+'\n')
if Path(sys.argv[1]).name == 'sources-before.json':
    for source in files:
        target=Path(sys.argv[1]).parent/'sources'/source
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(Path(source).read_bytes())
PYTHON
}
source_snapshot before
exec 2>"$run_dir/commands.log"
set -x
date -u +%FT%TZ >"$run_dir/started"
docker info --format '{{json .}}' >"$run_dir/docker-info.json"
docker ps --no-trunc >"$run_dir/containers-before.txt"
docker stats --no-stream --format '{{json .}}' >"$run_dir/stats-before.jsonl"
uname -a >"$run_dir/host.txt"
vm_stat >"$run_dir/host-memory-before.txt"
sysctl hw.ncpu hw.memsize vm.loadavg >"$run_dir/host-resources.txt"
docker run --rm --network none -v "$PWD/docker/diagnostics:/diagnostic:ro" wswt-bench-analyzer:dev python -B /diagnostic/sender_diagnostic_resources.py 5 >"$run_dir/idle-resources.jsonl"
git rev-parse HEAD >"$run_dir/commit"
compose up -d --no-build router browser server
. docker/lib/links.sh
setup_links
. docker/lib/calibration-neighbors.sh
for role in server browser; do
  name="$project-probe-$role"
  docker run -d --rm --name "$name" --cap-drop ALL --network "container:$(compose ps -q "$role")" -v "$PWD/docker/diagnostics:/diagnostic:ro" -v "$PWD/$BENCH_CONFIG_DIR:/config:ro" -e BENCH_CONFIG_DIR=/config wswt-bench-analyzer:dev python -B /diagnostic/calibration_probe.py serve >/dev/null
  for attempt in 1 2 3 4 5; do
    [ "$(docker logs "$name")" != ready ] || break
    sleep 1
  done
  test "$(docker logs "$name")" = ready
done
docker inspect $(compose ps -q) "$project-probe-browser" "$project-probe-server" >"$run_dir/inspect.json"
seed=$BENCH_SEED
for collection in $collections; do
  dir="$run_dir/$collection"
  mkdir "$dir"
  seed=$((seed + 2))
  profile=baseline
  if [ "$collection" = "$BENCH_RESPONSE_PROFILE-response" ]; then profile=$BENCH_RESPONSE_PROFILE; fi
  compose exec -T router sh /usr/local/bin/network profile "$profile" "$seed" "$((seed + 1))" >"$dir/profile.txt"
  compose exec -T router tc -s -j qdisc show >"$dir/qdisc-before.json"
  for role in server browser; do
    docker exec "$project-probe-$role" rm -f /tmp/qualification-ready
    compose exec -d router sh -c 'role=$1; echo $$ > "/tmp/$role.pid"; exec tcpdump -Q in -n -U -s 96 -i "to_$role" -w "/tmp/$role.pcap" 2>"/tmp/$role.log"' sh "$role"
    compose exec -T router timeout 5 sh -c 'until grep -q "listening on" "/tmp/$1.log"; do sleep .05; done' sh "$role"
    docker exec "$project-probe-$role" python -B /diagnostic/sender_diagnostic_resources.py "$sample_count" /tmp/qualification-ready >"$dir/$role-resources.jsonl" &
    if [ "$role" = browser ]; then browser_sampler=$!; else server_sampler=$!; fi
  done
  compose exec -T router sh -c 'for n in $(seq 1 "$1"); do cut -d" " -f1 /proc/uptime; tc -s -j qdisc show; cat /sys/fs/cgroup/cpu.stat /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.events; echo snapshot-end; sleep 1; done' sh "$sample_count" >"$dir/router-resources.txt" &
  router_sampler=$!
  for attempt in 1 2 3 4 5; do
    if docker exec "$project-probe-browser" test -f /tmp/qualification-ready && docker exec "$project-probe-server" test -f /tmp/qualification-ready && grep -q '^snapshot-end$' "$dir/router-resources.txt"; then break; fi
    sleep 1
  done
  docker exec "$project-probe-browser" test -f /tmp/qualification-ready
  docker exec "$project-probe-server" test -f /tmp/qualification-ready
  grep -q '^snapshot-end$' "$dir/router-resources.txt"
  docker exec "$project-probe-browser" python -B "/diagnostic/$probe_script" 172.28.20.10 "$(basename "$run_dir")/$collection" >"$dir/probe.json"
  for sampler in "$browser_sampler" "$server_sampler" "$router_sampler"; do wait "$sampler"; done
  for role in server browser; do
    compose exec -T router sh -c 'pid=$(cat "/tmp/$1.pid"); kill -INT "$pid"; timeout 5 sh -c "while kill -0 $pid 2>/dev/null; do sleep .05; done"' sh "$role"
    compose cp "router:/tmp/$role.pcap" "$dir/$role.pcap"
    compose exec -T router cat "/tmp/$role.log" >"$dir/$role.log"
    grep -x '0 packets dropped by kernel' "$dir/$role.log" >/dev/null
    compose exec -T router rm "/tmp/$role.log"
  done
  compose exec -T router tc -s -j qdisc show >"$dir/qdisc-after.json"
  if [ "$probe_script" = sender_qualification_probe.py ]; then
    python3 -B -m calibration.sender_quality "$dir/probe.json" --count "$BENCH_PROBE_SLOTS" >"$dir/sender-quality.json"
  fi
done
for role in browser server; do
  compose exec -T router ip -j neigh show dev "to_$role" >"$run_dir/router-$role-neighbors-after.json"
  docker run --rm --cap-drop ALL --network "container:$(compose ps -q "$role")" --entrypoint ip wswt-bench-router:dev -j neigh show dev bench0 >"$run_dir/$role-neighbors-after.json"
done
docker stats --no-stream --format '{{json .}}' >"$run_dir/stats-after.jsonl"
vm_stat >"$run_dir/host-memory-after.txt"
