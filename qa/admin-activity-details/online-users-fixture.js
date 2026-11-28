// Synthetic live roster only. No live provider, credential, session, or network data.
import { buildAdminOnlineUsersSnapshot } from "@/lib/adminOnlineUsersSnapshot";
import { adminLiveGuestReference } from "@/lib/adminLiveGuestReference";
import { resolveVerifiedLiveGuestHistory } from "@/lib/adminLiveGuestHistory";
const secret="synthetic-fixture-only-key-not-a-real-credential";
export async function readAdminOnlineUsers(environment, now=new Date()) {
  const guest=(digit,platform,seconds,details)=>{
    const sourceId=digit.repeat(64);
    const lastSeenAt=new Date(+now-seconds*1000);
    const liveReference=adminLiveGuestReference(environment,sourceId,secret);
    return {sourceId,platform,accountSessionId:null,userId:null,name:null,email:null,role:null,locationLabel:null,lastSeenAt,liveReference,
      ...(details?{liveCountryCode:"NG"}:{})};
  };
  return buildAdminOnlineUsersSnapshot([
    guest("a","desktop_web",2,true),guest("b","ios",4,false),guest("c","android",95,true),
    guest("e","mobile_web",5,true),guest("f","android",6,true),
    {sourceId:"d".repeat(64),platform:"mobile_web",accountSessionId:"qa-account",userId:"qa-registered-0001",name:"QA registered customer",email:"customer.qa@example.invalid",role:"USER",locationLabel:"Nigeria",lastSeenAt:new Date(+now-3000)}
  ],now);
}

export async function readAdminOnlineUsersWithGuestActivity(environment, now=new Date()) {
  const snapshot = await readAdminOnlineUsers(environment, now);
  const owners = [
    { source: "e", kind: "visitor", id: "qa-page-history-guest" },
    { source: "f", kind: "operational", id: "12345678-1234-4123-8123-123456789abc" },
  ];
  const candidates = owners.flatMap(owner => {
    const sourceId = owner.source.repeat(64);
    const row = snapshot.rows.find(record => record.liveReference === adminLiveGuestReference(environment, sourceId, secret));
    if (!row) return [];
    const lastSeenAt = new Date(row.lastSeenAt);
    return [{ sourceId, platform: row.platforms[0], lastSeenAt, guestActivityKind: owner.kind, guestActivityId: owner.id,
      guestActivityObservedAt: lastSeenAt, guestActivityExpiresAt: new Date(+now + 60_000) }];
  });
  return { snapshot, candidates };
}

// Exercise the actual server-side match. Storage and final-owner checks run in PostgreSQL integration tests.
export function resolveAdminLiveGuestHistory(row, candidates, environment, now) {
  return resolveVerifiedLiveGuestHistory(row, candidates, environment, now, secret, {
    clock: () => new Date(),
    confirmTarget: async candidate => candidate,
  });
}
