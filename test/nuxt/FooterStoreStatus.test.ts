import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountSuspended, mockNuxtImport } from "@nuxt/test-utils/runtime";
import { ref } from "vue";
import FooterStoreStatus from "~/components/Footer/StoreStatus.vue";
import type { StoreStatusText } from "~/utils/restaurantTime";
import de from "../../i18n/locales/de/common.json";
import en from "../../i18n/locales/en/common.json";

const { state } = vi.hoisted(() => ({
  state: { status: null as StoreStatusText | null },
}));

mockNuxtImport("useStoreStatus", () => () => ({
  status: ref(state.status),
}));

describe("FooterStoreStatus", () => {
  beforeEach(() => {
    state.status = null;
  });

  it("shows the closing time while open", async () => {
    state.status = { open: true, closesAt: "23:00" };

    const wrapper = await mountSuspended(FooterStoreStatus);
    const status = wrapper.find('[role="status"]');

    expect(status.text()).toBe("Geöffnet\nbis 23:00 Uhr");
    expect(status.find(".bg-sb-primary").exists()).toBe(true);
  });

  it("shows the next opening while closed", async () => {
    state.status = { open: false, nextOpening: "morgen um 11:30 Uhr" };

    const wrapper = await mountSuspended(FooterStoreStatus);
    const status = wrapper.find('[role="status"]');

    expect(status.text()).toBe(
      "Geschlossen, wir öffnen wieder\nmorgen um 11:30 Uhr",
    );
    expect(status.find(".bg-sb-danger").exists()).toBe(true);
  });

  it("says that no opening is known", async () => {
    state.status = { open: false, nextOpening: null };

    const wrapper = await mountSuspended(FooterStoreStatus);

    expect(wrapper.get('[role="status"]').text()).toBe(
      "Geschlossen,\nauch in den nächsten Wochen",
    );
  });

  // one line for one state and two for another moved the page (#741)
  it.each(
    Object.entries({ de, en }).flatMap(([language, { common }]) =>
      Object.entries(common.storeStatus.footer).map(
        ([key, text]) => [language, key, text] as const,
      ),
    ),
  )("has two lines in every state: %s, %s", (_language, _key, text) => {
    const lines = text.split("\n");
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line.trim()).not.toBe("");
  });

  it("renders a placeholder while the status is unknown", async () => {
    const wrapper = await mountSuspended(FooterStoreStatus);

    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(wrapper.text()).toBe("");
  });
});
