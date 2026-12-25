import { describe, expect, it } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { defineComponent, h, nextTick, onBeforeUnmount, ref } from "vue";

describe("useRemovedFocus", () => {
  // e.g. the checkout: what goes away changes what the page shows
  it("counts a loss although the page updates again before it is done", async () => {
    const isShown = ref(true);
    const changes = ref(0);
    let restored = 0;
    const Leaving = defineComponent({
      setup() {
        onBeforeUnmount(() => {
          changes.value++;
        });
        return () => h("button", "weg");
      },
    });
    const page = await mountSuspended(
      defineComponent({
        setup() {
          const area = ref<HTMLElement | null>(null);
          useRemovedFocus(area, () => restored++);
          return () =>
            h("div", { ref: area }, [
              h("p", changes.value),
              isShown.value ? h(Leaving) : null,
            ]);
        },
      }),
      { attachTo: document.body },
    );
    page.get("button").element.focus();
    isShown.value = false;
    await nextTick();
    expect(page.get("p").text()).toBe("1");
    expect(restored).toBe(1);
    page.unmount();
  });
});
