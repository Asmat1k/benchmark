import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { checkpointMeasurement, readSnapshot } from "./dist/checkpoint.js";

const config = process.env.BENCH_CONFIG_DIR;
const plan = JSON.parse(readFileSync(join(config, "plan.json")));
const limits = JSON.parse(readFileSync(join(config, "thresholds.json")));
const policy = JSON.parse(readFileSync(join(config, "policy.json")));
const runMs = (plan.warmup_slots + plan.measurement_slots - 1) * plan.interval_ms + limits.horizon_ms;
const checkpointMs = Math.min(policy.limits.checkpoint_interval_ms, Math.floor(runMs / 2));
const timeoutMs = 240_000;
const directory = mkdtempSync(join(tmpdir(), "quick-bench-"));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });

/** Compare the same browser workload with and without periodic snapshots. */
async function run(checkpoints) {
  const page = await browser.newPage();
  const path = join(directory, "snapshot.json");
  const runId = checkpoints ? "with-checkpoints" : "baseline";
  await page.route("https://bench.test/**", (route) => {
    const file = new URL(route.request().url()).pathname;
    if (file === "/") return route.fulfill({ contentType: "text/html", body: "<html></html>" });
    if (["/measurement.js", "/protocol.js"].includes(file))
      return route.fulfill({ path: "src/client/dist" + file });
    return route.abort();
  });
  await page.goto("https://bench.test/");
  const stop = checkpoints && checkpointMeasurement(path, runId, checkpointMs, () => readSnapshot(page));
  try {
    const result = await page.evaluate(async (spec) => {
      const { Measurement } = await import("/measurement.js");
      const measurement = new Measurement(spec);
      globalThis.measurementSnapshot = () => ({
        captured_page_ms: performance.now(),
        slots: measurement.slots,
        events: measurement.events,
      });
      const { slots } = await measurement.execute({
        queued: () => 0,
        desired: () => null,
        send: (bytes) => measurement.receive(bytes),
      });
      const measured = slots.filter((slot) => slot.phase === 1);
      return {
        valid: measured.every((slot) => slot.send_state === "scheduler_miss" || slot.completed_by_horizon),
        echoes: measured.filter((slot) => slot.completed_by_horizon).length,
      };
    }, { ...plan, ...limits, nonce: "1", run_id: runId });
    console.log(runId, { echoes: result.echoes });
    assert.ok(result.valid && result.echoes > 0);
    if (checkpoints) assert.equal(JSON.parse(readFileSync(path)).run_id, runId);
  } finally {
    if (stop) await stop();
    await page.close();
  }
}

const deadline = setTimeout(() => browser.close(), timeoutMs);
try {
  await run(false);
  await run(true);
} finally {
  clearTimeout(deadline);
  await browser.close();
  rmSync(directory, { recursive: true, force: true });
}
