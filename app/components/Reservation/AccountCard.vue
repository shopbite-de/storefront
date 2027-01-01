<script setup lang="ts">
/**
 * The way to the customer's table reservations on the account's overview
 * (#746). It names no table: a bar above may have the same one.
 */
</script>

<template>
  <section
    class="flex flex-col items-start gap-3 rounded-sb-card border border-sb-line bg-sb-surface p-5"
  >
    <h2 class="font-display text-xl">
      {{ $t("account.overview.reservationsHeading") }}
    </h2>
    <p class="text-sb-ink-muted">
      {{ $t("account.overview.reservationsText") }}
    </p>
    <SbButton variant="secondary" :to="{ name: 'konto-reservierungen' }">{{
      $t("account.overview.viewReservations")
    }}</SbButton>
  </section>
</template>
