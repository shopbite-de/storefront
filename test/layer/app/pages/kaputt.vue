<script setup lang="ts">
// Always fails, for test/layer/error-log.test.mjs: a server error with a
// cause must reach the log.
throw new Error("The page is broken", {
  cause: new Error("The oven is cold"),
});
</script>

<template>
  <div />
</template>
