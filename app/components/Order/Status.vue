<script setup lang="ts">
import type { Fulfillment, OrderStatus } from "../../../shared/domain";

/**
 * Where the order stands, in the guest's words (#647), and when to expect
 * it. An open order only says that it was received: a shop without a
 * receipt printer never leaves that state. The live region holds the state
 * alone, so a change is read out once and without the time.
 */
const props = defineProps<{
  status: OrderStatus;
  fulfillment: Fulfillment;
  /**
   * `expectedTime()`; null when no time is known. One that is over leaves
   * its room.
   */
  expected: { time: string; isApproximate: boolean; isOver: boolean } | null;
  /** The day of the wished time, when it is not today (#694). */
  day?: string | null;
  /**
   * The kitchen need not start yet: the receipt is printed, but nobody cooks
   * (#653). The words are those of an order that was received.
   */
  isForLater?: boolean;
}>();

const STATES = {
  open: {
    title: "order.progress.open.title",
    text: "order.progress.open.text",
    tone: "neutral",
  },
  in_progress: {
    title: "order.progress.inProgress.title",
    text: "order.progress.inProgress.text",
    tone: "open",
  },
  completed: {
    title: "order.progress.completed.title",
    text: "order.progress.completed.text",
    tone: "open",
  },
  cancelled: {
    title: "order.progress.cancelled.title",
    text: "order.progress.cancelled.text",
    tone: "closed",
  },
} as const satisfies Record<OrderStatus, object>;

const current = computed(
  () =>
    STATES[
      props.isForLater && props.status === "in_progress" ? "open" : props.status
    ],
);

const EXPECTED = {
  delivery: {
    wished: "order.fulfillment.delivery.wishedTimeAt",
    approximate: "order.fulfillment.delivery.approximateTime",
  },
  pickup: {
    wished: "order.fulfillment.pickup.wishedTimeAt",
    approximate: "order.fulfillment.pickup.approximateTime",
  },
} as const satisfies Record<Fulfillment, object>;
</script>

<template>
  <section
    aria-labelledby="bestellung-stand"
    class="flex flex-col gap-3 rounded-sb-card border border-sb-line bg-sb-surface p-6"
  >
    <h2 id="bestellung-stand" class="font-display text-2xl">
      {{ $t("order.progress.heading") }}
    </h2>
    <!-- the words of every state take their room, so none moves the page -->
    <div class="grid grid-cols-[minmax(0,1fr)]">
      <div
        role="status"
        aria-atomic="true"
        class="col-start-1 row-start-1 flex flex-col items-start gap-2"
      >
        <SbStatusPill :tone="current.tone">{{
          $t(current.title)
        }}</SbStatusPill>
        <p>{{ $t(current.text) }}</p>
      </div>
      <div
        v-for="state in STATES"
        :key="state.title"
        aria-hidden="true"
        class="invisible col-start-1 row-start-1 flex flex-col items-start gap-2"
      >
        <SbStatusPill>{{ $t(state.title) }}</SbStatusPill>
        <p>{{ $t(state.text) }}</p>
      </div>
    </div>
    <p
      v-if="expected"
      :class="[
        'text-sb-ink-muted',
        (status === 'cancelled' || expected.isOver) && 'invisible',
      ]"
    >
      {{
        day
          ? $t(`order.fulfillment.${fulfillment}.wishedDayAt`, {
              day,
              time: expected.time,
            })
          : $t(
              EXPECTED[fulfillment][
                expected.isApproximate ? "approximate" : "wished"
              ],
              { time: expected.time },
            )
      }}
    </p>
  </section>
</template>
