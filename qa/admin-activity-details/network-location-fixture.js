// Shared by the synthetic AccountSession reader and the Online Users reader.
export const registeredAccountId = "qa-registered-0001";

export function registeredLocationEvidence(now = new Date()) {
  const observedAt = new Date(now.toISOString().slice(0, 10) + "T00:00:03.000Z");
  return {
    observedAt,
    location: {
      version: 1, countryCode: "NG", city: "Lagos", subdivisionCode: "NG-LA", subdivisionName: "Lagos State",
      observedAt: observedAt.toISOString(), resolvedAt: null, source: "edge", precision: "city", accuracy: "approximate-ip",
    },
  };
}
