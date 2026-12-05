"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { setPackageContinuityActor } from "@/lib/deals/packageContinuityClient";
import { createOperationalHandoffContext, type OperationalHandoffProduct, type OperationalHandoffReader } from "@/lib/operationalHandoffContext";
import { browserHandoffProofClearEvent, createOperationalHandoffProofClient, type CaptureOperationalHandoffProof } from "@/lib/operationalHandoffProofClient";

type Handoff = {
  remember: (product: OperationalHandoffProduct, resultId: string, requestId: string | null) => void;
  prepare: (product: OperationalHandoffProduct, resultId: string) => OperationalHandoffReader;
  prepareLegacy: (product: OperationalHandoffProduct, resultId: string) => OperationalHandoffReader;
  captureProof: () => CaptureOperationalHandoffProof;
};
const quiet: Handoff = {
  remember: () => undefined,
  prepare: () => () => ({}),
  prepareLegacy: () => () => ({}),
  captureProof: () => () => undefined,
};
const OperationalHandoffContext = createContext<Handoff>(quiet);

/** Independent of the optional journey provider and consent lifecycle. */
export function OperationalHandoffProvider({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession();
  const actor = status === "unauthenticated" ? "guest" : status === "authenticated" && session?.user?.id ? "account:" + session.user.id : null;
  const [context] = useState(() => createOperationalHandoffContext());
  const [proofs] = useState(() => createOperationalHandoffProofClient());
  useLayoutEffect(() => {
    const clear = () => { context.setActor(null); proofs.clear(); };
    window.addEventListener(browserHandoffProofClearEvent, clear);
    return () => window.removeEventListener(browserHandoffProofClearEvent, clear);
  }, [context, proofs]);
  useLayoutEffect(() => {
    context.setActor(actor);
    proofs.setActor(actor);
    if (actor) setPackageContinuityActor(actor);
    return () => { context.setActor(null); proofs.setActor(null); };
  }, [actor, context, proofs]);
  const value = useMemo<Handoff>(() => ({
    remember: (product, resultId, requestId) => context.remember(actor, product, resultId, requestId),
    prepareLegacy: (product, resultId) => {
      const legacyReference = context.prepare(actor, product, resultId);
      const readProof = proofs.prepare(product, resultId);
      return () => {
        const correlationProof = readProof();
        return { ...legacyReference(), ...(correlationProof ? { correlationProof } : {}) };
      };
    },
    prepare: (product, resultId) => {
      const legacyReference = context.prepare(actor, product, resultId);
      const readProof = proofs.prepare(product, resultId);
      const readAuthorization = proofs.prepareResultAuthorization(product, resultId);
      return () => {
        const correlationProof = readProof();
        const resultHandoffAuthorization = readAuthorization();
        return { ...legacyReference(), ...(resultHandoffAuthorization ? { resultHandoffAuthorization }
          : correlationProof ? { correlationProof } : {}) };
      };
    },
    captureProof: proofs.capture,
  }), [actor, context, proofs]);
  return <OperationalHandoffContext.Provider value={value}>{children}</OperationalHandoffContext.Provider>;
}
export const useOperationalHandoff = () => useContext(OperationalHandoffContext);
