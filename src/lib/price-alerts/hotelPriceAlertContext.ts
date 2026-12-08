import { z } from "zod";

import { isHotelTodayOrFutureDate } from "@/lib/travelCalendarDate";
import { readHotelPriceAlertCriteria } from "@/shared/hotelPriceAlertCriteria";

const hotelPriceAlertPropertySchema = z.object({
  hotelId: z.string().trim().min(1).max(240).optional(),
  hotelName: z.string().trim().min(1).max(200).optional(),
}).refine(({ hotelId, hotelName }) => hotelId !== undefined || hotelName === undefined);

export function readCurrentHotelPriceAlertContext(query: unknown, destination: string, now = new Date()) {
  const search = readHotelPriceAlertCriteria(query);
  const property = hotelPriceAlertPropertySchema.safeParse(query);
  if (!search || !property.success || !isHotelTodayOrFutureDate(search.checkIn, now) || !isHotelTodayOrFutureDate(search.checkOut, now)
    || search.destination.toLowerCase() !== destination.trim().toLowerCase()) return null;
  return { search, property: property.data };
}
