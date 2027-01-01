<script setup lang="ts">
import { shopLocale } from "#shopbite-locale";
import type { TableOption } from "../../../shared/domain";
import type {
  TableDetailsField,
  TableRequestProblem,
} from "~/composables/useTableRequest";

/** The last step (#714): who comes, and the request goes out. */
const props = defineProps<{
  option: TableOption;
  people: number;
  timeZone: string;
  problem: TableRequestProblem | null;
  refusedFields: readonly TableDetailsField[];
  sending: boolean;
  /** Starting over: the request sent before is being cancelled. */
  settling: boolean;
  /** Sent without an answer: nothing of it can be changed. */
  locked: boolean;
}>();
const emit = defineEmits<{ send: []; change: []; startOver: [] }>();
const details = defineModel<Record<TableDetailsField, string>>({
  required: true,
});
const { t } = useI18n();
const { visitTime, tableName, orCall } = useReservationWords();
/** Name and number come from the account (#746), which stays as it is. */
const { hasReservations } = useCustomer();

// the backend's rules
const MAX = { name: TABLE_NAME_MAX, note: 200 };

const errors = ref<Partial<Record<TableDetailsField, string>>>({});
const form = useTemplateRef<{ $el: HTMLElement }>("form");
const message = useTemplateRef<HTMLElement>("message");

function check() {
  const { name, phone, note } = details.value;
  const next: typeof errors.value = {};
  if (!name.trim()) next.name = t("reservation.details.nameMissing");
  else if (name.trim().length > MAX.name) {
    next.name = t("reservation.details.nameInvalid", { max: MAX.name });
  }
  if (!isTablePhone(phone)) {
    next.phone = t("reservation.details.phoneInvalid");
  }
  if (note.trim().length > MAX.note) {
    next.note = t("reservation.details.noteInvalid", { max: MAX.note });
  }
  return next;
}

const focusInvalid = () =>
  nextTick(() => {
    form.value?.$el
      .querySelector<HTMLElement>('[aria-invalid="true"]')
      ?.focus();
  });

function submit() {
  if (props.sending || props.settling) return;
  // sent before: it goes out again as it was
  errors.value = props.locked ? {} : check();
  if (Object.keys(errors.value).length) focusInvalid();
  else emit("send");
}

watch(
  () => props.problem,
  async (problem) => {
    if (!problem) return;
    if (problem.kind === "refused" && props.refusedFields.length) {
      const words = {
        // too long is checked here before: the server sees nothing in it
        name: t("reservation.details.nameMissing"),
        phone: t("reservation.details.phoneInvalid"),
        note: t("reservation.details.noteInvalid", { max: MAX.note }),
      };
      errors.value = Object.fromEntries(
        props.refusedFields.map((field) => [field, words[field]]),
      );
      return focusInvalid();
    }
    await nextTick();
    message.value?.focus();
  },
);

const text = computed(() => {
  const { problem } = props;
  if (!problem) return null;
  if (problem.kind === "limited") {
    return problem.minutes === null
      ? orCall(t("reservation.details.limitedLong"))
      : orCall(
          t("reservation.details.limited", { minutes: problem.minutes }),
          "mayCall",
        );
  }
  if (problem.kind === "unsettled") {
    return orCall(t("reservation.details.unsettled"), "callFirst");
  }
  if (problem.kind === "otherLogin") {
    return t("reservation.details.otherLogin");
  }
  return problem.kind === "refused"
    ? t("reservation.details.refused")
    : t("reservation.details.unanswered");
});
const when = computed(() =>
  visitTime(props.option.startsAt, props.option.day, props.timeZone),
);
</script>

<template>
  <SbForm ref="form" class="flex flex-col gap-5" @submit="submit">
    <div
      class="flex items-center justify-between gap-3 rounded-sb-control bg-sb-muted p-4"
    >
      <p class="flex min-w-0 flex-col">
        <strong>{{ when }}</strong>
        <span class="text-sm text-sb-ink-muted"
          >{{ $t("reservation.shared.people", people) }} ·
          {{ tableName(option.table.name, option.room.name) }}</span
        >
      </p>
      <SbButton
        v-if="!locked"
        variant="ghost"
        class="-me-2"
        :aria-label="$t('reservation.form.changeLabel')"
        @click="emit('change')"
        >{{ $t("reservation.form.change") }}</SbButton
      >
    </div>
    <p
      v-if="text"
      ref="message"
      role="alert"
      tabindex="-1"
      class="rounded-sb-control border-[1.5px] border-sb-danger p-4 text-sm focus:outline-none"
    >
      {{ text }}
    </p>
    <fieldset :disabled="locked" class="flex flex-col gap-4">
      <legend class="sr-only">{{ $t("reservation.details.title") }}</legend>
      <p v-if="hasReservations" class="text-sm text-sb-ink-muted">
        {{ $t("reservation.details.fromAccount") }}
      </p>
      <SbField
        v-slot="{ id, describedBy, invalid }"
        :label="$t('reservation.details.name')"
        :error="errors.name"
      >
        <SbInput
          :id="id"
          v-model="details.name"
          name="name"
          autocomplete="name"
          :aria-describedby="describedBy"
          :invalid="invalid"
        />
      </SbField>
      <SbField
        v-slot="{ id, describedBy, invalid }"
        :label="$t('reservation.details.phone')"
        :hint="$t('reservation.details.phoneHint')"
        :error="errors.phone"
      >
        <SbInput
          :id="id"
          v-model="details.phone"
          name="phone"
          type="tel"
          autocomplete="tel"
          :aria-describedby="describedBy"
          :invalid="invalid"
        />
      </SbField>
      <SbField
        v-slot="{ id, describedBy, invalid }"
        :label="$t('reservation.details.note')"
        :hint="$t('reservation.details.noteHint')"
        :error="errors.note"
        optional
      >
        <SbInput
          :id="id"
          v-model="details.note"
          name="note"
          autocomplete="off"
          :aria-describedby="describedBy"
          :invalid="invalid"
        />
      </SbField>
    </fieldset>
    <SbButton type="submit" size="lg" block :loading="sending">{{
      $t(
        locked && !sending
          ? "reservation.details.sendAgain"
          : "reservation.details.send",
      )
    }}</SbButton>
    <SbButton
      v-if="locked && !sending"
      variant="ghost"
      block
      :loading="settling"
      @click="emit('startOver')"
      >{{
        $t(
          problem?.kind === "unsettled"
            ? "reservation.details.startOverAnyway"
            : "reservation.details.startOver",
        )
      }}</SbButton
    >
    <i18n-t
      keypath="reservation.details.privacy"
      tag="p"
      class="text-[13px] text-sb-ink-muted"
    >
      <template #privacy>
        <NuxtLink
          :to="shopLocale.contentPaths.privacy"
          target="_blank"
          class="underline underline-offset-2"
          >{{ $t("reservation.details.privacyLink") }}</NuxtLink
        >
      </template>
    </i18n-t>
  </SbForm>
</template>
