import { after } from "next/server";
import { createPackageHandoffTransferHandler, pruneExpiredPackageHandoffExchanges } from "@/lib/deals/packageHandoffTransfer";

export const POST = createPackageHandoffTransferHandler(undefined, () => after(pruneExpiredPackageHandoffExchanges));
