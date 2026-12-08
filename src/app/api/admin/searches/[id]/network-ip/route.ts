import { revealAdminSearchIp } from "@/lib/adminSearchIpAccess.server";
import { adminOperationalReadResponse } from "@/services/adminOperationalReadHttp";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminOperationalReadResponse(await revealAdminSearchIp(request, (await params).id));
}
