import type {
  Address,
  CartMessage,
  DeliveryArea,
  Money,
  ShopConfig,
} from "../../../shared/domain";
import { money } from "../../../shared/domain";
import type { MemorySeed } from "./seed";

/** A delivery area with the addresses it covers. */
export type MemoryDeliveryArea = DeliveryArea &
  Readonly<{
    /** Whole postal codes, or only one town of a postal code. */
    postalCodes: readonly Readonly<{ postalCode: string; city?: string }>[];
  }>;

/** The area without what only the backend knows. */
export const toDeliveryArea = ({
  postalCodes: _,
  ...area
}: MemoryDeliveryArea): DeliveryArea => area;

/** The restaurant's configuration with the areas it delivers to, if any. */
export function memoryShopConfig(shop: MemorySeed["shop"]): ShopConfig {
  return shop.deliveryAreas?.length
    ? { ...shop.config, deliveryAreas: shop.deliveryAreas.map(toDeliveryArea) }
    : shop.config;
}

const sameText = (a: string, b: string) =>
  a.trim().toLocaleLowerCase("de") === b.trim().toLocaleLowerCase("de");

/** The area of an address; one that names its town wins over the postal code. */
export function areaOf(
  areas: readonly MemoryDeliveryArea[],
  address: Pick<Address, "postalCode" | "city">,
): MemoryDeliveryArea | null {
  const covering = (matches: (city: string | undefined) => boolean) =>
    areas.find((area) =>
      area.postalCodes.some(
        (entry) =>
          sameText(entry.postalCode, address.postalCode) && matches(entry.city),
      ),
    );
  return (
    covering((city) => city !== undefined && sameText(city, address.city)) ??
    covering((city) => city === undefined) ??
    null
  );
}

/** Where a cart is delivered to; `area` null: outside every area. */
export type MemoryDestination = Readonly<{
  address: Address;
  area: MemoryDeliveryArea | null;
}>;

/** The message that keeps the cart from being delivered, if any. */
export function deliveryMessage(
  { address, area }: MemoryDestination,
  subtotal: Money,
): CartMessage | null {
  const { postalCode, city } = address;
  if (!area) {
    return {
      code: "delivery_area_outside",
      severity: "error",
      text: "",
      subjectId: null,
      delivery: { postalCode, city, minimum: null },
    };
  }
  const missing = area.minimumOrderValue.amountMinor - subtotal.amountMinor;
  if (missing <= 0) return null;
  return {
    code: "minimum_order_value",
    severity: "error",
    text: "",
    subjectId: null,
    delivery: {
      postalCode,
      city,
      minimum: {
        areaName: area.name,
        value: area.minimumOrderValue,
        missing: money(missing, subtotal.currency),
      },
    },
  };
}
