import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { defineComponent, h, nextTick, ref } from "vue";
import type { VueWrapper } from "@vue/test-utils";
import { useAddressValidation } from "~/composables/useAddressValidation";
import type { AddressSuggestion } from "~/composables/useAddressAutocomplete";
import type { AddressSchema } from "~/validation/registrationSchema";

/** The address form's suggestions while the guest types (#243). */
const suggestion = (street: string): AddressSuggestion => ({
  street,
  city: "Musterstadt",
  zipcode: "12345",
  label: `${street}, 12345 Musterstadt`,
});

type Lookup = {
  text: string;
  answer: (suggestions: AddressSuggestion[]) => Promise<void>;
};

let wrapper: VueWrapper | undefined;

/** An address form with a provider the test answers by hand. */
async function form() {
  const model = ref({
    street: "",
    zipcode: "12345",
    city: "Musterstadt",
  } as AddressSchema);
  const lookups: Lookup[] = [];
  let validation!: ReturnType<typeof useAddressValidation>;
  wrapper = await mountSuspended(
    defineComponent({
      setup() {
        validation = useAddressValidation(model, {
          getSuggestions: (text) =>
            new Promise((resolve) =>
              lookups.push({
                text,
                answer: async (suggestions) => {
                  resolve(suggestions);
                  await vi.advanceTimersByTimeAsync(0);
                },
              }),
            ),
        });
        return () => h("div");
      },
    }),
  );
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  return {
    lookups,
    validation,
    type: async (street: string) => {
      model.value.street = street;
      await nextTick();
    },
    pause: () => vi.advanceTimersByTimeAsync(500),
  };
}

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  vi.useRealTimers();
  wrapper?.unmount();
});

describe("useAddressValidation", () => {
  it("asks once the guest pauses, not for every key press", async () => {
    const { lookups, type, pause } = await form();
    for (const street of ["H", "Ha", "Hau", "Haup"]) await type(street);
    expect(lookups).toHaveLength(0);
    await pause();
    expect(lookups.map(({ text }) => text)).toEqual([
      "Haup, 12345 Musterstadt",
    ]);
  });

  it.each([
    ["another address", [suggestion("Hauptweg")]],
    ["no address", []],
  ])(
    "keeps the newer suggestion when an older lookup answers late with %s",
    async (_, late) => {
      const { lookups, validation, type, pause } = await form();
      await type("Haupt");
      await pause();
      await type("Hauptstr 1");
      await pause();
      await lookups[1]!.answer([suggestion("Hauptstraße 1")]);
      expect(validation.correction.value?.street).toBe("Hauptstraße 1");

      await lookups[0]!.answer(late);
      expect(validation.correction.value?.street).toBe("Hauptstraße 1");
      expect(validation.showCorrection.value).toBe(true);
    },
  );

  it("shows no suggestion for an input that has changed since", async () => {
    const { lookups, validation, type, pause } = await form();
    await type("Haupt");
    await pause();
    await type("Nebenstr 2");
    await lookups[0]!.answer([suggestion("Hauptstraße 1")]);
    expect(validation.showCorrection.value).toBe(false);
    expect(validation.correction.value).toBeNull();
  });
});
