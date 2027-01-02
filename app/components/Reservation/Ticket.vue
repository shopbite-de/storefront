<script setup lang="ts">
import type { TicketHead } from "~/composables/useReservationTicket";

/**
 * The page of a table as an admission ticket (#759): the head says how it
 * stands and is the page's heading, below it is the rest. The heading stays
 * the same element in every state, so it can take the focus from whatever a
 * new state has taken away. `rooms`: heads whose room is kept, so that the
 * next state moves nothing.
 */
defineProps<{
  head: TicketHead;
  rooms?: readonly TicketHead[];
  isLoading?: boolean;
  /** The id of a table whose end is told with these words (`useTelling`). */
  telling?: string;
}>();

const vTelling = useTelling();
const heading = useTemplateRef<HTMLElement>("heading");
defineExpose({
  focus: (options?: FocusOptions) => heading.value?.focus(options),
});

const TONES = {
  reserved: "bg-sb-primary text-sb-primary-text",
  waiting: "bg-sb-primary-tint text-sb-primary-tint-text",
  ended: "bg-sb-muted text-sb-muted-text",
} as const;
</script>

<template>
  <section
    :aria-label="$t('reservation.status.title')"
    :aria-busy="isLoading || undefined"
    class="@container overflow-hidden rounded-[calc(var(--sb-radius-card)+4px)] bg-sb-surface shadow-[0_1px_2px_#1c1b1914,0_10px_28px_#1c1b1914]"
  >
    <div :class="['flex flex-wrap items-center gap-3.5 p-5', TONES[head.tone]]">
      <span
        class="relative grid size-11 shrink-0 place-items-center rounded-full"
      >
        <!-- not bg-current/15: a solid circle where color-mix() is missing -->
        <span class="absolute inset-0 rounded-full bg-current opacity-15" />
        <ReservationIcon :name="head.icon" :size="26" />
      </span>
      <div
        class="grid min-w-[min(100%,9rem)] flex-1 grid-cols-[minmax(0,1fr)] items-center"
      >
        <div
          v-telling="telling"
          role="status"
          aria-atomic="true"
          class="col-start-1 row-start-1"
        >
          <h1
            ref="heading"
            tabindex="-1"
            class="font-display text-[clamp(1rem,10cqi,1.4375rem)] leading-tight wrap-break-word focus:outline-none"
          >
            {{ head.title }}
          </h1>
          <p
            v-for="text in head.texts"
            :key="text"
            class="mt-0.5 text-[0.9375rem] leading-snug"
          >
            {{ text }}
          </p>
        </div>
        <div
          v-for="room in rooms"
          :key="room.title"
          aria-hidden="true"
          class="invisible col-start-1 row-start-1"
        >
          <p
            class="font-display text-[clamp(1rem,10cqi,1.4375rem)] leading-tight"
          >
            {{ room.title }}
          </p>
          <p
            v-for="text in room.texts"
            :key="text"
            class="mt-0.5 text-[0.9375rem] leading-snug"
          >
            {{ text }}
          </p>
        </div>
      </div>
    </div>
    <slot />
  </section>
</template>
