<script setup lang="ts">
import { addReservationMessages } from "../../../i18n/runtime/reservation";

/**
 * Where the shop says that tables are reserved by telephone (contact page,
 * home page), this comes first while guests can ask online (#714). A chunk
 * of its own: a shop without it loads nothing of it.
 */
addReservationMessages();

defineProps<{ variant: "contact" | "fact" }>();
const { hasPhone } = useReservationWords();
// a request without an answer, left behind on the way here
onMounted(keptTableAttempt);
</script>

<template>
  <template v-if="variant === 'fact'">
    <p class="text-[14.5px] leading-normal text-sb-ink-muted">
      {{
        $t(
          hasPhone
            ? "reservation.invite.text"
            : "reservation.invite.onlineOnly",
        )
      }}
    </p>
    <NuxtLink
      :to="{ name: 'reservieren' }"
      class="mt-1 inline-flex min-h-11 items-center self-start text-[14.5px] font-bold text-sb-primary-ink underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-sb-focus"
      >{{ $t("reservation.invite.action") }}</NuxtLink
    >
  </template>
  <template v-else>
    <p class="text-sb-ink-muted">
      {{
        $t(
          hasPhone
            ? "reservation.invite.text"
            : "reservation.invite.onlineOnly",
        )
      }}
    </p>
    <SbButton :to="{ name: 'reservieren' }" class="self-start">{{
      $t("reservation.invite.action")
    }}</SbButton>
  </template>
</template>
