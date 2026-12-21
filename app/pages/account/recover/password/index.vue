<script setup lang="ts">
import * as z from "zod";

const { t } = useI18n();

useHead({
  title: t("auth.passwordResetPage.headTitle"),
  meta: [
    { name: "robots", content: "noindex, nofollow" },
    { name: "googlebot", content: "noindex, nofollow" },
  ],
});

// Constants
const MIN_PASSWORD_LENGTH = 8;
// message keys, translated at the field
const PASSWORD_MIN_LENGTH_ERROR = "auth.passwordResetPage.passwordTooShort";
const PASSWORD_MISMATCH_ERROR = "auth.shared.passwordMismatch";

const { resetPassword: setNewPassword } = useCustomer();
const route = useRoute();
const router = useRouter();

const passwordResetSchema = z
  .object({
    newPassword: z.string().min(MIN_PASSWORD_LENGTH, PASSWORD_MIN_LENGTH_ERROR),
    newPasswordConfirm: z
      .string()
      .min(MIN_PASSWORD_LENGTH, PASSWORD_MIN_LENGTH_ERROR),
  })
  .refine((data) => data.newPassword === data.newPasswordConfirm, {
    message: PASSWORD_MISMATCH_ERROR,
    path: ["newPasswordConfirm"],
  });

type PasswordResetSchema = z.output<typeof passwordResetSchema>;

// The link's hash is the reset token (ADR 0001, step 6), a one-time secret.
// A link that brings it shows the form at once, on the server too. Without
// one (a reload after the hash left the address bar, a restored tab, a cut
// link) only the browser knows whether this tab kept it, so server and
// browser first render the same wait and the browser decides after mounting.
type View = "waiting" | "form" | "missing" | "expired" | "done";
const token = ref(resetTokenOf(route.query.hash));
const view = ref<View>(token.value ? "form" : "waiting");

const linkMessages = {
  missing: {
    title: t("auth.passwordResetPage.missingTitle"),
    text: t("auth.passwordResetPage.missingText"),
  },
  expired: {
    title: t("auth.passwordResetPage.expiredTitle"),
    text: t("auth.passwordResetPage.expiredText"),
  },
};

onMounted(() => {
  // off the address bar (history, tracking, shared screenshots) once read
  if (route.query.hash !== undefined) {
    router.replace({ query: {} });
  }
  if (token.value) {
    keepResetToken(token.value);
    return;
  }
  token.value = keptResetToken();
  if (token.value) {
    view.value = "form";
    return;
  }
  // a link without its secret is no fault of the shop: no stack, no URL
  console.warn("[password reset] no reset token for this tab");
  view.value = "missing";
});

// Errors and the result show in the form (#445).
const passwords = reactive({ newPassword: "", newPasswordConfirm: "" });
const errors = ref<Partial<Record<keyof PasswordResetSchema, string>>>({});
const failed = ref(false);
const saving = ref(false);
const resultBox = ref<HTMLElement | null>(null);

async function onSubmit() {
  failed.value = false;
  const parsed = passwordResetSchema.safeParse(passwords);
  if (!parsed.success) {
    const next: typeof errors.value = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as keyof PasswordResetSchema;
      next[key] ??= t(issue.message);
    }
    errors.value = next;
    return;
  }
  errors.value = {};
  saving.value = true;
  try {
    await setNewPassword(token.value ?? "", parsed.data.newPassword);
    dropResetToken();
    view.value = "done";
  } catch (error) {
    // the code only: the error of a request carries its body
    const code = domainErrorCode(error);
    if (code === "not_found") {
      // unknown, used or expired: a new attempt needs a new link
      console.warn("[password reset] the link was refused:", code);
      dropResetToken();
      token.value = null;
      view.value = "expired";
    } else {
      console.error("Password recovery error:", code);
      failed.value = true;
    }
  } finally {
    saving.value = false;
  }
  await nextTick();
  resultBox.value?.focus();
}
</script>
<template>
  <UserAuthPanel :title="$t('auth.passwordResetPage.title')">
    <p v-if="view === 'waiting'" role="status">
      {{ $t("auth.passwordResetPage.waiting") }}
    </p>
    <div
      v-else-if="view === 'done'"
      ref="resultBox"
      role="status"
      tabindex="-1"
      class="flex flex-col items-start gap-4"
    >
      <p>
        <strong class="block">{{
          $t("auth.passwordResetPage.doneTitle")
        }}</strong>
        {{ $t("auth.passwordResetPage.doneText") }}
      </p>
      <SbButton :to="{ name: 'anmelden' }">{{
        $t("auth.shared.toLogin")
      }}</SbButton>
    </div>
    <div
      v-else-if="view === 'missing' || view === 'expired'"
      ref="resultBox"
      role="alert"
      tabindex="-1"
      class="flex flex-col items-start gap-4"
    >
      <p>
        <strong class="block">{{ linkMessages[view].title }}</strong>
        {{ linkMessages[view].text }}
      </p>
      <div class="flex flex-wrap gap-3">
        <SbButton :to="{ name: 'passwort-vergessen' }">{{
          $t("auth.passwordResetPage.requestNewLink")
        }}</SbButton>
        <SbButton variant="secondary" :to="{ name: 'anmelden' }">{{
          $t("auth.shared.toLogin")
        }}</SbButton>
      </div>
    </div>
    <form
      v-else
      novalidate
      class="flex flex-col gap-4"
      @submit.prevent="onSubmit"
    >
      <div
        v-if="failed"
        ref="resultBox"
        role="alert"
        tabindex="-1"
        class="rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm"
      >
        <strong class="block">{{
          $t("auth.passwordResetPage.failedTitle")
        }}</strong>
        {{ $t("auth.passwordResetPage.failedText") }}
        <NuxtLink
          :to="{ name: 'passwort-vergessen' }"
          class="font-semibold text-sb-primary-ink underline underline-offset-4"
          >{{ $t("auth.passwordResetPage.requestNewLink") }}</NuxtLink
        >
      </div>
      <SbField
        v-slot="{ id, describedBy, invalid }"
        :label="$t('auth.passwordResetPage.newPasswordLabel')"
        :hint="$t('auth.shared.passwordHint')"
        :error="errors.newPassword"
      >
        <SbInput
          :id="id"
          v-model="passwords.newPassword"
          name="newPassword"
          type="password"
          autocomplete="new-password"
          :aria-describedby="describedBy"
          :invalid="invalid"
        />
      </SbField>
      <SbField
        v-slot="{ id, describedBy, invalid }"
        :label="$t('auth.passwordResetPage.newPasswordConfirmLabel')"
        :error="errors.newPasswordConfirm"
      >
        <SbInput
          :id="id"
          v-model="passwords.newPasswordConfirm"
          name="newPasswordConfirm"
          type="password"
          autocomplete="new-password"
          :aria-describedby="describedBy"
          :invalid="invalid"
        />
      </SbField>
      <SbButton type="submit" size="lg" block :loading="saving">{{
        $t("auth.passwordResetPage.submit")
      }}</SbButton>
    </form>
  </UserAuthPanel>
</template>
