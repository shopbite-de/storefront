<script setup lang="ts">
import type { Reservation } from "../../../shared/domain";

/**
 * What the guest can do on the ticket of a table (#759): calendar, messages,
 * link and telephone while it is open, else another table and the telephone.
 *
 * Four columns, two on a very narrow screen or with large text, one
 * with both. Nothing may
 * move when the restaurant answers, so where a calendar may still come the
 * first tile is as wide as two and later gives its right half away, and the
 * telephone keeps its place also when the table is gone.
 */
const props = defineProps<{
  status: ReturnType<typeof useReservation>;
  reservation: Reservation | null;
  now: Date;
  /** The calendar file, while there is one to offer. */
  entry: string | null;
  /** The secret of the link; in the account there is none. */
  code?: string;
  /** Nothing of this table is left to do. */
  isEnded: boolean;
  moveFocus: () => void;
}>();
defineEmits<{ entryAsked: [] }>();

const { config } = useShopConfig();
const contact = useShopContact();
const hasPhone = computed(() => !!contact.value.telephone);
const hasLink = computed(() => props.code !== undefined);
const hasCalendar = computed(
  () => props.status.hasRoomForCalendar.value || !!props.entry,
);
const showsMessages = computed(
  () =>
    !props.isEnded &&
    (!!props.status.messages.value ||
      (!props.reservation && props.status.hasRoomForMessages.value)),
);

const open = computed(() =>
  [
    (props.isEnded
      ? props.status.hasRoomForMessages.value
      : showsMessages.value) && "messages",
    hasLink.value && "link",
    hasPhone.value && "call",
  ].filter((tile) => !!tile),
);
const WIDE = {
  1: "@[18rem]:col-span-1",
  2: "@[18rem]:col-span-2",
  3: "@[18rem]:col-span-3",
  4: "@[18rem]:col-span-4",
} as const;
type Span = keyof typeof WIDE;
/** Three that stay three share the row equally. */
const columns = computed(() =>
  open.value.length === 3 && !hasCalendar.value ? 3 : 4,
);
function wideOf(tile: string): Span {
  const count = open.value.length;
  if (count === 1) return 4;
  if (count === 2) return 2;
  return columns.value === 4 && tile === open.value[0] ? 2 : 1;
}
function spanOf(tile: string): string {
  const [first] = open.value;
  const isSplit = !!props.entry && tile === first;
  const isNarrowWide = (open.value.length < 3 || tile === first) && !isSplit;
  const wide = wideOf(tile);
  return [
    isNarrowWide ? "col-span-full" : "col-span-1",
    WIDE[(isSplit ? wide / 2 : wide) as Span],
  ].join(" ");
}
/** Of the calendar: the other half of the first one, or all there is. */
const calendarSpan = computed(() => {
  const [first] = open.value;
  return first ? spanOf(first) : "col-span-full @[18rem]:col-span-4";
});
/** In their order: the calendar comes second, so that the first one stays. */
const shown = computed(() => {
  const all: (string | false)[] = [...open.value];
  if (props.isEnded) return hasPhone.value ? ["call"] : [];
  all.splice(1, 0, !!props.entry && "calendar");
  return all.filter((tile) => tile !== false);
});
/** The page may be older than the restaurant's "no more requests". */
const canAskAgain = computed(
  () =>
    props.isEnded &&
    !!config.value?.reservations &&
    props.status.problem.value !== "off",
);
const againSpan = computed(() => {
  const rest = hasPhone.value
    ? columns.value - (open.value.length === 1 ? 2 : wideOf("call"))
    : columns.value;
  return `col-span-full ${WIDE[rest as Span]}`;
});
const callSpan = computed(() => {
  if (!props.isEnded) return spanOf("call");
  const wide = canAskAgain.value
    ? open.value.length === 1
      ? 2
      : wideOf("call")
    : columns.value;
  return `col-span-full ${WIDE[wide as Span]}`;
});
/** A row stays when what was in it is gone. */
const hasRow = computed(
  () => !!open.value.length || hasCalendar.value || canAskAgain.value,
);
</script>

<template>
  <div
    v-if="hasRow"
    class="@container border-t-2 border-dashed border-sb-line pt-4"
  >
    <div
      :class="[
        'grid auto-rows-fr gap-2 @[18rem]:min-h-[4.75rem]',
        open.length > 1 ? 'min-h-[10rem]' : 'min-h-[4.75rem]',
        columns === 3
          ? '@[11rem]:grid-cols-2 @[18rem]:grid-cols-3'
          : '@[11rem]:grid-cols-2 @[18rem]:grid-cols-4',
      ]"
    >
      <ReservationTile
        v-if="canAskAgain"
        :class="againSpan"
        icon="again"
        :label="$t('reservation.ticket.again')"
        :to="{ name: 'reservieren' }"
      />
      <template v-for="tile in shown" :key="tile">
        <div v-if="tile === 'messages'" :class="spanOf(tile)">
          <LazyReservationMessagesTile
            v-if="status.messages.value"
            :status="status"
            :reservation="reservation"
            :now="now"
          />
        </div>
        <ReservationCalendarTile
          v-else-if="tile === 'calendar'"
          :class="calendarSpan"
          :file="entry!"
          :is-changed="status.calendar.value.isChanged"
          :move-focus="moveFocus"
          @asked="$emit('entryAsked')"
        />
        <ReservationLinkTile
          v-else-if="tile === 'link'"
          :class="spanOf(tile)"
          :code="code!"
        />
        <ReservationTile
          v-else
          :class="callSpan"
          icon="phone"
          :label="$t('reservation.ticket.call')"
          :name="$t('reservation.shared.call', { phone: contact.telephone })"
          :to="toTelHref(contact.telephone!)"
        />
      </template>
    </div>
  </div>
</template>
