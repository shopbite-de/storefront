/** A delivery area of a scenario; amounts in the shop's currency (15.5). */
export type DeliveryAreaRow = Readonly<{
  name: string;
  postalCode: string;
  /** Only this town of the postal code. */
  town?: string;
  minimum: number;
  fee: number;
}>;
