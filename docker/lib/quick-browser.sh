. docker/lib/quick.sh
. docker/lib/links.sh

# Start an isolated TLS environment and validate its netem profile.
start_browser() {
  profile=$1
  docker run --rm --network none -v "$BENCH_TLS_DIR:/out" --entrypoint testcert wswt-bench-server:dev /out
  compose up -d --no-build router server browser
  setup_links
  compose exec -T router sh /usr/local/bin/network profile "$profile" 20261108 20261109 >"$run_dir/profile.txt"
  browser_initialized=no
}

# Measure one fresh Chromium process using the standard runner and checkpoint path.
measure_browser() {
  mode=$1
  run_id=$mode
  echo "Measuring $run_id ($profile)"
  python3 - "$mode" "$run_id" "$profile" >"$run_dir/$run_id.run.json" <<'PY'
import json
import secrets
import sys
from pathlib import Path

mode, run_id, profile = sys.argv[1:]
plan = json.loads(Path("configs/plan.json").read_text())
limits = json.loads(Path("configs/thresholds.json").read_text())
policy = json.loads(Path("configs/policies/exploratory.json").read_text())
print(json.dumps(dict(
    checkpoint_interval_ms=policy["limits"]["checkpoint_interval_ms"],
    frame_bytes=plan["frame_bytes"], mode=mode, run_id=run_id, profile=profile, nonce=str(secrets.randbits(64)),
    warmup_slots=20, measurement_slots=200, interval_ms=plan["interval_ms"],
    queue_limit_bytes=plan["queue_limit_bytes"], deadline_ms=limits["deadline_ms"],
    horizon_ms=limits["horizon_ms"],
)))
PY
  compose cp "$run_dir/$run_id.run.json" browser:/tmp/run.json
  if [ "$browser_initialized" = no ]; then
    compose exec -T -e BENCH_CHECKPOINT=yes browser sh /usr/local/bin/bench-browser measure
    browser_initialized=yes
  else
    compose exec -T browser rm -f /tmp/page.json /tmp/page.partial.json /tmp/security.json
    compose exec -T -e BENCH_CHECKPOINT=yes browser runuser -u pwuser -- timeout -k 1 45 node /runner/dist/measure.js
  fi
  compose cp browser:/tmp/page.json "$run_dir/$run_id.json"
  compose cp browser:/tmp/page.partial.json "$run_dir/$run_id.partial.json"
  compose cp browser:/tmp/security.json "$run_dir/$run_id.security.json"
}

# Validate the quick runs outside the measurement network.
report_browser() {
  compose logs --no-color server >"$run_dir/server.log"
  docker run --rm --network none -v "$PWD:/bench" -w /bench wswt-bench-analyzer:dev python -B -m measurement.quick "$run_dir"
}
