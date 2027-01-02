<script setup lang="ts">
/**
 * The ways into the guest's calendar (#747): one button for this device, the
 * others below it, so that a wrong guess leaves nobody without a way. Apple's
 * calendar opens the file; everywhere else Chrome only downloads it, so
 * Google's opens with the entry filled in. All are plain links to an address
 * of the shop, which leads on: nothing is loaded from outside before the tap.
 */
const props = defineProps<{ file: string; isChanged: boolean }>();
defineEmits<{ asked: [] }>();
const open = defineModel<boolean>("open", { default: false });

const WAYS = {
  google: { in: "?in=google", label: "reservation.calendar.google" },
  outlook: { in: "?in=outlook", label: "reservation.calendar.outlook" },
  outlookWork: {
    in: "?in=outlook-work",
    label: "reservation.calendar.outlookWork",
  },
  file: { in: "", label: "reservation.calendar.file" },
} as const;
type Way = keyof typeof WAYS;

// created by a press, so never on the server
const mine: Way = isAppleDevice() ? "file" : "google";
const others = (Object.keys(WAYS) as Way[]).filter((way) => way !== mine);
/** A calendar on the web gets a tab of its own, and the page stays. */
const linkOf = (way: Way) => ({
  href: `${props.file}${WAYS[way].in}`,
  ...(way !== "file" && { target: "_blank", rel: "noopener noreferrer" }),
});
</script>

<template>
  <SbSheet v-model:open="open" :title="$t('reservation.calendar.add')">
    <div class="flex flex-col gap-4 font-body">
      <p v-if="isChanged">
        {{ $t("reservation.calendar.old") }}
        {{ $t("reservation.calendar.again") }}
      </p>
      <div class="flex flex-col gap-2">
        <a
          v-bind="linkOf(mine)"
          class="flex min-h-13 w-full items-center justify-center gap-2 rounded-sb-control bg-sb-primary px-4 py-2 text-center font-bold text-sb-on-primary hover:bg-sb-primary-hover focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-sb-focus"
          @click="$emit('asked')"
        >
          <ReservationIcon name="calendar" />
          {{
            $t(
              mine === "file"
                ? "reservation.calendar.file"
                : "reservation.calendar.openGoogle",
            )
          }}
        </a>
        <p class="text-[0.9375rem] text-sb-ink-muted">
          {{
            $t(
              mine === "file"
                ? "reservation.calendar.fileHint"
                : "reservation.calendar.googleHint",
            )
          }}
        </p>
      </div>
      <section aria-labelledby="other-calendar">
        <h2 id="other-calendar" class="text-base font-semibold">
          {{ $t("reservation.calendar.other") }}
        </h2>
        <ul>
          <li
            v-for="way in others"
            :key="way"
            class="border-b border-sb-line last:border-b-0"
          >
            <a
              v-bind="linkOf(way)"
              class="flex min-h-12 flex-col justify-center rounded-sb-control py-2 focus-visible:outline-3 focus-visible:outline-sb-focus"
              @click="$emit('asked')"
            >
              <span class="underline underline-offset-4">{{
                $t(WAYS[way].label)
              }}</span>
              <span
                v-if="way === 'file'"
                class="text-[0.9375rem] text-sb-ink-muted"
                >{{ $t("reservation.calendar.fileHint") }}</span
              >
            </a>
          </li>
        </ul>
      </section>
    </div>
  </SbSheet>
</template>
