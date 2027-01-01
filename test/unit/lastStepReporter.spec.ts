import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  FullConfig,
  Suite,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";
import { readFileSync } from "node:fs";
import LastStepReporter, { stepsOf } from "../bdd/mutants/lastStepReporter";

const scenarios = stepsOf(
  readFileSync("test/bdd/mutants/mutants.feature", "utf8"),
);
const [first, second] = [...scenarios.keys()] as [string, string];

/** A mutant's result: its steps ran up to the one that failed (none: 0). */
const ended = (title: string, failedAt: number, ran = failedAt) =>
  [
    { title } as TestCase,
    {
      status: failedAt ? "failed" : "passed",
      steps: Array.from({ length: ran }, (_, index) => ({
        category: "test.step",
        title: `step ${index + 1}`,
        error: index + 1 === failedAt ? { message: "no" } : undefined,
      })),
    } as unknown as TestResult,
  ] as const;
const steps = (title: string) => scenarios.get(title)!.length;

/** The status a part ends with that was given these mutants. */
async function statusOf(
  given: string[],
  results: readonly (readonly [TestCase, TestResult])[],
) {
  const reporter = new LastStepReporter();
  reporter.onBegin(
    {} as FullConfig,
    { allTests: () => given.map((title) => ({ title })) } as unknown as Suite,
  );
  for (const result of results) reporter.onTestEnd(...result);
  return (await reporter.onEnd())?.status;
}

describe("reporter of the mutants run", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("leaves a part green whose mutants all failed at their last step", async () => {
    expect(
      await statusOf(
        [first, second],
        [ended(first, steps(first)), ended(second, steps(second))],
      ),
    ).toBeUndefined();
  });

  it("fails a part with a mutant that survives", async () => {
    expect(await statusOf([first], [ended(first, 0, steps(first))])).toBe(
      "failed",
    );
  });

  it("fails a part with a mutant that failed before its last step", async () => {
    expect(await statusOf([first], [ended(first, steps(first) - 1)])).toBe(
      "failed",
    );
  });

  it("fails a part without a mutant (#739)", async () => {
    expect(await statusOf([], [])).toBe("failed");
  });

  it("fails a part that ended before all its mutants ran (#739)", async () => {
    expect(await statusOf([first, second], [ended(first, steps(first))])).toBe(
      "failed",
    );
  });

  it("fails a part with a test it does not know (#739)", async () => {
    expect(await statusOf(["Another"], [ended("Another", 1)])).toBe("failed");
  });
});
