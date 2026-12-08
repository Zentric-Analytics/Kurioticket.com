import { revealAdminNetworkIp } from "@/lib/adminSearchIpAccess.server";
import { adminOperationalReadResponse } from "@/services/adminOperationalReadHttp";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  return adminOperationalReadResponse(await revealAdminNetworkIp(request, kind, id));
}
