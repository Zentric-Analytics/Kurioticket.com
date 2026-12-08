export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startCacheMaintenance } = await import("@/lib/cacheMaintenance");
  const state = globalThis as typeof globalThis & { cacheMaintenanceStop?: () => void; savedActivityMaintenanceStarted?: boolean };
  state.cacheMaintenanceStop ??= startCacheMaintenance(process.env.RENDER_SERVICE_ID);
  if (!state.savedActivityMaintenanceStarted) {
    const { startSavedActivityMaintenance } = await import("@/services/savedActivityMaintenance");
    startSavedActivityMaintenance();
    state.savedActivityMaintenanceStarted = true;
  }
}
