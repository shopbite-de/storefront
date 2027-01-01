import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** jsdom has no layout: a page of one header (0–80) and one target. */
function place(element: HTMLElement, top: number, height: number) {
  element.getBoundingClientRect = () => new DOMRect(0, top, 300, height);
}

describe("the focus moves on to an element (#742)", () => {
  let header: HTMLElement;
  let target: HTMLElement;
  let scrollBy: ReturnType<typeof vi.spyOn>;
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    header = document.createElement("header");
    place(header, 0, 80);
    target = document.createElement("h3");
    target.tabIndex = -1;
    target.scrollIntoView = scrollIntoView;
    document.body.prepend(header, target);
    scrollIntoView.mockClear();
    scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
  });
  afterEach(() => {
    header.remove();
    target.remove();
    vi.restoreAllMocks();
  });

  it("before the change, and scrolls for where the target is after it", async () => {
    place(target, 200, 24);
    let focused: Element | null = null;
    await passFocusOn(target, () => {
      focused = document.activeElement;
      // the row above it goes
      place(target, 60, 24);
    });
    expect(focused).toBe(target);
    // 20 px behind the header, and 5 px for the ring
    expect(scrollBy).toHaveBeenCalledWith({ top: -25, behavior: "instant" });
  });

  it("makes the change also when nothing can take the focus", async () => {
    const change = vi.fn();
    await passFocusOn(null, change);
    expect(change).toHaveBeenCalledOnce();
  });

  it("does not scroll to one that is higher than the screen", async () => {
    place(target, -100, innerHeight + 300);
    await passFocusOn(target, () => {});
    expect(document.activeElement).toBe(target);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
