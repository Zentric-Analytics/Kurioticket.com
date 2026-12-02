import type { AdminHandoffCorrelationReason } from "@/services/adminOperationalReadContract";

export const handoffCorrelationReasonLabels: Record<AdminHandoffCorrelationReason, string> = {
  missing_search_reference: "Missing search reference",
  invalid_result_reference: "Invalid result reference",
  expired_result_reference: "Result reference expired",
  identity_mismatch: "Identity mismatch",
  conflicting_evidence: "Conflicting search evidence",
  search_persistence_pending: "Search record pending",
  search_record_unavailable: "Search record unavailable",
  unknown: "Reason unavailable",
};
