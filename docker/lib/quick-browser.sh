. docker/lib/quick.sh
. docker/lib/links.sh

# Prepare or validate diagnostic runs using the same compiled configuration.
quick_browser_analysis() {
  docker run --rm --network none -e BENCH_CONFIG_DIR -v "$PWD:/bench" -w /bench wswt-bench-analyzer:dev python -B -m measurement.quick "$run_dir" "$@"
}

# Start an isolated TLS environment and validate its netem profile.
start_browser() {
  profile=$1
  docker run --rm --network none -v "$BENCH_TLS_DIR:/out" --entrypoint testcert wswt-bench-server:dev /out
  compose up -d --no-build router server browser
  setup_links
  compose exec -T router sh /usr/local/bin/network profile "$profile" "$BENCH_SEED" "$((BENCH_SEED + 1))" >"$run_dir/profile.txt"
  browser_initialized=no
}

# Measure one fresh Chromium process using the standard runner and checkpoint path.
measure_browser() {
  mode=$1
  run_id=$mode
  echo "Measuring $run_id ($profile)"
  compose cp "$run_dir/$run_id.run.json" browser:/tmp/run.json
  if [ "$browser_initialized" = no ]; then
    compose exec -T -e BENCH_CHECKPOINT=yes -e BENCH_TIMEOUT="$browser_timeout" browser sh /usr/local/bin/bench-browser measure
    browser_initialized=yes
  else
    compose exec -T browser rm -f /tmp/page.json /tmp/page.partial.json /tmp/security.json
    compose exec -T -e BENCH_CHECKPOINT=yes browser runuser -u pwuser -- timeout -k 1 "$browser_timeout" node /runner/dist/measure.js
  fi
  compose cp browser:/tmp/page.json "$run_dir/$run_id.json"
  compose cp browser:/tmp/page.partial.json "$run_dir/$run_id.partial.json"
  compose cp browser:/tmp/security.json "$run_dir/$run_id.security.json"
}

# Validate the quick runs outside the measurement network.
report_browser() {
  compose logs --no-color server >"$run_dir/server.log"
  quick_browser_analysis
}
