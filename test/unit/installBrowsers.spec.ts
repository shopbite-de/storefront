import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = fileURLToPath(
  new URL("../../scripts/install-browsers.sh", import.meta.url),
);
const workflows = fileURLToPath(
  new URL("../../.github/workflows/", import.meta.url),
);

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "install-browsers-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/**
 * Runs the script with a `pnpm` that logs its call and then does `attempts[n]`
 * (shell) in its nth call.
 */
function install(...attempts: string[]) {
  const log = join(dir, "calls");
  const cases = attempts.map((body, n) => `${n + 1}) ${body} ;;`).join("\n");
  writeFileSync(
    join(dir, "pnpm"),
    `#!/usr/bin/env bash
echo "$*" >> ${log}
case $(wc -l < ${log} | tr -d ' ') in
${cases}
*) exit 99 ;;
esac
`,
    { mode: 0o755 },
  );
  const started = Date.now();
  const { status, stderr } = spawnSync(script, {
    env: { PATH: `${dir}:${process.env.PATH}`, ATTEMPT_SECONDS: "1" },
    encoding: "utf8",
    timeout: 20_000,
  });
  return {
    status,
    stderr,
    seconds: (Date.now() - started) / 1000,
    calls: readFileSync(log, "utf8").trim().split("\n"),
  };
}

// a child of its own holds the output open, as Playwright's download process
const hang = "sleep 60 & wait";

describe("install-browsers.sh", () => {
  it("installs Chromium once when nothing goes wrong", () => {
    const { status, calls } = install("exit 0");
    expect(calls).toEqual(["exec playwright install chromium"]);
    expect(status).toBe(0);
  });

  it("ends a hanging download and tries again", () => {
    const { status, stderr, calls, seconds } = install(hang, "exit 0");
    expect(stderr).toContain("attempt 1 of 3 ended after 1 s");
    expect(calls).toHaveLength(2);
    expect(status).toBe(0);
    expect(seconds).toBeLessThan(15);
  });

  it("tries again after an error", () => {
    const { status, stderr, calls } = install("exit 7", "exit 0");
    expect(stderr).toContain("attempt 1 of 3 failed (exit code 7)");
    expect(calls).toHaveLength(2);
    expect(status).toBe(0);
  });

  it("gives up after the third attempt", () => {
    const { status, calls } = install(hang, "exit 7", hang);
    expect(calls).toHaveLength(3);
    expect(status).toBe(1);
  });
});

describe("workflows", () => {
  const jobs = readdirSync(workflows).flatMap((file) =>
    readFileSync(join(workflows, file), "utf8")
      .split(/^ {2}(?=[\w-]+:$)/m)
      .slice(1)
      .map((job) => ({ name: `${file}: ${job.split(":")[0]}`, job })),
  );

  it("install browsers only through the script", () => {
    const own = jobs.filter(({ job }) => /playwright install/.test(job));
    expect(own.map(({ name }) => name)).toEqual([]);
  });

  it("install them in every job that runs a browser", () => {
    const run = jobs.filter(({ job }) => /pnpm test:(a11y|bdd|i18n)/.test(job));
    expect(run).toHaveLength(5);
    for (const { name, job } of run)
      expect(job, name).toContain("run: scripts/install-browsers.sh\n");
  });
});
