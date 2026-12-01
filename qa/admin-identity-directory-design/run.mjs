import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Isolated React/Next browser QA for the real Admin directory before and after.
// Mock authentication and identity records exist only inside this fixture app.
const qa = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(qa, "../..");
const source = path.join(repo, "src");
const temp = await mkdtemp(path.join(process.env.ADMIN_DIRECTORY_QA_WORK || os.tmpdir(), "kt-directory-polish-"));
const output = path.resolve(process.env.ADMIN_DIRECTORY_QA_OUTPUT || path.join(temp, "screenshots"));
const port = process.env.ADMIN_DIRECTORY_QA_PORT || "3209";
const baseline = "2634e1234a5b31f1eca518a7720763772af6ecf1"; // Exact current dev before toolbar refactor
await mkdir(output, { recursive: true });
const put = async (file, contents) => {
  const target = path.join(temp, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, contents);
};
await symlink(path.join(repo, "node_modules"), path.join(temp, "node_modules"));
await symlink(path.join(repo, "public"), path.join(temp, "public"));
await put("package.json", JSON.stringify({ private: true }));
await put("tsconfig.json", JSON.stringify({
  compilerOptions: { jsx: "react-jsx", paths: { "@/*": [path.join(source, "*")] } },
}));
await put("next.config.mjs",
  'import path from "node:path";\n' +
  'export default {devIndicators:false,agentRules:false,experimental:{externalDir:true},webpack(config){\n' +
  'config.resolve.alias["@/lib/auth-guards"]=path.resolve("mocks/auth-guards.js");\n' +
  'config.resolve.alias["@/lib/adminViewerTimeZone.server$"]=path.resolve("mocks/reporting-time-zone.js");\n' +
  'config.resolve.alias["@/lib/prisma"]=path.resolve("mocks/prisma.js");\n' +
  'config.resolve.alias["@/lib/env"]=path.resolve("mocks/env.js");\n' +
  'config.resolve.alias["@/services/adminBehavioralPolicy$"]=path.resolve("mocks/admin-behavioral-policy.js");\n' +
  'config.resolve.alias["@/services/adminJourneyService$"]=path.resolve("mocks/admin-journeys.js");\n' +
  'config.resolve.alias["@/services/onlinePresenceService$"]=path.resolve("mocks/online-presence.js");\n' +
  'config.resolve.alias["@/services/adminOnlineUsersService$"]=path.resolve("mocks/online-users.js");\n' +
  'config.resolve.alias["@/services/travel/providerIntegrationStatus$"]=path.resolve("mocks/provider-status.js");\n' +
  'config.resolve.alias["@"]=' + JSON.stringify(source) + ';return config;}};');
await put("postcss.config.mjs", 'export default {plugins:{"@tailwindcss/postcss":{}}};');
await put("app/globals.css",
  await readFile(path.join(source, "app/globals.css"), "utf8") +
  "\n@source " + JSON.stringify(source) + ';\n@source "./";');
await put("app/layout.jsx", 'import "./globals.css";\n' +
  'import {AdminHorizontalShell} from "@/components/admin/AdminHorizontalShell";\n' +
  'export default function Layout({children}) {return <html lang="en"><body>\n' +
  '<div data-testid="qa-directory-label" style={{padding:"6px 16px",background:"#fffbeb",fontSize:12,color:"#7c2d12"}}>Directory QA fixture — synthetic identities only, not staging customer data</div>\n' +
  '<AdminHorizontalShell adminRole="ADMIN" adminEmail="alana@example.invalid" adminName="Alana QA">{children}</AdminHorizontalShell>\n' +
  '</body></html>;}');
