<script setup lang="ts">
/**
 * The stroke icons of the pages about one table (#759): here and not in
 * `SbIcon`, which every page loads. Decorative only.
 */
withDefaults(
  defineProps<{
    name:
      | "calendar"
      | "bell"
      | "link"
      | "phone"
      | "check"
      | "clock"
      | "close"
      | "info"
      | "again";
    size?: number;
  }>(),
  { size: 22 },
);

const PATHS = {
  calendar: [
    "M6 5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z",
    "M3 10h18",
    "M8 3v4",
    "M16 3v4",
  ],
  bell: ["M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7", "M10 20a2 2 0 0 0 4 0"],
  link: [
    "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1",
    "M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1",
  ],
  phone: [
    "M5 3h4l2 5-2.500 1.500a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2",
  ],
  check: ["M5 12.5l4.500 4.500L19 7.500"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7v5l3 2"],
  close: ["M18 6 6 18", "M6 6l12 12"],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 16v-4", "M12 8h.01"],
  again: ["M12 5v14", "M5 12h14"],
};
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.9"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    class="shrink-0"
  >
    <path v-for="d in PATHS[name]" :key="d" :d="d" />
  </svg>
</template>
