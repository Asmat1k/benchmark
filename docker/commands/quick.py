import argparse
import os
from pathlib import Path
import select
import signal
import subprocess
import sys
import tempfile
import time

BUDGET = {"integration": 300, "calibration": 300, "aa": 600}
CLEANUP_SECONDS = 30


# Stop the shell and its Docker clients together on timeout or interruption.
def run_check(kind, env, seconds):
    with subprocess.Popen(
        ["sh", f"docker/commands/quick-{kind}.sh"], env=env, start_new_session=True
    ) as process:
        try:
            return process.wait(timeout=seconds)
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGKILL)


# Run diagnostics under the same Docker-side lock as production measurements.
def execute(kind, directory, tls):
    project = "wswt-" + directory.name.replace(".", "-").lower()
    env = dict(
        os.environ, QUICK_DIR=str(directory), QUICK_PROJECT=project, BENCH_TLS_DIR=tls
    )
    deadline = time.monotonic() + BUDGET[kind]
    lock = subprocess.Popen(
        [
            "docker",
            "run",
            "--rm",
            "-i",
            "--network",
            "none",
            "--pull=never",
            "-v",
            f"{Path.cwd()}:/bench",
            "-w",
            "/bench",
            "wswt-bench-analyzer:dev",
            "python",
            "-B",
            "-m",
            "execution.series",
            "hold",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        start_new_session=True,
    )
    try:
        if (
            not select.select([lock.stdout], [], [], 15)[0]
            or lock.stdout.readline() != b"locked\n"
        ):
            sys.exit(
                "Measurement lock unavailable. Check active runs and local images."
            )
        try:
            return run_check(kind, env, deadline - time.monotonic() - CLEANUP_SECONDS)
        finally:
            try:
                if kind == "calibration":
                    subprocess.run(
                        [
                            "docker",
                            "rm",
                            "-f",
                            project + "-probe-server",
                            project + "-probe-browser",
                        ],
                        timeout=5,
                        stderr=subprocess.DEVNULL,
                    )
            finally:
                subprocess.run(
                    ["docker", "compose", "-p", project, "down", "--timeout", "2"],
                    env=env,
                    timeout=18,
                    check=True,
                )
    finally:
        lock.stdin.close()
        lock.stdout.close()
        try:
            lock.wait(timeout=4)
        except subprocess.TimeoutExpired:
            lock.kill()
            lock.wait()
            raise


# Convert termination to a normal unwind so cleanup still runs.
def interrupt(signum, frame):
    raise KeyboardInterrupt


# Store diagnostics separately from the immutable experiment series.
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("kind", choices=BUDGET)
    kind = parser.parse_args().kind
    signal.signal(signal.SIGTERM, interrupt)
    root = Path("results/verify/measurement")
    root.mkdir(parents=True, exist_ok=True)
    directory = Path(
        os.path.relpath(tempfile.mkdtemp(prefix=f"quick-{kind}.", dir=root))
    )
    print(directory, flush=True)
    code = 1
    try:
        with tempfile.TemporaryDirectory(prefix="wswt-quick-") as tls:
            code = execute(kind, directory, tls)
    except subprocess.TimeoutExpired as error:
        print(f"Quick check or cleanup timed out: {error}", file=sys.stderr)
        code = 124
    except KeyboardInterrupt:
        code = 130
    finally:
        (directory / "exit").write_text(f"{code}\n")
    return code


if __name__ == "__main__":
    sys.exit(main())
