import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, fsCache: false });
const { AdminRecordedIdentity } = jiti("./AdminIdentityReference") as typeof import("./AdminIdentityReference");
type Identity = Parameters<typeof AdminRecordedIdentity>[0]["identity"];
const render = (identity: Identity) => renderToStaticMarkup(createElement(AdminRecordedIdentity, { identity }));

test("registered identity uses a copyable User ID with an optional Visitor ID", () => {
  const identity = { kind: "registered" as const, userId: "registered-account", visitorId: null,
    activity: { kind: "user" as const, id: "registered-account" } };
  const essential = render(identity);
  assert.match(essential, /href="\/admin\/users\/user\/registered-account\/activity"/);
  assert.match(essential, /Copy user ID: registered-account/);
  assert.doesNotMatch(essential, /Visitor ID|Guest ID|<details>/);
  const consented = render({ ...identity, visitorId: "eligible-visitor" });
  assert.match(consented, /Copy visitor ID: eligible-visitor/);
  assert.doesNotMatch(consented, /\/guest\/eligible-visitor|Guest ID/);
});

test("guest identity uses one Guest ID and an independent destination for a later linked account", () => {
  const essential = render({ kind: "guest", userId: null, visitorId: null, guestId: "operational-guest",
    activity: { kind: "guest", id: "operational-guest" } });
  assert.match(essential, /href="\/admin\/users\/guest\/operational-guest\/activity"/);
  assert.match(essential, /Copy guest ID: operational-guest/);
  assert.doesNotMatch(essential, /Visitor ID|User ID/);
  const consented = render({ kind: "guest", userId: null, visitorId: "eligible-visitor",
    activity: { kind: "user", id: "linked-account" } });
  assert.match(consented, /Copy guest ID: eligible-visitor/);
  assert.match(consented, /href="\/admin\/users\/user\/linked-account\/activity"[^>]*>View linked account activity/);
  assert.doesNotMatch(consented, /Visitor ID|User ID|\/guest\/eligible-visitor/);
  const unavailable = render({ kind: "guest", userId: null, visitorId: null });
  assert.match(unavailable, /Guest ID/);
  assert.match(unavailable, /Unavailable/);
  assert.doesNotMatch(unavailable, /href=|Copy/);
});
