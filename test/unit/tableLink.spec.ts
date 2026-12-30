import { describe, expect, it } from "vitest";
import { tableLink } from "../../app/utils/tableLink";

const TEL = "tel:+49123456789";

describe("the shop's own link to reserve a table (#714)", () => {
  it.each([
    "Tisch reservieren",
    "Reservieren",
    "Book a table",
    "Tafel reserveren",
    "Tischreservierung",
    "Online-Reservierung",
    "Jetzt: Tisch!",
  ])("leads to the form while guests can ask online: %s", (label) => {
    const link = { label, to: TEL, target: "_blank" };
    expect(tableLink(link, true)).toEqual({
      label,
      to: { name: "reservieren" },
      target: undefined,
    });
    expect(tableLink(link, false)).toEqual(link);
  });

  it("leaves every other link alone", () => {
    for (const link of [
      { label: "Jetzt anrufen", to: TEL },
      { label: "Tischdekoration", to: "/deko" },
      { label: "Tischdekoration", to: TEL },
      { label: "Stammtisch anmelden", to: TEL },
      { label: "Cafétisch", to: TEL },
      { label: "Cafe\u0301tisch", to: TEL },
      { label: "Comfortable rooms", to: TEL },
      { label: "Tischgröße", to: TEL },
      { label: "Tischüberwurf", to: TEL },
      { label: "Tisch reservieren", to: TEL, reservation: false },
    ]) {
      expect(tableLink(link, true)).toEqual(link);
    }
  });

  it("takes the shop's mark for it, whatever its label says", () => {
    expect(
      tableLink({ label: "Jetzt anrufen", to: TEL, reservation: true }, true)
        .to,
    ).toEqual({ name: "reservieren" });
  });
});
