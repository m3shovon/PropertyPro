/**
 * PropertyPro - Contract shared by the two address-search implementations
 *
 * Google Places and Nominatim resolve an address in completely different
 * shapes; both must hand the property form the identical object, because the
 * form has one set of fields and one schema whichever provider is active.
 */

import type { IGeoPoint } from "@/types";

export interface ResolvedAddress {
  street: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
  coordinates: IGeoPoint;
  /** Google place id, or the OSM "type/id" pair. Provider-specific, opaque. */
  placeId?: string;
  formattedAddress?: string;
}

export interface AddressSearchProps {
  /** Applied when a suggestion is picked — fills every address field. */
  onAddressSelect: (address: ResolvedAddress) => void;
  /** Applied when the pin is dragged — coordinates only. */
  onCoordinatesChange: (coordinates: IGeoPoint) => void;
  /** Current stored position, so an edit form opens on the saved pin. */
  value?: IGeoPoint;
  label: string;
  placeholder: string;
  hint: string;
}
