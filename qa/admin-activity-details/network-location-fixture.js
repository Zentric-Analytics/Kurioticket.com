// Shared by the synthetic AccountSession reader and the Online Users reader.
export const registeredAccountId = "qa-registered-0001";
export const registeredFixtureIp = "8.8.4.4";

export function registeredLocationEvidence(now = new Date()) {
  const observedAt = new Date(now.toISOString().slice(0, 10) + "T00:00:03.000Z");
  return {
    observedAt,
    location: {
      version: 2, publicIp: registeredFixtureIp, countryCode: "NG", ingress: "verified-render",
      observedAt: observedAt.toISOString(), resolvedAt: observedAt.toISOString(), source: "ipinfo-lite",
    },
  };
}
