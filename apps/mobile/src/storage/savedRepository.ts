import { subscribeSession } from "./sessionStorage";
import { Platform } from "react-native";import * as SecureStore from "expo-secure-store";import { travelApi } from "../api/travelApi";import { readSavedDestinationIds,writeSavedDestinationIds } from "./savedDestinationsStorage";import { readSavedFlights,writeSavedFlights } from "./savedFlightsLegacyStorage";import { SavedRepository as Core,type SavedRepositoryDependencies } from "./savedRepositoryCore";export type { SavedSnapshot,SavedRepositoryDependencies } from "./savedRepositoryCore";export { flightSavedSignature,mapCarToSaved,mapDestinationToSaved,mapFlightToSaved,mapHotelToSaved,savedSignature } from "./savedMapping";
const key=(u:string)=>`kurioticket.saved.canonical.v1.${encodeURIComponent(u)}`;async function readCache(u:string){const raw=Platform.OS==="web"?(globalThis as {localStorage?:Storage}).localStorage?.getItem(key(u)):await SecureStore.getItemAsync(key(u));try{const parsed=raw?JSON.parse(raw):[];return Array.isArray(parsed)?parsed:[];}catch{return[];}}async function writeCacheNow(u:string,v:import("../api/travelApi").MobileSavedItem[]){const raw=JSON.stringify(v);if(Platform.OS==="web")(globalThis as {localStorage?:Storage}).localStorage?.setItem(key(u),raw);else await SecureStore.setItemAsync(key(u),raw);}const cacheWrites=new Map<string,Promise<void>>(); function writeCache(u:string,v:import("../api/travelApi").MobileSavedItem[]){const next=(cacheWrites.get(u)??Promise.resolve()).catch(()=>undefined).then(()=>writeCacheNow(u,v));cacheWrites.set(u,next);void next.finally(()=>{if(cacheWrites.get(u)===next)cacheWrites.delete(u)}).catch(()=>undefined);return next;}const dependencies = { readCache, writeCache, readDestinations: readSavedDestinationIds, writeDestinations: writeSavedDestinationIds, readFlights: readSavedFlights, writeFlights: writeSavedFlights };
export class SavedRepository extends Core {
  constructor(userId: string, deps: SavedRepositoryDependencies = {
    ...dependencies,
    list: () => travelApi.savedItems(userId),
    create: (value, intent) => travelApi.createSavedItem(value, userId, intent),
    remove: (type, id, intent) => travelApi.deleteSavedItem(type, id, userId, intent),
  }) {
    super(userId, deps);
  }
}
const stores=new Map<string,SavedRepository>();export function savedRepositoryFor(userId:string){let store=stores.get(userId);if(!store){store=new SavedRepository(userId);stores.set(userId,store)}return store;}

subscribeSession(session => { for (const [userId, store] of stores) { if (userId !== session?.user.id) { store.deactivate(() => !stores.has(userId)); stores.delete(userId); } } });

export function discardSavedCache(userId: string) {
  return writeCache(userId, []);
}
