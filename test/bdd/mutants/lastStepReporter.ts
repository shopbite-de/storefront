/**
 * Reporter of the mutants run (`pnpm test:bdd:mutants`): `@fail` makes a
 * mutant pass however it fails, so this checks that each one ran every
 * step before its last one and failed exactly there. A mutant that fails
 * earlier (a broken prefix, a timeout in a Given) or not at all makes the
 * run fail. So does a run that ended before every mutant it was given had
 * its turn, and one that was given none: CI splits the mutants into parts
 * (`--shard`), and this sees only those of its own part.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult,
  TestStep,
} from "@playwright/test/reporter";

const FEATURE = fileURLToPath(new URL("./mutants.feature", import.meta.url));
const STEP = /^\s*(Given|When|Then|And|But)\s/;

/** Scenario name → its steps (no Background in the mutants). */
export function stepsOf(feature: string): Map<string, string[]> {
  const scenarios = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of feature.split("\n")) {
    const scenario = /^\s*Scenario:\s*(.+?)\s*$/.exec(line);
    if (scenario) scenarios.set(scenario[1]!, (current = []));
    else if (current && STEP.test(line)) current.push(line.trim());
  }
  return scenarios;
}

export default class LastStepReporter implements Reporter {
  private readonly scenarios = stepsOf(readFileSync(FEATURE, "utf8"));
  private readonly wrong: string[] = [];
  private given = 0;
  private checked = 0;

  /** `suite` holds the mutants of this part only. */
  onBegin(_config: FullConfig, suite: Suite) {
    this.given = suite.allTests().length;
  }

  onTestEnd(test: TestCase, result: TestResult) {
    this.checked++;
    const expected = this.scenarios.get(test.title);
    if (!expected) {
      this.wrong.push(`${test.title}: not in mutants.feature`);
      return;
    }
    const ran = result.steps.filter(
      (step: TestStep) => step.category === "test.step",
    );
    const failed = ran.findIndex((step) => step.error);
    const last = expected.length - 1;
    if (
      result.status !== "failed" ||
      failed !== last ||
      ran.length !== expected.length
    ) {
      this.wrong.push(
        `${test.title}: ${result.status}, ran ${ran.length} of ${expected.length} steps, ` +
          (failed < 0
            ? "none failed"
            : `failed at step ${failed + 1} "${ran[failed]!.title}"`) +
          `; must fail at step ${last + 1} "${expected[last]}"`,
      );
    }
  }

  async onEnd(): Promise<{ status?: FullResult["status"] } | undefined> {
    // only names them
    if (process.argv.includes("--list")) return undefined;
    if (!this.given || this.checked !== this.given) {
      this.wrong.push(
        `${this.checked} of ${this.given} mutants ran; all must, and at least one`,
      );
    }
    if (this.wrong.length) {
      console.error(
        `\nNot every mutant failed at its last step:\n- ${this.wrong.join("\n- ")}\n`,
      );
      return { status: "failed" as const };
    }
    console.log(`\n${this.checked} mutants, each failed at its last step.`);
    return undefined;
  }
}
