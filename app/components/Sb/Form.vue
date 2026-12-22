<script setup lang="ts">
/**
 * The form of every page (#586). The server renders forms that only work
 * once the app runs; before that (slow or failed scripts, no JavaScript)
 * the browser submits them itself, and as GET that puts the fields, a
 * password too, into the URL. Therefore:
 * - its submit buttons (`SbButton`) are disabled until it is hydrated,
 *   which stops Enter in a field as well (a form whose default button is
 *   disabled is not submitted),
 * - `method="post"` catches what gets past that (a shop's own button, a
 *   browser that restores the button's state after a reload): the page is
 *   rendered again, the fields stay out of the URL and are not read,
 * - without JavaScript a message says why the form cannot be sent.
 *
 * Listen to `@submit`; the browser's own submission is always prevented.
 * A search may be a plain `<form role="search" method="get">` instead
 * (guard: test/unit/nativeForms.spec.ts).
 */
const ready = ref(false);
onMounted(() => {
  ready.value = true;
});
provide(formReadyKey, readonly(ready));
</script>

<template>
  <form method="post" novalidate @submit.prevent>
    <!-- with JavaScript the browser reads the content as raw text, which
         differs from the message when it has escaped characters -->
    <noscript
      data-allow-mismatch="text"
      class="rounded-sb-control border-[1.5px] border-sb-control p-4 text-sm"
      >{{ $t("common.form.needsJavaScript") }}</noscript
    >
    <slot />
  </form>
</template>
