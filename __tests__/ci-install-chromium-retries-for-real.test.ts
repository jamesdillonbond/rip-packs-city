// scripts/ci/install-chromium.sh — the E2E DOM Smoke / a11y install step must RETRY for real.
//
// 2026-10-23: the first bounded-retry (an inline `for attempt in 1 2 3; do timeout 240 npx
// playwright install …` loop) was one attempt wearing three labels — `timeout` killed `npx`,
// the orphaned `sudo apt-get` kept the dpkg lock, and attempts 2 and 3 failed in 2 s each on
// it. This pins the loop's contract against a fake install command:
//   · a command that fails once and then succeeds → exit 0, "ok on attempt 2";
//   · a command that stalls past the bound on every attempt → exit 1, one ::warning:: per
//     attempt naming the stall, a ::error:: at the end, and the whole thing finishes in about
//     attempts × (bound + kill grace) — never hanging on the stalled command.
// The orphan-process cleanup itself (pkill apt-get / dpkg, lock wait) is exercised by the
// script's self-test in the 10-23 ledger entry, not here: a unit test must not pkill on a
// developer's box.
//
// 2026-12-25: THE MIRROR SWITCH. From the second attempt on the script leaves the runner's Azure
// mirror, because a mirror that stalled once stalls again. The runner image moved the mirror's
// name out of the sources files and into a list, /etc/apt/apt-mirrors.txt; the switch found
// nothing to edit, printed nothing, and the 12:15 AM PT run spent all three attempts on the
// same slow mirror. Pinned below against a temp APT_ROOT: the list loses its Azure line (or
// has it re-pointed when it is the only one), an old-style sources file still has its host
// replaced, and a switch that changes nothing SAYS so.
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(process.cwd(), "scripts", "ci", "install-chromium.sh");
const isPosix = process.platform !== "win32";

function run(env: Record<string, string>) {
  return spawnSync("bash", [SCRIPT], {
    env: { ...process.env, ...env, CI_INSTALL_NO_MIRROR_SWITCH: "1" },
    encoding: "utf8",
    timeout: 60_000,
  });
}

