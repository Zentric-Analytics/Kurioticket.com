import { PrismaPg } from "@prisma/adapter-pg";
import type { PoolConfig } from "pg";
import { SearchDiagnosticPool } from "./diagnosticPool";

/** Prisma can reconnect after $disconnect. Each lifecycle owns a fresh pool. */
export class SearchDiagnosticPrismaPg extends PrismaPg {
  constructor(private readonly connectionConfig: PoolConfig) { super(connectionConfig); }

  override connect() {
    return new PrismaPg(new SearchDiagnosticPool(this.connectionConfig), { disposeExternalPool: true }).connect();
  }
}
