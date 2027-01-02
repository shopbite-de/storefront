<script setup lang="ts">
import type { Component } from "vue";

/**
 * "Kalender" (#747): opens the window with the ways into a calendar. Without
 * JavaScript, in a new tab, or when the window does not load, it is the
 * calendar file, which every calendar reads.
 */
const props = defineProps<{
  file: string;
  isChanged: boolean;
  /** Called when the tile or its window had the focus and is gone. */
  moveFocus: () => void;
}>();
defineEmits<{ asked: [] }>();

const sheet = shallowRef<Component>();
const isOpen = ref(false);
useBackCloses(isOpen);
async function open(event: MouseEvent) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  try {
    sheet.value ??= (await import("./CalendarSheet.vue")).default;
  } catch {
    window.location.assign(props.file);
    return;
  }
  await nextTick();
  isOpen.value = true;
}
const root = useTemplateRef<HTMLElement>("root");
onBeforeUnmount(() => {
  if (isOpen.value || root.value?.contains(document.activeElement)) {
    props.moveFocus();
  }
});
</script>

<template>
  <div ref="root">
    <ReservationTile
      icon="calendar"
      :label="$t('reservation.ticket.calendar')"
      :name="$t('reservation.calendar.add')"
      :to="file"
      is-external
      aria-haspopup="dialog"
      @click="open"
    />
    <component
      :is="sheet"
      v-if="sheet"
      v-model:open="isOpen"
      :file="file"
      :is-changed="isChanged"
      @asked="$emit('asked')"
    />
  </div>
</template>
