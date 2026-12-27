set -eu
. docker/lib/quick.sh

docker run --rm --network none -v "$BENCH_TLS_DIR:/out" --entrypoint testcert wswt-bench-server:dev /out
compose up -d --no-build router browser server
. docker/lib/links.sh
setup_links
. docker/lib/calibration-neighbors.sh

# Run a UDP endpoint in the existing client or server network namespace.
probe() {
  endpoint=$1
  shift
  docker run --rm --cap-drop ALL --name "$project-probe-$endpoint" \
    --network "container:$(compose ps -q "$endpoint")" \
    -e BENCH_CONFIG_DIR=/config -v "$PWD/$BENCH_CONFIG_DIR:/config:ro" \
    -v "$PWD/docker/diagnostics:/diagnostics:ro" -w /diagnostics "$@"
}

probe server -d wswt-bench-analyzer:dev python -B calibration_probe.py serve >/dev/null
for attempt in 1 2 3 4 5; do
  [ "$(docker logs "$project-probe-server")" != ready ] || break
  sleep 1
done
test "$(docker logs "$project-probe-server")" = ready

seed=$BENCH_SEED
for profile in baseline $BENCH_PROFILES; do
  echo "UDP echo: $profile"
  compose exec -T router sh /usr/local/bin/network profile "$profile" "$seed" "$((seed + 1))" >"$run_dir/$profile.txt"
  seed=$((seed + 2))
  probe browser wswt-bench-analyzer:dev python -B quick_calibration.py probe "$profile" >"$run_dir/$profile.json"
done
docker run --rm --network none -e BENCH_CONFIG_DIR -v "$PWD:/bench:ro" -w /bench wswt-bench-analyzer:dev \
  python -B docker/diagnostics/quick_calibration.py report "$run_dir" >"$run_dir/calibration.json" || {
  cat "$run_dir/calibration.json"
  exit 1
}
cat "$run_dir/calibration.json"
