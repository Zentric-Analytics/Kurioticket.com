/** New raw visitor IP retention is separately authorized from country lookup and reveal. */
export function adminNetworkIpRecordingEnabled(): boolean {
  return process.env.ADMIN_NETWORK_IP_RECORDING_ENABLED === "true";
}
