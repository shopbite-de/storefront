<script setup lang="ts">
import { addReservationMessages } from "../../../i18n/runtime/reservation";
import type { KeptReservation } from "../../../shared/domain";

/**
 * The way back to a table this device keeps (#714), without its link: a bar
 * below the header of every page (the next visit, "and 1 more"), or the list
 * of them. One that ended meanwhile is told in the same place, but leads
 * nowhere. A chunk of its own: only a guest with a table loads it.
 *
 * The bar is mounted on every page while this device keeps one, also where it
 * shows nothing (the pages about tables have a list, those in the account
 * have theirs, where the same table would look like a second one; none is
 * known while the restaurant takes no tables): it asks how they stand.
 */
const props = defineProps<{ variant: "bar" | "list" }>();
addReservationMessages();

const NuxtLink = resolveComponent("NuxtLink");
const { t } = useI18n();
const { timeZone } = useShopConfig();
const { visitTime } = useReservationWords();
const { kept, isEnded, refresh, dropTold } = useKeptReservations();

const open = computed(() => kept.value.filter((one) => !isEnded(one)));
const route = useRoute();
const ABOUT_TABLES = [
  "reservieren",
  "reservierung",
  "konto-reservierungen",
  "konto-reservierung-id",
];
const rows = computed(() => {
  const isAboutTables = ABOUT_TABLES.includes(String(route.name));
  if (props.variant === "bar" && isAboutTables) return [];
  if (props.variant === "list") return kept.value;
  return (open.value.length ? open.value : kept.value).slice(0, 1);
});
function title(one: KeptReservation): string {
  if (isEnded(one)) return t(`reservation.status.${one.state}.title`);
  const what = one.state === "confirmed" ? "table" : "request";
  const more = props.variant === "bar" ? open.value.length - 1 : 0;
  return more > 0
    ? t(`reservation.kept.${what}s`, more)
    : t(`reservation.kept.${what}`);
}
/** One opens at once; of several in the bar the page lets choose. */
const target = ({ id }: KeptReservation) => ({
  name: "reservierung",
  ...((props.variant === "list" || open.value.length === 1) && {
    hash: `#~${id}`,
  }),
});

const vTelling = useTelling();

if (props.variant === "bar") {
  const ask = () => {
    if (document.visibilityState === "visible") void refresh();
  };
  onMounted(() => {
    ask();
    document.addEventListener("visibilitychange", ask);
  });
  onBeforeUnmount(() => {
    document.removeEventListener("visibilitychange", ask);
  });
  watch(
    () => route.path,
    () => {
      dropTold();
      ask();
    },
  );
}
</script>

<template>
  <section
    v-if="rows.length"
    :aria-label="$t('reservation.kept.label')"
    :class="
      variant === 'bar'
        ? 'border-b border-sb-line bg-sb-primary-tint'
        : 'flex flex-col gap-3'
    "
  >
    <div
      v-for="one in rows"
      :key="one.id"
      v-telling="isEnded(one) ? one.id : undefined"
      :class="
        variant === 'bar'
          ? 'mx-auto w-full max-w-(--sb-container) px-4 sm:px-6 lg:px-8'
          : 'rounded-sb-card bg-sb-primary-tint px-5'
      "
    >
      <component
        :is="isEnded(one) ? 'div' : NuxtLink"
        :to="isEnded(one) ? undefined : target(one)"
        :class="variant === 'bar' ? 'py-2' : 'py-3.5'"
        class="flex min-h-14 items-center justify-between gap-3 font-body text-sb-primary-ink focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-sb-focus"
      >
        <span
          aria-live="polite"
          class="flex min-w-0 flex-col text-[15px] leading-snug"
        >
          <span class="font-bold">{{ title(one) }}</span>
          <span>{{ visitTime(one.startsAt, one.day, timeZone) }}</span>
          <span
            v-if="variant === 'list'"
            :class="[
              'font-bold underline underline-offset-4',
              isEnded(one) && 'invisible',
            ]"
            >{{ $t("reservation.kept.open") }}</span
          >
        </span>
        <SbIcon v-if="!isEnded(one)" name="chevron-right" class="shrink-0" />
      </component>
    </div>
  </section>
</template>
