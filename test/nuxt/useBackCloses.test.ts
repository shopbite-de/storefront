import { mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick, ref } from "vue";

/**
 * | window | event                   | then                                     |
 * | ------ | ----------------------- | ---------------------------------------- |
 * | open   | "back"                  | closed, and the router hears nothing     |
 * | open   | closed by anything else | its entry of the history is gone         |
 * | open   | the page goes           | its entry of the history is gone         |
 * | closed | "back"                  | the router's                             |
 */
const open = ref(false);
const heard = vi.fn();
const Window = defineComponent(() => {
  useBackCloses(open);
  return () => h("p");
});
// the window of the tests has no history that goes back
let entries: unknown[];
const back = () => history.back();
beforeEach(() => {
  entries = [{ page: 0 }, { page: 1 }];
  vi.spyOn(history, "state", "get").mockImplementation(() => entries.at(-1));
  vi.spyOn(history, "pushState").mockImplementation((state) => {
    entries.push(state);
  });
  vi.spyOn(history, "back").mockImplementation(() => {
    setTimeout(() => {
      entries.pop();
      window.dispatchEvent(
        new PopStateEvent("popstate", { state: history.state }),
      );
    });
  });
});
const mounted = async () => {
  open.value = false;
  const page = await mountSuspended(Window);
  window.addEventListener("popstate", heard);
  return page;
};
const isPlain = () => !("shopbiteWindow" in (history.state ?? {}));
afterEach(() => {
  window.removeEventListener("popstate", heard);
  heard.mockClear();
  vi.restoreAllMocks();
});

describe("the browser's back with a window open", () => {
  it("closes it, and the page stays", async () => {
    const page = await mounted();
    const address = location.href;
    open.value = true;
    await nextTick();
    expect(history.state).toMatchObject({ page: 1 });
    expect(isPlain()).toBe(false);
    back();
    await vi.waitFor(() => expect(open.value).toBe(false));
    expect(location.href).toBe(address);
    expect(heard).not.toHaveBeenCalled();
    page.unmount();
  });

  it("leaves nothing in the history when it is closed otherwise", async () => {
    const page = await mounted();
    open.value = true;
    await nextTick();
    open.value = false;
    await vi.waitFor(() => expect(isPlain()).toBe(true));
    expect(heard).not.toHaveBeenCalled();
    back();
    await vi.waitFor(() => expect(heard).toHaveBeenCalled());
    page.unmount();
  });

  it("leaves nothing in the history when the page goes", async () => {
    const page = await mounted();
    open.value = true;
    await nextTick();
    page.unmount();
    await vi.waitFor(() => expect(isPlain()).toBe(true));
    expect(heard).not.toHaveBeenCalled();
  });
});
