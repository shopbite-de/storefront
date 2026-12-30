<script setup lang="ts">
/** The second way to a table (#714): the telephone, when there is one. */
withDefaults(
  defineProps<{ variant?: "primary" | "secondary"; block?: boolean }>(),
  { variant: "secondary", block: false },
);
const contact = useShopContact();
</script>

<template>
  <SbButton
    v-if="contact.telephone"
    :variant="variant"
    :block="block"
    :to="toTelHref(contact.telephone)"
  >
    <template #leading><SbIcon name="phone" /></template>
    {{ $t("reservation.shared.call", { phone: contact.telephone }) }}
  </SbButton>
</template>
