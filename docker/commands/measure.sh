set -eu
series_dir=$1
index=$2
case "$series_dir" in results/verify/measurement/*|results/verify/diagnostic/*|results/verify/raw/*|results/pilot/*|results/main/*) ;; *) exit 2 ;; esac
case "$series_dir" in *..*|*[!A-Za-z0-9_./-]*) exit 2 ;; esac
case "$index" in ''|*[!0-9]*) exit 2 ;; esac
test -f "$series_dir/schedule.json"
if [ -d "$series_dir/config" ]; then
    export BENCH_CONFIG_DIR="$series_dir/config"
elif [ -z "${BENCH_CONFIG_DIR:-}" ] && [ -z "${BENCH_CONTROLLER_RESPONSE:-}" ]; then
    . docker/lib/config.sh
fi
mkdir -p build
work=$(mktemp -d "${TMPDIR:-/tmp}/wswt-measure.XXXXXXXX")
stage=prepare
prepared=0
project="wswt-d3-$(basename "$work" | tr '[:upper:].' '[:lower:]-')"
run_dir="$series_dir/$project.partial"
# Run Docker Compose for this project.
compose() { docker compose -p "$project" "$@"; }
# Run the analyzer container.
analyze() {
    if [ -n "${BENCH_CONTROLLER_RESPONSE:-}" ] && [ "$1" = execution.record ]; then
        . docker/lib/controller-client.sh
        controller_request "{\"action\":\"$2\",\"index\":$4,\"partial\":\"$5\"}"
        return $?
    fi
    docker run --rm --network none -e BENCH_CONFIG_DIR -v "$PWD:/bench" -v "$PWD:$PWD" -w /bench wswt-bench-analyzer:dev python -B -m "$@"
}
. docker/lib/measurement-cleanup.sh
trap cleanup EXIT
trap 'exit 130' TERM INT
mkfifo "$work/lock-input"
docker run --rm -i --network none -e BENCH_CONFIG_DIR -v "$PWD:/bench" -w /bench wswt-bench-analyzer:dev python -B -m execution.series hold < "$work/lock-input" > "$work/lock-status" &
lock_pid=$!
exec 9> "$work/lock-input"
for attempt in 1 2 3 4 5 6 7 8 9 10; do
    if [ -s "$work/lock-status" ]; then break; fi
    sleep 1
done
test "$(cat "$work/lock-status")" = locked || { echo "Measurement lock held" >&2; exit 2; }
BENCH_TLS_DIR=$(cd "${SERIES_TLS_DIR:-$work}" && pwd -P)
export BENCH_TLS_DIR
mkdir "$run_dir"
selection=$(analyze execution.record prepare "$series_dir" "$index" "$run_dir")
set -- $selection
profile=$1; forward=$2; reverse=$3; run_id=$4
prepared=1
test ! -e "$series_dir/raw/$run_id"
run_timeout=$5
BENCH_FRAME_BYTES=${10}
export BENCH_FRAME_BYTES
min_pause_ms=$6
empty_queue_ms=$7
stabilization_seconds=$(($8 / 1000))
if [ "$9" != 1 ]; then test -n "${SERIES_TLS_DIR:-}"; fi
if [ -n "${BENCH_CONFIG_DIR:-}" ]; then
    export BENCH_PROFILES_FILE="$PWD/$BENCH_CONFIG_DIR/profiles.json"
fi
if [ -z "${SERIES_TLS_DIR:-}" ]; then
    docker run --rm --network none -v "$work:/out" --entrypoint testcert wswt-bench-server:dev /out
fi
date -u +%Y-%m-%dT%H:%M:%SZ > "$run_dir/started"
git rev-parse HEAD > "$run_dir/commit"
git status --porcelain -- Makefile compose.yaml src docker configs/schemas configs/contracts/protocol.json configs/policies configs/benchmark.yaml > "$run_dir/dirty"
cp "$BENCH_TLS_DIR/server/good/cert.pem" "$run_dir/leaf.pem"
uname -a >"$run_dir/host.txt"
docker info --format '{"kernel":"{{.KernelVersion}}","platform":"{{.Architecture}}","engine":"{{.ServerVersion}}","cpus":{{.NCPU}},"mem":{{.MemTotal}}}' > "$run_dir/vm.json"
stage=network
if [ -n "${BENCH_CONTROLLER_RESPONSE:-}" ]; then
    sh docker/lib/check-release.sh "${BENCH_CONTROLLER_COMMIT:-}"
fi
compose up -d --no-build router server browser
. docker/lib/links.sh
setup_links
compose exec -T router sh /usr/local/bin/network profile "$profile" "$forward" "$reverse" >"$run_dir/profile.txt"
# Run context for this command.
context() {
uname -a > "$run_dir/host.txt"
docker info --format '{"kernel":"{{.KernelVersion}}","platform":"{{.Architecture}}","engine":"{{.ServerVersion}}","cpus":{{.NCPU}},"mem":{{.MemTotal}}}' > "$run_dir/vm.json"
docker inspect --format '{{json .HostConfig.NanoCpus}} {{.HostConfig.Memory}} {{.HostConfig.ShmSize}}' $(compose ps -q) > "$run_dir/limits.txt"
docker inspect --format '{{json .Name}}' $(compose ps -q) > "$run_dir/service-names.txt"
docker inspect --format '{"id":"{{.Image}}","role":{{json .Name}},"cpu":{{.HostConfig.NanoCpus}},"memory":{{.HostConfig.Memory}},"shm":{{.HostConfig.ShmSize}}}' $(compose ps -q) | awk 'BEGIN {print "["} NR>1 {print ","} {print} END{print "]"}' > "$run_dir/limits.json"
cp "$run_dir/limits.json" "$run_dir/images.json"
compose exec -T server cat /server-build.txt > "$run_dir/server-build.txt"
stage=context
analyze execution.record context "$series_dir" "$index" "$run_dir"
}
context
# Run capture for this command.
capture() {
    compose exec -T router cat /proc/sys/net/ipv4/ip_forward > "$run_dir/forward-$1"
    compose exec -T router tc -s -j qdisc show > "$run_dir/qdisc-$1.json"
    compose exec -T router sh -c 'for iface in to_browser to_server; do ethtool -k "$iface"; ip -d link show "$iface"; done' > "$run_dir/router-links-$1.txt"
    for role in browser server; do
        case "$role" in browser) peer=20 ;; server) peer=10 ;; esac
        docker run --rm --entrypoint sh --network "container:$(compose ps -q "$role")" wswt-bench-router:dev -c "ip route get 172.28.$peer.10" > "$run_dir/$role-route-$1.txt"
        docker run --rm --entrypoint sh --network "container:$(compose ps -q "$role")" wswt-bench-router:dev -c 'ethtool -k bench0; ip -d link show bench0' > "$run_dir/$role-settings-$1.txt"
    done
}
capture before
if [ -f "$run_dir/collect-backlog" ]; then
    compose cp docker/runtime/sample-backlog.sh router:/tmp/sample-backlog.sh
    compose exec -d router sh -c 'exec sh /tmp/sample-backlog.sh >/tmp/backlog.jsonl'
    sleep 1
fi
for role in browser server router; do
    compose cp docker/runtime/sample.sh "$role:/tmp/sample.sh"
    compose cp docker/runtime/check-sample.sh "$role:/tmp/check-sample.sh"
    compose exec -d -e ROLE="$role" -e RUN_ID="$run_id" "$role" sh -c 'echo $$ >/tmp/sampler.pid; exec sh /tmp/sample.sh >/tmp/resources.jsonl 2>/tmp/resources-error.txt'
done
compose cp "$run_dir/run.json" browser:/tmp/run.json
# Run quiet cpu for this command.
quiet_cpu() {
    quiet_prefix=$1
    docker run --rm --network none wswt-bench-analyzer:dev awk '{printf "%.0f\n", $1*1000000}' /proc/uptime > "$run_dir/$quiet_prefix-marker" || return 1
    sleep 6 || return 1
    for role in browser server router; do
        compose exec -T "$role" cat /tmp/resources.jsonl > "$run_dir/$quiet_prefix-$role.jsonl" || return 1
    done
    quiet_exit=0
    analyze measurement.stabilization_cpu "$run_dir" "$quiet_prefix" 2> "$run_dir/$quiet_prefix-selector.stderr.log" || quiet_exit=$?
    printf "%s\n" "$quiet_exit" > "$run_dir/$quiet_prefix-selector.exit"
    return "$quiet_exit"
}
quiet_cpu baseline
compose exec -T router awk '{printf "%.0f\n", $1*1000000}' /proc/uptime > "$run_dir/resource-start"
monitoring=$(cat "$run_dir/monitoring-mode")
if [ "$monitoring" = off ]; then
    cp "$run_dir/resource-start" "$run_dir/unobserved-start"
    for role in browser server router; do
        compose exec -T "$role" sh -c 'kill $(cat /tmp/sampler.pid); cat /sys/fs/cgroup/memory.events' > "$run_dir/$role-oom-before.txt"
    done
fi
stage=browser
timer=no
if [ -f "$run_dir/collect-timer" ]; then timer=yes; fi
checkpoint=no
if [ -f "$run_dir/exploratory-execution" ]; then checkpoint=yes; fi
compose exec -T -e BENCH_TIMER="$timer" -e BENCH_TIMEOUT="$run_timeout" -e BENCH_CHECKPOINT="$checkpoint" browser sh /usr/local/bin/bench-browser measure
if [ "$timer" = yes ]; then compose cp browser:/tmp/clock-samples.json "$run_dir/clock-samples.json"; fi
compose cp browser:/tmp/page.json "$run_dir/page.json"
compose cp browser:/tmp/security.json "$run_dir/security.json"
if [ "$monitoring" = off ]; then
    compose exec -T router awk '{printf "%.0f\n", $1*1000000}' /proc/uptime > "$run_dir/unobserved-end"
    printf '{"monitoring":"off","unobserved_start_usec":%s,"unobserved_end_usec":%s,"resource_metrics_available":false}\n' "$(cat "$run_dir/unobserved-start")" "$(cat "$run_dir/unobserved-end")" > "$run_dir/monitoring-window.json"
    for role in browser server router; do
        compose exec -T "$role" cat /sys/fs/cgroup/memory.events > "$run_dir/$role-oom-after.txt"
        cmp "$run_dir/$role-oom-before.txt" "$run_dir/$role-oom-after.txt"
        compose exec -d -e ROLE="$role" -e RUN_ID="$run_id" "$role" sh -c 'echo $$ >/tmp/sampler.pid; exec sh /tmp/sample.sh >/tmp/resources.jsonl 2>/tmp/resources-error.txt'
    done
    sleep 2
    compose exec -T router awk '{printf "%.0f\n", $1*1000000}' /proc/uptime > "$run_dir/resource-start"
fi
capture after
compose exec -T server cat /certs/good/cert.pem > "$run_dir/leaf.pem"
context
compose logs --no-color server > "$run_dir/server-log.txt"
sleep "$(printf '%d.%03d' "$((min_pause_ms / 1000))" "$((min_pause_ms % 1000))")"
compose exec -T server sh -c 'kill -USR1 $(cat /proc/1/task/1/children); timeout 2 sh -c "until test -f /tmp/counters.json; do sleep .05; done"; cat /tmp/counters.json' > "$run_dir/counters.json"
stage=stabilization
deadline=$(($(date +%s) + stabilization_seconds))
stable=0
attempt=0
while [ "$(date +%s)" -lt "$deadline" ]; do
    attempt=$((attempt + 1))
    stable=1
    queues_empty=1
    cpu_recovered=true
    compose exec -T router sh -c 'queue_invalid=0
    elapsed_ms=0
    while :; do
      snapshot=$(tc -s -j qdisc show)
      printf "%s\n" "$snapshot"
      printf "%s\n" "$snapshot" | jq -e "[.[] | select(.kind==\"netem\")] | length==2 and all(.[]; .backlog==0 and .qlen==0)" >/dev/null || { queue_invalid=1; [ "$1" = yes ] || exit 1; }
      [ "$elapsed_ms" -lt "$2" ] || break
      sleep .1
      elapsed_ms=$((elapsed_ms + 100))
    done
    exit "$queue_invalid"' sh "$checkpoint" "$empty_queue_ms" > "$run_dir/stabilization-$attempt-queues.jsonl" || { stable=0; queues_empty=0; }
    if [ -f "$run_dir/observe-cpu-recovery" ]; then
        quiet_cpu "stabilization-$attempt"
    else
        quiet_cpu "stabilization-$attempt" || stable=0
    fi
    analyze measurement.stabilization_cpu "$run_dir" baseline "stabilization-$attempt" > "$run_dir/stabilization-$attempt-comparison.json" || { stable=0; cpu_recovered=false; }
    [ "$(date +%s)" -le "$deadline" ] || stable=0
    test "$stable" != 1 || break
    if [ "$checkpoint" = yes ]; then break; fi
    if [ -f "$run_dir/observe-cpu-recovery" ] && [ "$queues_empty" = 1 ]; then break; fi
done
test "$(date +%s)" -le "$deadline"
if [ "$checkpoint" = yes ]; then
    :
elif [ -f "$run_dir/observe-cpu-recovery" ]; then
    test "$queues_empty" = 1
else
    test "$stable" = 1
fi
compose exec -T router tc -s -j qdisc show > "$run_dir/qdisc-stable.json"
stable_json=false
if [ "$stable" = 1 ]; then stable_json=true; fi
printf '{"stable":%s,"cpu_recovered":%s,"attempts":%s,"empty_queue_window_ms":%s,"cpu_baseline_comparison":"matched_quiet_bracketed_per_role_ceil_percent","wait_limit_s":%s}\n' "$stable_json" "$cpu_recovered" "$attempt" "$empty_queue_ms" "$stabilization_seconds" > "$run_dir/stabilization.json"
compose exec -T router awk '{printf "%.0f\n", $1*1000000}' /proc/uptime > "$run_dir/resource-end"
resource_end=$(cat "$run_dir/resource-end")
for role in browser server router; do
    compose exec -T "$role" sh /tmp/check-sample.sh "$resource_end" >/dev/null
    compose exec -T "$role" cat /tmp/resources.jsonl >> "$run_dir/resources.jsonl"
done
printf '{"start_usec":%s,"end_usec":%s}\n' "$(cat "$run_dir/resource-start")" "$resource_end" > "$run_dir/resource-window.json"
if [ -f "$run_dir/collect-backlog" ]; then
    sleep 1
    compose exec -T router cat /tmp/backlog.jsonl > "$run_dir/backlog.jsonl"
fi
compose down --timeout 2
stage=publication
analyze execution.record complete "$series_dir" "$index" "$run_dir"