await put("app/page.jsx", 'export default function Home(){return <p>Isolated Admin directory browser QA.</p>;}');
// The real Admin shell now loads the safe alert-count summary in the background.
// Keep this isolated visual fixture self-contained so navbar QA does not depend on
// production authentication or operational data.
await put(
  "app/api/admin/notifications/route.js",
  'export async function GET(){return Response.json({generatedAt:"2026-01-01T00:00:00.000Z",activeCount:0,unreadCount:0,criticalCount:0,warningCount:0});}',
);
await put("app/admin/users/page.tsx", await readFile(path.join(source, "app/admin/users/page.tsx"), "utf8"));
await put("app/admin/users/online/page.tsx", await readFile(path.join(source, "app/admin/users/online/page.tsx"), "utf8"));
await put("app/admin/journeys/page.tsx", await readFile(path.join(source, "app/admin/journeys/page.tsx"), "utf8"));
await put("mocks/admin-journeys.js", await readFile(path.join(qa, "journey-fixture.js"), "utf8"));
// A deterministic, verified 90-second snapshot tests four live cards, including
// a web union of two account devices without multiplying the total.
await put("mocks/online-presence.js",
  'export async function getOnlinePresenceSnapshot(){return {status:"ok",total:3,registeredAccounts:2,guestSessions:1,' +
  'platforms:{desktop_web:2,mobile_web:2,website:3,ios:1,android:0,unclassified:0},' +
  'windowSeconds:90,observedAt:"2026-11-21T09:00:00.000Z"};}');
await put("mocks/online-users.js", await readFile(path.join(qa, "online-users-fixture.js"), "utf8"));
await put("app/api/admin/users/online/route.js",
  'import {readAdminOnlineUsers} from "@/services/adminOnlineUsersService";' +
  'export async function GET(){return Response.json(await readAdminOnlineUsers(),{headers:{"Cache-Control":"private, no-store"}});}');
await put("app/api/admin/overview/online-presence/route.js",
  'import {getOnlinePresenceSnapshot} from "@/services/onlinePresenceService";' +
  'export async function GET(){return Response.json(await getOnlinePresenceSnapshot(),{headers:{"Cache-Control":"private, no-store"}});}');
// The Journeys filter reads a provider catalogue; keep the isolated navbar
// screenshot fixture independent of live Duffel/KAYAK credentials and gates.
await put("mocks/provider-status.js",
  'export function getProviderIntegrationStatuses(){return [{provider:"Duffel"},{provider:"KAYAK sandbox"}];}');
// Render a real Overview route for the Admin shell's background exception QA.
await put("app/admin/page.jsx", 'export default function Overview(){return <div><h1>Admin Overview QA</h1></div>;}');
// Exercise the current Platform and Users workspace navigation with synthetic
// route bodies. The production data services are covered separately by CI.
await put("app/admin/platform-health/page.jsx",
  'export default function Health(){return <main><h1>Platform Health QA</h1></main>;}');
await put("app/admin/platforms/devices/page.jsx",
  'export default function PlatformsDevices(){return <main><h1>Platform Metrics QA</h1></main>;}');
await put("app/admin/users/user/[id]/devices/page.jsx",
  'export default function UserDeviceHistory(){return <main><h1>User Device History QA</h1></main>;}');
// The real legacy route should redirect without losing validated query inputs.
await put("app/admin/users/platforms-devices/page.tsx",
  await readFile(path.join(source, "app/admin/users/platforms-devices/page.tsx"), "utf8"));