describe("scripts/ci/install-chromium.sh retries for real", () => {
  it("exists and is executable", () => {
    expect(existsSync(SCRIPT)).toBe(true);
  });

  it.skipIf(!isPosix)("a command that fails once then succeeds exits 0 on the second attempt", () => {
    const dir = mkdtempSync(join(tmpdir(), "rpc-ic-"));
    const marker = join(dir, "once");
    const flaky = join(dir, "flaky.sh");
    writeFileSync(flaky, `#!/usr/bin/env bash\nif [ -f "${marker}" ]; then exit 0; fi\ntouch "${marker}"\nexit 100\n`);
    chmodSync(flaky, 0o755);
    try {
      const r = run({ PW_INSTALL_CMD: flaky, INSTALL_TIMEOUT_SECS: "10", INSTALL_ATTEMPTS: "3" });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("::warning::playwright install attempt 1 failed (exit 100)");
      expect(r.stdout).toContain("ok on attempt 2");
      expect(r.stdout).not.toContain("attempt 3");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!isPosix)("a command that stalls on every attempt is bounded, warned per attempt, and fails loudly", () => {
    const started = Date.now();
    const r = run({ PW_INSTALL_CMD: "sleep 300", INSTALL_TIMEOUT_SECS: "1", INSTALL_ATTEMPTS: "2" });
    const elapsed = Date.now() - started;
    expect(r.status).toBe(1);
    const warnings = r.stdout.match(/::warning::playwright install attempt \d exceeded 1s/g) ?? [];
    expect(warnings).toHaveLength(2);
    expect(r.stdout).toContain("::error::playwright install failed 2 times");
    // 2 attempts × (1 s bound + ≤15 s kill grace + ≤3 s cleanup) — far under the 300 s the fake would take.
    expect(elapsed).toBeLessThan(45_000);
  });
});

/** One failing attempt, then success, with the mirror switch ON and apt's config in a temp dir. */
function runWithAptRoot(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "rpc-ic-apt-"));
  const apt = join(dir, "apt");
  mkdirSync(join(apt, "sources.list.d"), { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(apt, name), body);
  const marker = join(dir, "once");
  const flaky = join(dir, "flaky.sh");
  writeFileSync(flaky, `#!/usr/bin/env bash\nif [ -f "${marker}" ]; then exit 0; fi\ntouch "${marker}"\nexit 100\n`);
  chmodSync(flaky, 0o755);
  const env: Record<string, string | undefined> = { ...process.env, PW_INSTALL_CMD: flaky, INSTALL_TIMEOUT_SECS: "10", INSTALL_ATTEMPTS: "3", APT_ROOT: apt };
  delete env.CI_INSTALL_NO_MIRROR_SWITCH;
  const r = spawnSync("bash", [SCRIPT], { env: env as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 });
  const after = Object.fromEntries(Object.keys(files).map((name) => [name, readFileSync(join(apt, name), "utf8")]));
  rmSync(dir, { recursive: true, force: true });
  return { r, after };
}
const AZURE = "azure.archive.ubuntu.com";
const SWITCHED = "::warning::apt mirror switched from azure.archive.ubuntu.com to archive.ubuntu.com for the retry";

describe("scripts/ci/install-chromium.sh leaves the Azure mirror on the retry", () => {
  // The runner's own file, byte for byte (144 B, the size the job log prints for it).
  const RUNNER_LIST = "http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\nhttps://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n";

  it.skipIf(!isPosix)("a mirror list loses its Azure line and keeps the others", () => {
    expect(RUNNER_LIST.length).toBe(144);
    const { r, after } = runWithAptRoot({ "apt-mirrors.txt": RUNNER_LIST, "sources.list.d/ubuntu.sources": "URIs: mirror+file:/etc/apt/apt-mirrors.txt\n" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(SWITCHED);
    expect(r.stdout).toContain("ok on attempt 2");
    expect(after["apt-mirrors.txt"]).not.toContain(AZURE);
    expect(after["apt-mirrors.txt"]).toBe("https://archive.ubuntu.com/ubuntu/\tpriority:2\nhttps://security.ubuntu.com/ubuntu/\tpriority:3\n");
    expect(after["sources.list.d/ubuntu.sources"]).toBe("URIs: mirror+file:/etc/apt/apt-mirrors.txt\n");
  });

  it.skipIf(!isPosix)("a mirror list holding only Azure is re-pointed, never emptied", () => {
    const { r, after } = runWithAptRoot({ "apt-mirrors.txt": "# the runner's mirror\nhttp://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n" });
    expect(r.stdout).toContain(SWITCHED);
    expect(after["apt-mirrors.txt"]).toBe("# the runner's mirror\nhttp://archive.ubuntu.com/ubuntu/\tpriority:1\n");
  });

  it.skipIf(!isPosix)("an old-style sources file still has its host replaced", () => {
    const { r, after } = runWithAptRoot({ "sources.list": "deb http://azure.archive.ubuntu.com/ubuntu noble main\n" });
    expect(r.stdout).toContain(SWITCHED);
    expect(after["sources.list"]).toBe("deb http://archive.ubuntu.com/ubuntu noble main\n");
  });

  it.skipIf(!isPosix)("a switch that finds nothing to change says so and never claims it switched", () => {
    const { r, after } = runWithAptRoot({ "sources.list.d/ubuntu.sources": "URIs: mirror+file:/etc/apt/apt-mirrors.txt\n" });
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain(SWITCHED);
    expect(r.stdout).toMatch(/::warning::apt mirror NOT switched: no file under \S+ names azure\.archive\.ubuntu\.com/);
    expect(after["sources.list.d/ubuntu.sources"]).toBe("URIs: mirror+file:/etc/apt/apt-mirrors.txt\n");
  });
});
