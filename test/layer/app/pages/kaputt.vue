<script setup lang="ts">
// Always fails, for test/layer/error-log.test.mjs: a server error must reach
// the log. Nitro logs an unhandled one with its cause; one the page raises
// itself (`?handled`) only app/error.vue logs.
if ("handled" in useRoute().query) {
  throw createError({
    statusCode: 503,
    statusMessage: "The oven is being cleaned",
  });
}
throw new Error("The page is broken", {
  cause: new Error("The oven is cold"),
});
</script>

<template>
  <div />
</template>