if (process.env.ADMIN_DIRECTORY_QA_BROWSER === "navigation") {
  // Exercise the shared shell with fixture bodies for workspaces whose real
  // pages read operational data. Users, Journeys and the Settings sidebar
  // still render their current application components.
  const navigationRoutes = [
    "searches/activity", "searches/[id]", "confirmed-trips", "confirmed-trips/monitoring",
    "support", "support/[id]", "provider-management", "hotels", "cars",
    "redirects", "redirects/[id]", "referral-attribution", "content", "content/homepage/[section]",
    "content/homepage/[section]/[id]", "content/faqs", "homepage-fares", "system", "logs",
    "system/cms-health", "email-delivery", "settings", "settings/notifications",
  ];
  for (const route of navigationRoutes) {
    await put(`app/admin/${route}/page.jsx`,
      `export default function Workspace(){return <h1>Admin navigation QA — ${route}</h1>;}`);
  }
  // Mark the handoff detail fixture after React commits, so a click after a
  // document reload cannot race hydration of the shared navigation shell.
  await put("app/admin/redirects/[id]/page.jsx", `
"use client";
import { useEffect, useRef } from "react";
export default function HandoffDetailFixture() {
  const heading = useRef(null);
  useEffect(() => {
    heading.current?.setAttribute("data-qa-hydrated", "true");
  }, []);
  return <h1 ref={heading}>Admin navigation QA — redirects/[id]</h1>;
}
`);
  await put("app/admin/providers/page.jsx", `
"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

export default function ProviderFixture() {
  const healthLink = useRef(null);
  useEffect(() => {
    healthLink.current?.setAttribute("data-qa-hydrated", "true");
  }, []);

  return (
    <>
      <h1>Admin navigation QA — providers</h1>
      <Link ref={healthLink} href="/admin/providers?product=HOTEL">Open filtered Provider Health in fixture</Link>
    </>
  );
}
`);
  await put("app/admin/settings/layout.tsx",
    await readFile(path.join(source, "app/admin/settings/layout.tsx"), "utf8"));
  for (const subpage of ["routes", "diagnostics"]) {
    await put(`app/admin/homepage-fares/${subpage}/page.jsx`,
      'import {HomepageFareSubpageNavigation} from "@/components/admin/HomepageFareSubpageNavigation";\n' +
      `export default function Fares(){return <HomepageFareSubpageNavigation active="${subpage}" />;}`);
  }
}
await put("mocks/auth-guards.js", 'export async function requireAdminSession(){return {user:{id:"qa-admin-001",role:"ADMIN"}};}');
await put("mocks/admin-behavioral-policy.js", 'export async function getAdminBehavioralCollectionScope(){return null;}');
await put("mocks/reporting-time-zone.js", 'export async function getAdminViewerTimeZone(){return "Africa/Lagos";}');
await put("mocks/env.js", 'export function getAdminEmails(){return ["alana@example.invalid"];}');
await put("mocks/prisma.js", await readFile(path.join(qa, "data-fixture.js"), "utf8"));

const before = (file) => execFileSync("git", ["show", baseline + ":" + file], { cwd: repo, encoding: "utf8" });
const oldPage = before("src/app/admin/users/page.tsx");
const oldTable = before("src/components/admin/AdminIdentityTable.tsx");
await put("app/before/page.tsx", oldPage.replace('from "@/components/admin/AdminIdentityTable"', 'from "./AdminIdentityTable"'));
await put("app/before/AdminIdentityTable.tsx",
  oldTable.replace('from "./CopyIdentityId"', 'from "@/components/admin/CopyIdentityId"')
    .replace('from "./AdminIdentitySort"', 'from "@/components/admin/AdminIdentitySort"')
    .replace('from "./UserStatusActions"', 'from "@/components/admin/UserStatusActions"'));

const next = spawn(process.execPath,
  [path.join(repo, "node_modules/next/dist/bin/next"), "dev", "--webpack", "-p", port],
  { cwd: temp, stdio: "inherit" });
try {
  const root = "http://localhost:" + port;
  let ready = false;
  for (let attempt = 0; attempt < 70; attempt++) {
    try {
      if ((await fetch(root, { signal: AbortSignal.timeout(2000) })).ok) { ready = true; break; }
    } catch { /* startup */ }
    if (next.exitCode !== null) throw new Error("Directory fixture exited: " + next.exitCode);
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!ready) throw new Error("Directory fixture Next app did not start");
  const result = await new Promise(resolve => {
    // The navigation workflow reuses the supported current directory fixture
    // rather than the retired Activity-drawer fixture from earlier releases.
    const browserCheck = process.env.ADMIN_DIRECTORY_QA_BROWSER === "navigation"
      ? "browser-check-navigation.mjs" : "browser-check.mjs";
    const child = spawn(process.execPath, [path.join(qa, browserCheck)], {
      cwd: repo, stdio: "inherit",
      env: { ...process.env, ADMIN_DIRECTORY_QA_URL: root, ADMIN_DIRECTORY_QA_OUTPUT: output },
    });
    child.on("exit", resolve);
  });
  console.log("Admin directory before/after screenshots:", output);
  process.exitCode = result ?? 1;
} finally {
  next.kill("SIGTERM");
}
