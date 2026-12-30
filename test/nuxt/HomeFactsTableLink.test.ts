import { describe, expect, it, vi } from "vitest";
import { mockNuxtImport, mountSuspended } from "@nuxt/test-utils/runtime";
import { ref } from "vue";
import Facts from "~/components/Home/Facts.vue";

const { shop } = vi.hoisted(() => ({
  shop: { reservations: null as object | null },
}));
mockNuxtImport("useShopConfig", () => () => ({
  config: ref({ reservations: shop.reservations }),
  timeZone: ref("Europe/Berlin"),
}));

const TEL = "tel:+49123456789";
const fact = (label: string, kind?: "reservation") => ({
  title: "Reservierung",
  description: "Rufen Sie an.",
  link: { label, to: TEL },
  kind,
});
async function targets(
  online: boolean,
  ...features: ReturnType<typeof fact>[]
) {
  shop.reservations = online ? { largestGroup: 6, daysAhead: 14 } : null;
  const facts = await mountSuspended(Facts, { props: { features } });
  await vi.dynamicImportSettled();
  return facts.findAll("a").map((link) => link.attributes("href"));
}

describe("the link of a fact on the start page (#714)", () => {
  it("leads to the form while guests can ask online", async () => {
    const reserve = fact("Tisch reservieren");
    expect(await targets(true, reserve)).toEqual(["/reservieren"]);
    expect(await targets(false, reserve)).toEqual([TEL]);
  });

  it("goes on dialling when it says to call", async () => {
    expect(await targets(true, fact("0123 456789 anrufen"))).toEqual([TEL]);
  });

  it("stands there once, beside the invitation", async () => {
    const reserve = fact("Tisch reservieren", "reservation");
    expect(await targets(true, reserve)).toEqual(["/reservieren"]);
  });
});
