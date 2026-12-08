// Browser QA ONLY: fictional identities and presence records. No staging user data.
export async function readAdminOnlineUsers() {
  const now = Date.now();
  const at = (secondsAgo) => new Date(now - secondsAgo * 1000).toISOString();
  return {
    status:"ok", observedAt:at(0), windowSeconds:90,
    total:3, registeredAccounts:2, guestSessions:1,
    platforms:{desktop_web:2,mobile_web:2,ios:1,android:0,website:3,unclassified:0},
    rows:[
      {id:"qa-admin-001",kind:"registered",name:"Alana Example",email:"alana@example.invalid",
        role:"ADMIN",locationLabel:"Lagos, Lagos State, Nigeria",locationObservedAt:at(1),platforms:["desktop_web","mobile_web","ios"],lastSeenAt:at(1)},
      {id:"qa-support-001",kind:"registered",name:"Zara Example",email:"zara@example.invalid",
        role:"SUPPORT",locationLabel:null,locationObservedAt:null,platforms:["desktop_web"],lastSeenAt:at(2),
        lastKnownLocation:{label:"Abuja, Federal Capital Territory, Nigeria",observedAt:at(3600)}},
      {id:"guest-1",kind:"guest",name:"Guest session",email:null,role:null,locationLabel:null,
        locationObservedAt:null,platforms:["mobile_web"],lastSeenAt:at(3)},
    ],
  };
}
