import { getMobileSession } from "@/lib/mobile-auth";
import { createHotelWorkProbeGate } from "@/lib/mobile-api/hotelWorkProbe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createHotelWorkProbeGate({ environment: () => process.env, authenticate: getMobileSession });
