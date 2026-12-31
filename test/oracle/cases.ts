/** The cases of `orderingWindow.json`, without the answers. */
import { nightCase, randomCase, randomFrom } from "./orderingWindow.ts";

const count = Number(process.argv[2] ?? 150);
const random = randomFrom(Number(process.argv[3] ?? 694));
const SLOT = 300_000;
const cases = Array.from({ length: count }, () => {
  const { shop, now } = randomCase(random);
  const wishes = Array.from({ length: 16 }, () => {
    // mostly soon, some long over or far away
    const reach = random() < 0.4 ? 1.5 : shop.preorderDays + 2;
    const at = now + (random() * reach - 0.05) * 86_400_000;
    return Math.floor(at / SLOT) * SLOT;
  });
  return { shop, now, wishes };
});
const nights = Array.from({ length: count }, () => {
  const { shop, now, midnight } = nightCase(random);
  // from the last hour before midnight to five hours after it
  const wishes = Array.from(
    { length: 16 },
    () => midnight + (Math.floor(random() * 72) - 12) * SLOT,
  );
  return { shop, now, wishes };
});
process.stdout.write(JSON.stringify([...cases, ...nights]));
