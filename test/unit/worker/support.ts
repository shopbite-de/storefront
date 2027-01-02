import {
  NOTHING,
  type Known,
  type Memory,
} from "../../../worker/tableMessages/memory";

/** The worker's memory without a browser. */
export function plainMemory(known: Known = NOTHING) {
  let now = known;
  const memory: Memory = {
    read: async () => now,
    change: async (how) => (now = how(now)),
  };
  return { memory, known: () => now };
}
export const table = (
  id: string,
  change: Partial<Known["tables"][number]> = {},
): Known["tables"][number] => ({
  id,
  kind: "kept",
  reference: `ref-${id}`,
  until: Date.parse("2027-01-08T20:00:00Z"),
  newest: 0,
  ...change,
});
