import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const script = fileURLToPath(
  new URL("../../scripts/release-guard.sh", import.meta.url),
);

const workflow = readFileSync(
  new URL("../../.github/workflows/build.yaml", import.meta.url),
  "utf8",
);

/** Git without the developer's configuration (hooks, signing). */
const env = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

let repo: string;
let onMain: string;
let offMain: string;

const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, env, encoding: "utf8" }).trim();

/** Runs the guard as the workflow does: the release's commit checked out. */
function release(tag: string, commit: string, checkedOut = commit) {
  // a tag git itself refuses still reaches the guard as text
  const tagged = spawnSync("git", ["tag", "-f", tag, commit], {
    cwd: repo,
    env,
  });
  git("checkout", "-q", "--detach", checkedOut);
  const outputFile = join(repo, ".git", "github-output");
  writeFileSync(outputFile, "");
  const guard = spawnSync(script, {
    cwd: repo,
    env: { ...env, RELEASE_TAG: tag, GITHUB_OUTPUT: outputFile },
    encoding: "utf8",
  });
  if (tagged.status === 0) git("tag", "-d", tag);
  return {
    status: guard.status,
    stdout: guard.stdout,
    stderr: guard.stderr,
    output: readFileSync(outputFile, "utf8"),
  };
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "release-guard-"));
  const commit = (message: string) => {
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  onMain = commit("released");
  const tip = commit("later work on main");
  git("update-ref", "refs/remotes/origin/main", tip);
  git("checkout", "-q", "-b", "feature", onMain);
  offMain = commit("never merged");
});

afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe("release guard", () => {
  it.each(["v3.1.2", "v0.0.1", "v4.0.0-rc.1", "v4.0.0-beta-2.x7"])(
    "lets %s on main pass",
    (tag) => {
      const { status, stdout } = release(tag, onMain);
      expect(stdout).toContain(`Release ${tag}: commit ${onMain} is on main`);
      expect(status).toBe(0);
    },
  );

  it.each([
    "",
    "3.1.2",
    "v3.1",
    "v3.1.2.4",
    "v03.1.2",
    "v3.1.2-",
    "v3.1.2-rc..1",
    "v3.1.2-01",
    "v3.1.2+build",
    "latest",
    "v3.1.2\nv3.1.3",
  ])("refuses %j: not a release version", (tag) => {
    const { status, stderr } = release(tag, onMain);
    expect(stderr).toContain("is not vMAJOR.MINOR.PATCH[-prerelease]");
    expect(status).toBe(1);
  });

  it.each([
    'v1.0.0";touch${IFS}pwned;"',
    "v1.0.0$(touch${IFS}pwned)",
    "v1.0.0-`touch${IFS}pwned`",
    "v1.0.0-rc;touch${IFS}pwned",
  ])("refuses %j and runs nothing of it", (tag) => {
    const { status, stderr } = release(tag, onMain);
    expect(stderr).toContain("is not vMAJOR.MINOR.PATCH[-prerelease]");
    expect(status).toBe(1);
    expect(existsSync(join(repo, "pwned"))).toBe(false);
  });

  it.each([
    ["v3.1.2", "latest"],
    ["v3.2.0-rc.1", "next"],
    ["v4.0.0-0", "next"],
  ])("publishes %s as %s", (tag, distTag) => {
    expect(release(tag, onMain).output).toBe(`dist-tag=${distTag}\n`);
  });

  it("refuses a commit that is not on main", () => {
    const { status, stderr, output } = release("v3.1.2", offMain);
    expect(output).toBe("");
    expect(stderr).toContain(`commit ${offMain} of v3.1.2 is not on main`);
    expect(status).toBe(1);
  });

  it("refuses a checkout that is not the tag's commit", () => {
    const { status, stderr } = release("v3.1.2", onMain, offMain);
    expect(stderr).toContain("is not the commit of v3.1.2");
    expect(status).toBe(1);
  });
});

describe("release workflow", () => {
  it("moves the Docker tag latest only when the guard says so", () => {
    expect(workflow).toContain("dist-tag: ${{ steps.guard.outputs.dist-tag }}");
    const latest = workflow
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /latest/.test(line) && !/^#|runs-on/.test(line));
    expect(latest).toEqual([
      "flavor: latest=false",
      "type=raw,value=latest,enable=${{ needs.release-guard.outputs.dist-tag == 'latest' }}",
    ]);
  });

  it("publishes to npm under the guard's dist-tag", () => {
    expect(workflow.match(/pnpm publish.*/g)).toEqual([
      'pnpm publish --no-git-checks --access public --provenance --tag "${DIST_TAG:?}"',
    ]);
    expect(workflow).toContain(
      "DIST_TAG: ${{ needs.release-guard.outputs.dist-tag }}",
    );
  });
});
