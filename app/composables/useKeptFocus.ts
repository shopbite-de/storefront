import type { Ref } from "vue";

type Area = Readonly<Ref<HTMLElement | { $el: HTMLElement } | null>>;

const elementOf = (area: Area) => {
  const value = area.value;
  return value && "$el" in value ? value.$el : value;
};

/**
 * Calls `restore` when the component's own update took the focused element
 * inside `area` off the page: the browser would start again at the top of
 * it. Not when the focus was elsewhere or something else has taken it.
 */
export function useRemovedFocus(
  area: Area,
  restore: (removed: HTMLElement) => void,
  before: (focused: HTMLElement) => void = () => {},
) {
  let focused: HTMLElement | null = null;
  onBeforeUpdate(() => {
    // updated a second time before `onUpdated`: the loss still counts
    if (focused && !focused.isConnected) return;
    const active = document.activeElement as HTMLElement | null;
    focused = active && elementOf(area)?.contains(active) ? active : null;
    if (focused) before(focused);
  });
  onUpdated(() => {
    const removed = focused;
    focused = null;
    if (!removed || removed.isConnected) return;
    const active = document.activeElement;
    if (!active || active === document.body) restore(removed);
  });
}

/**
 * For a list whose rows go away when one of their buttons is pressed: the
 * focus moves to the first button of the row that follows, after the last
 * one `fallback` takes it.
 */
export function useRowFocus(
  list: Readonly<Ref<HTMLElement | null>>,
  fallback: () => void,
) {
  let index = 0;
  useRemovedFocus(
    list,
    () => {
      for (const row of [...(list.value?.children ?? [])].slice(index)) {
        const button = row.querySelector<HTMLElement>("button:not([disabled])");
        if (button) return button.focus();
      }
      fallback();
    },
    (focused) => {
      index = [...list.value!.children].findIndex((row) =>
        row.contains(focused),
      );
    },
  );
}
