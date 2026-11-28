import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const details = readFileSync(
  "src/components/results/CarDetailsClient.tsx",
  "utf8",
);

test("mobile web Compare deals mirrors the compact real-offer contract", () => {
  assert.match(details, /getComparisonCarOffers\(car\.offers\)/);
  assert.match(details, /className="mt-5 space-y-2\.5 lg:hidden"/);
  assert.match(details, /role="radiogroup"/);
  assert.match(details, /role="radio"/);
  assert.match(details, /aria-checked=\{selected\}/);
  assert.match(details, /onClick=\{\(\) => onSelectOffer\(offer\.id\)\}/);
  assert.match(details, /<CarOfferProviderBrand[\s\S]*providerName=\{providerName\}[\s\S]*compact/);
  assert.match(details, /size-4 shrink-0/);
  assert.match(details, /size-1\.5 rounded-full bg-\[#075EE8\]/);
  assert.match(details, /text-\[10\.5px\][^"]*leading-\[15px\]/);
  assert.match(details, /text-\[19px\][^"]*leading-\[22px\]/);
  assert.match(details, /space-y-2\.5/);
  assert.doesNotMatch(details, /Math\.random|pricePerDay\s*[+*\-]\s*\d/);
});

test("selected mobile deal drives the booking offer used by the dock", () => {
  assert.match(
    details,
    /comparisonOffers\.find\(\(candidate\) => candidate\.id === selectedOfferId\)[\s\S]*?canonicalPrimaryOffer/,
  );
  assert.match(details, /selectedOfferId=\{primaryOffer\.id\}/);
  assert.match(details, /actionForOffer=\{actionForOffer\}/);
  assert.match(details, /onSelectOffer=\{selectComparisonOffer\}/);
  assert.match(
    details,
    /<MobileBookingDock[\s\S]*?offer=\{primaryOffer\}/,
  );
});

test("only a changed comparison offer is selected independently of handoff", () => {
  const start = details.indexOf("const selectComparisonOffer =");
  const end = details.indexOf("const standaloneSandbox =", start);
  assert.ok(start >= 0 && end > start);
  const source = details.slice(start, end).replace("(offerId: string,", "(offerId,");
  const calls: unknown[][] = [];
  const first = { id: "first", bookingProviderName: "First provider" };
  const second = { id: "second", bookingProviderName: "Second provider" };
  const select = new Function("comparisonOffers", "primaryOffer", "car", "setSelectedOfferId", "journeyEvents", "requestId",
    `${source} return selectComparisonOffer;`)(
    [first, second], first, { id: "car" },
    (offerId: string) => calls.push(["state", offerId]),
    { offerSelected: (...args: unknown[]) => calls.push(["event", ...args]) },
    "server-search",
  ) as (offerId: string, forHandoff?: boolean) => void;
  select("missing");
  select("first");
  assert.deepEqual(calls, []);
  select("second");
  assert.deepEqual(calls.splice(0), [
    ["state", "second"],
    ["event", "car", "car", "Second provider", "server-search", "second"],
  ]);
  select("second", true);
  assert.deepEqual(calls, [["state", "second"]]);
});


test("mobile web KAYAK Compare deals mirrors native provider-owned identity", () => {
  assert.match(
    details,
    /const providerValue = \(value\?: string\) =>[\s\S]*?Supplier not supplied[\s\S]*?KAYAK sandbox/,
  );
  assert.match(
    details,
    /providerValue\(offer\.bookingProviderName\)[\s\S]*?providerValue\(offer\.rentalCompanyName\)[\s\S]*?providerValue\(car\.rentalCompanyName\)/,
  );
  assert.match(
    details,
    /const providerName =[\s\S]*compactBookingProviderName\(offer\)[\s\S]*providerValue\(car\.rentalCompanyName\)/,
  );
  assert.match(
    details,
    /sandboxSupplier \? \([\s\S]*?<CarFront[\s\S]*?\{sandboxSupplier\}/,
  );
  assert.doesNotMatch(
    details.slice(
      details.indexOf('className="mt-5 space-y-2.5 lg:hidden"'),
      details.indexOf("{selectedOffer ? ("),
    ),
    />KAYAK sandbox<|>Simulated inventory — no real booking</,
  );
});

test("mobile web KAYAK dock opens the selected sandbox deal in a secure new tab", () => {
  const dock = details.slice(details.indexOf("function MobileBookingDock"));
  assert.match(
    details,
    /presentation === "standalone-content"[\s\S]*?car\.inventorySource === "kayak-sandbox"[\s\S]*?sandboxBookingUrl\(primaryOffer\?\.bookingUrl\)/,
  );
  assert.match(details, /action=\{effectivePrimaryAction\}/);
  assert.match(dock, /action\.kind === "sandbox-handoff"/);
  assert.match(dock, /data-mobile-car-dock-action/);
  assert.match(dock, /min-w-\[140px\] max-w-\[180px\] flex-\[0\.78\]/);
  const sandboxMobile = dock.slice(
    dock.indexOf('action.kind === "sandbox-handoff"'),
    dock.indexOf('action.kind === "standalone-disabled-provider"'),
  );
  assert.match(sandboxMobile, /<a[\s\S]*?href=\{action\.href\}/);
  assert.match(sandboxMobile, /target="_blank"/);
  assert.match(sandboxMobile, /rel="noopener noreferrer"/);
  assert.match(sandboxMobile, /referrerPolicy="no-referrer"/);
  assert.match(sandboxMobile, /copy\("carDetails\.continueDeal"\)/);
  assert.doesNotMatch(sandboxMobile, /<button[\s\S]*?disabled/);
});
