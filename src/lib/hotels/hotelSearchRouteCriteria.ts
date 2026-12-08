import { readHotelPriceAlertRoomComposition, type HotelPriceAlertRoom } from "@/shared/hotelPriceAlertCriteria";

export type HotelSearchRouteCriteria = {
  petFriendly?: boolean | null;
  roomComposition?: HotelPriceAlertRoom[] | null;
};

export function readHotelPetFriendlyParam(value: string | null | undefined) {
  if (value == null) return undefined;
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

export function readHotelRoomCompositionParam(value: string | null | undefined) {
  if (value == null) return undefined;
  if (value.length > 512) return null;
  try {
    return readHotelPriceAlertRoomComposition(JSON.parse(value));
  } catch {
    return null;
  }
}

export function hotelSearchRouteCriteriaParams(criteria: HotelSearchRouteCriteria) {
  // Preserve an invalid selection across Results → Details without copying raw query data.
  return {
    ...(criteria.petFriendly !== undefined ? { petFriendly: String(criteria.petFriendly) } : {}),
    ...(criteria.roomComposition !== undefined ? { roomComposition: JSON.stringify(criteria.roomComposition) } : {}),
  };
}

export function writeHotelStayOccupancy(params: URLSearchParams, guests: number, rooms: number) {
  const guestsChanged = Number(params.get("guests")) !== guests;
  if (guestsChanged) {
    params.delete("adults");
    params.delete("children");
  }
  if (guestsChanged || Number(params.get("rooms")) !== rooms) params.delete("roomComposition");
  params.set("guests", String(guests));
  params.set("rooms", String(rooms));
}
