/**
 * PropertyPro - Contract shared by the two map panes
 *
 * `GoogleMapPane` and `LeafletMapPane` are interchangeable: same props, same
 * behaviour, different tiles. Keeping the contract in one file is what stops
 * the pair drifting once someone edits only the provider they happen to use.
 */

import { formatPrice } from "@/lib/listings/types";

export interface MapPin {
  id: string;
  coordinates: { lat: number; lng: number };
  /** Rent to print in the pin. */
  price: number;
  /** Appends "+" — a multi-unit building shows its cheapest unit's rent. */
  showFrom?: boolean;
  href?: string;
  label?: string;
}

export interface MapPaneProps {
  pins: MapPin[];
  className?: string;
  /** Raised + inverted while its card is hovered, in the listings browser. */
  activeId?: string | null;
  /** Fixed zoom for the single-pin case; ignored when bounds-fitting. */
  zoom?: number;
}

/** The text inside a pin. Both providers must render the identical string. */
export const pinLabel = (pin: MapPin): string =>
  `${formatPrice(pin.price)}${pin.showFrom ? "+" : ""}`;
