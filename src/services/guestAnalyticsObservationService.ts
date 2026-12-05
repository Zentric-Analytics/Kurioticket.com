import "server-only";
import { getOptionalPrisma } from "@/lib/prisma";
import { createGuestAnalyticsObservationService } from "./guestAnalyticsObservationCore";
export const recordGuestAnalyticsObservation = createGuestAnalyticsObservationService(getOptionalPrisma);
