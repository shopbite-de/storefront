<script setup lang="ts">
import type { ContentLink } from "~/utils/tableLink";

/** One entry of `features.features` in content/index.yml. */
export type FeatureCardProps = {
  title: string;
  description: string;
  icon?: string;
  kind?: "hours" | "delivery" | "pickup" | "reservation";
  lead?: string;
  link?: ContentLink;
};

/**
 * Facts row under the hero of the presets (#444): the `features` of
 * content/index.yml as four columns with a strong top rule. Today's hours
 * and the delivery and pickup times are live, like on the feature cards
 * (#332, shopbite#6), but while the restaurant is closed nothing comes in so
 * many minutes (#707). That is known in the browser only, like the store
 * status: until then, or without the hours, the line is empty.
 */
const props = defineProps<{ features: FeatureCardProps[] }>();

const { openingHours } = useOpeningHours();
const { timeZone, config } = useShopConfig();
const { deliveryTime, pickupTime } = useShippingMethods();
const hoursWords = useOpeningHoursWords();
const { t } = useI18n();
const { status } = useStoreStatus();

const items = computed(() =>
  props.features.map((feature) => {
    let lead = feature.lead ?? "";
    /** What stands there while closed; the line keeps the room of both. */
    let whileClosed = "";
    // today in the restaurant's time zone; rendered in the browser only
    if (feature.kind === "hours" && openingHours.value) {
      lead = formatTodayHours(
        openingHours.value,
        shopNow(),
        timeZone.value,
        hoursWords.value,
      );
    }
    // lead times of the delivery and pickup methods (shopbite#6)
    if (feature.kind === "delivery" && deliveryTime.value !== null) {
      lead = t("common.homeFacts.deliveryLead", {
        minutes: deliveryTime.value,
      });
      whileClosed = t("common.homeFacts.deliveryWished");
    }
    if (feature.kind === "pickup" && pickupTime.value !== null) {
      lead = t("common.homeFacts.pickupLead", { minutes: pickupTime.value });
      whileClosed = t("common.homeFacts.pickupWished");
    }
    const isOnline = !!config.value?.reservations;
    const link = feature.link && tableLink(feature.link, isOnline);
    // the invitation has that link already
    const isTwice =
      feature.kind === "reservation" && link && link.to !== feature.link?.to;
    return {
      ...feature,
      lead,
      whileClosed,
      link: isTwice ? undefined : link,
    };
  }),
);
</script>

<template>
  <section
    :aria-label="$t('common.homeFacts.label')"
    class="mx-auto w-full max-w-(--sb-container) px-4 pb-16 sm:px-6 lg:px-8 sm:pb-24"
  >
    <ul
      class="grid grid-cols-1 gap-x-8 gap-y-6 font-body text-sb-ink sm:grid-cols-2 lg:grid-cols-4"
    >
      <li
        v-for="item in items"
        :key="item.title"
        class="flex flex-col gap-1.5 border-t-[1.5px] border-sb-ink pt-4"
      >
        <h2 class="font-body text-[15px] font-bold">{{ item.title }}</h2>
        <!-- instead of "by telephone only"; that stays the second way (#714) -->
        <LazyTableRequestInvite
          v-if="item.kind === 'reservation' && config?.reservations"
          variant="fact"
        />
        <ClientOnly v-else-if="item.kind === 'hours'">
          <p v-if="item.lead" class="text-[14.5px] font-semibold">
            {{ item.lead }}
          </p>
        </ClientOnly>
        <OrderSteadyText
          v-else-if="item.whileClosed"
          class="text-[14.5px] font-semibold"
          :texts="[item.lead, item.whileClosed]"
          >{{
            status && (status.open ? item.lead : item.whileClosed)
          }}</OrderSteadyText
        >
        <p v-else-if="item.lead" class="text-[14.5px] font-semibold">
          {{ item.lead }}
        </p>
        <p
          v-if="item.kind !== 'reservation' || !config?.reservations"
          class="text-[14.5px] leading-normal text-sb-ink-muted"
        >
          {{ item.description }}
        </p>
        <NuxtLink
          v-if="item.link"
          :to="item.link.to"
          class="mt-1 inline-flex min-h-11 items-center self-start text-[14.5px] font-bold text-sb-primary-ink underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-sb-focus"
        >
          {{ item.link.label }}
        </NuxtLink>
      </li>
    </ul>
  </section>
</template>
