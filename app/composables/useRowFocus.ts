import { useEventListener } from "@vueuse/core";

/**
 * For a list whose rows go away when one of their buttons is pressed: the
 * browser would drop the keyboard focus, and the next Tab would start at the
 * top of the page. After a press with the keyboard the focus moves to the
 * row that follows, else to the one before, else `emptied` takes it. A press
 * with a pointer (its click counts, `detail`) moves nothing. A key still held
 * down does nothing on a button it was not pressed on.
 */
export function useRowFocus(
  list: Readonly<Ref<HTMLElement | null>>,
  emptied: () => void,
) {
  let pressedOn: EventTarget | null = null;
  /** The row last used with the keyboard, and its place while it has focus. */
  let row: Element | undefined;
  let index = -1;

  const rows = () => [...(list.value?.children ?? [])];

  function handOver(from: number) {
    pressedOn = null;
    const after = rows().slice(from);
    const before = rows().slice(0, from).reverse();
    for (const candidate of [...after, ...before]) {
      const button = candidate.querySelector<HTMLElement>(
        "button:not(:disabled)",
      );
      if (button) return button.focus();
    }
    emptied();
  }

  useEventListener(
    list,
    "keydown",
    (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (!event.repeat) pressedOn = event.target;
      else if (event.target !== pressedOn) event.preventDefault();
    },
    { capture: true },
  );
  useEventListener(
    list,
    "click",
    (event: MouseEvent) => {
      const target = event.target as Node;
      row =
        event.detail === 0
          ? rows().find((candidate) => candidate.contains(target))
          : undefined;
    },
    { capture: true },
  );

  const holdsFocus = () => !!row?.contains(document.activeElement);
  onBeforeUpdate(() => {
    // updated again before `onUpdated`: the row that has gone still counts
    if (row?.isConnected) index = holdsFocus() ? rows().indexOf(row) : -1;
  });
  onUpdated(() => {
    if (!row || row.isConnected) return;
    const from = index;
    row = undefined;
    index = -1;
    const active = document.activeElement;
    if (from >= 0 && (!active || active === document.body)) handOver(from);
  });
  // the last row took the list's whole component with it
  onBeforeUnmount(() => {
    if (holdsFocus()) emptied();
  });

  return {
    /** For a row that went away while the focus was elsewhere (a dialog). */
    handOver,
  };
}
