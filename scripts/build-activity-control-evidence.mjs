import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { activitySignals, discoverCoverage, verifyAuditedBaseline } from "./check-activity-coverage.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = file => readFileSync(join(root, file), "utf8");
const registry = JSON.parse(read("config/activity-tracking/definitions.json"));
const pinnedManifest = JSON.parse(read("config/activity-tracking/audited-signals.json"));
const reviewedControls = JSON.parse(read("config/activity-tracking/control-evidence.json"));
const check = process.argv.includes("--check");
const repository = "https://github.com/Zentric-Analytics/Kurioticket.com";

const cell = value => `"${String(value ?? "").replaceAll('"', '""')}"`;
function csv(path, heading, rows) {
  const snapshot = [heading, ...rows].map(row => row.map(cell).join(",")).join("\n") + "\n";
  if (check) {
    if (read(path) !== snapshot) throw new Error(`Update ${path} with ${process.argv[1]}`);
  } else writeFileSync(join(root, path), snapshot);
}

function sourceFamily(file) {
  if (file.startsWith("apps/mobile/")) return "Native source";
  if (/^src\/(?:app|components)\/admin\//.test(file)) return "Admin web source";
  if (/^src\/components\/(?:auth|layout|privacy)\//.test(file) || /^src\/(?:services|lib)\//.test(file)) return "Shared web or server source";
  return "Customer web source";
}

function bySignal(file, body) {
  const entries = new Map();
  activitySignals(file, body, signal => addOccurrence(entries, signal));
  return entries;
}

function addOccurrence(entries, signal) {
  const list = entries.get(signal.id) ?? [];
  list.push(signal);
  entries.set(signal.id, list);
}

const auditedByFile = new Map();
const baseline = verifyAuditedBaseline(root, registry, pinnedManifest, (file, signal) => {
  const entries = auditedByFile.get(file) ?? new Map();
  addOccurrence(entries, signal);
  auditedByFile.set(file, entries);
});
const current = discoverCoverage(root);
const sourceRows = [];
const controlRows = [];
const matches = { same: 0, new: 0, historical: 0 };

const routeSourceFiles = execFileSync("git", ["--no-replace-objects", "ls-tree", "-r", "--name-only", "-z", registry.auditedRevision,
  "--", "src/app", "apps/mobile/app"], { cwd: root, encoding: "utf8" }).split("\0").filter(file => {
  const valid = /\.[cm]?[jt]sx?$/.test(file) && !/(?:\.(?:test|spec|d)|\.stories)\.[cm]?[jt]sx?$/.test(file)
    && file.split("/").slice(0, -1).every(segment => !segment.startsWith(".") && segment !== "__tests__");
  return valid && (file.startsWith("apps/mobile/app/") || /\/page\.[jt]sx?$/.test(file));
});
const auditRoutes = new Set(routeSourceFiles);
const routePolicies = new Map(Object.values(registry.routes).flatMap(entries => Object.entries(entries).flatMap(([kind, files]) => files.map(file => [file, kind]))));
const routeMatches = { same: 0, new: 0, historical: 0 };
for (const file of [...new Set([...auditRoutes, ...Object.keys(current.routes)])].sort()) {
  const older = auditRoutes.has(file);
  const latest = Object.hasOwn(current.routes, file);
  const alignment = older && latest ? "Same route file" : latest ? "Current-only route file" : "Audited-source-only route file";
  routeMatches[older && latest ? "same" : latest ? "new" : "historical"] += 1;
  const reason = latest ? registry.routeExclusions[file] : undefined;
  sourceRows.push([sourceFamily(file), file, "", 1, "Route file", alignment, latest ? `${file}#L1` : "", "",
    older ? `${repository}/blob/${registry.auditedRevision}/${file}#L1` : "", "",
    reason ? "Intentionally restricted" : latest ? "Definition or contract only" : "Unverified", reason ?? routePolicies.get(file) ?? "", file]);
}

for (const file of [...new Set([...Object.keys(baseline), ...Object.keys(current.signals)])].sort()) {
  const audited = auditedByFile.get(file) ?? new Map();
  const live = current.signals[file] ? bySignal(file, read(file)) : new Map();
  for (const id of [...new Set([...audited.keys(), ...live.keys()])].sort()) {
    const prior = audited.get(id) ?? [];
    const now = live.get(id) ?? [];
    for (let index = 0; index < Math.max(prior.length, now.length); index += 1) {
      const older = prior[index];
      const latest = now[index];
      const link = older ? `${repository}/blob/${registry.auditedRevision}/${file}#L${older.line}` : "";
      const alignment = older && latest ? "Same file and expression" : latest ? "Current-only occurrence" : "Audited-source-only occurrence";
      matches[older && latest ? "same" : latest ? "new" : "historical"] += 1;
      // A registry definition or a source-control match does not prove that
      // this individual control creates an authorized runtime event.
      const review = latest ? registry.reviews[`${file}#${id}`] : undefined;
      const exclusion = latest ? review?.exclusion ?? registry.routeExclusions[file] : undefined;
      const status = exclusion ? "Intentionally restricted" : review?.definition ? "Definition or contract only" : "Unverified";
      sourceRows.push([sourceFamily(file), file, id, index + 1, (latest ?? older).kind, alignment,
        latest ? `${file}#L${latest.line}` : "", latest?.column, link, older?.column, status,
        exclusion ?? review?.definition ?? "", (latest ?? older).expression]);
    }
  }
}

function anchorLocations(path, anchor) {
  return read(path).split("\n").flatMap((line, index) => line.includes(anchor) ? [index + 1] : []);
}

for (const { platform, status, writer, authority, evidence, controls } of reviewedControls) {
  for (const [path, anchor, label] of controls) {
    const locations = anchorLocations(path, anchor);
    if (locations.length === 0) throw new Error(`Review control anchor for ${label} in ${path}`);
    for (const line of locations) controlRows.push([sourceFamily(path), platform, label, status, `${path}#L${line}`, writer, authority, evidence]);
  }
}

const adminSource = "src/components/admin/withAdminBehavioralPage.tsx → src/components/admin/AdminBehavioralObserver.tsx → src/services/adminBehavioralNavigation.ts";
const adminAuthority = "Independent employee collection policy, permitted route and actor session, separately authorized viewer";
const adminDisabled = "Implemented but disabled pending approval";
const adminPlatform = "Desktop and mobile web";
const adminRoutes = new Map();
for (const file of registry.routes.admin.deferred) {
  const lines = read(file).split("\n");
  for (const [index, line] of lines.entries()) {
    const route = /withAdminBehavioralPage\("([^"]+)"/.exec(line)?.[1];
    if (!route) continue;
    const location = `${file}#L${index + 1}`;
    adminRoutes.set(route, location);
    controlRows.push(["Admin web source", adminPlatform, `Committed arrival at ${route}`, adminDisabled,
      location, adminSource, adminAuthority, "The live policy supplies no employee authorization. The observer reports the closed route template."]);
  }
}

const adminSections = registry.adminBehavioralSections;
const adminObserver = "src/components/admin/AdminBehavioralObserver.tsx";
const explicitSectionSources = {
  "online-users-information": ["src/components/admin/AdminOverviewDashboard.tsx", 'behavioralSection="online-users-information"'],
  "active-bots-information": ["src/components/admin/AdminOverviewDashboard.tsx", 'behavioralSection="active-bots-information"'],
  "linked-support-preview": ["src/components/admin/LinkedCasePreview.tsx", 'useAdminBehavioralSection(origin === "deletion"'],
  "linked-deletion-preview": ["src/components/admin/LinkedCasePreview.tsx", 'useAdminBehavioralSection(origin === "deletion"'],
  "product-search-record-details": ["src/components/admin/ProductSearchRecordsPanel.tsx", 'useAdminBehavioralSection("product-search-record-details"'],
  "delivery-alert-details": ["src/components/admin/ConfirmedTripDeliveryAlerts.tsx", 'data-admin-behavioral-disclosure="delivery-alert-details"'],
  "market-readiness-details": ["src/components/admin/HomepageFaresRefreshCard.tsx", 'useAdminBehavioralSection("market-readiness-details"'],
  "audit-log-details": ["src/app/admin/logs/page.tsx", 'data-admin-behavioral-disclosure="audit-log-details"'],
  "team-member-details": ["src/components/admin/PreviewTesterRegistry.tsx", 'data-admin-behavioral-disclosure="team-member-details"'],
  "provider-attention-details": ["src/app/admin/providers/page.tsx", 'data-admin-behavioral-disclosure="provider-attention-details"'],
  "provider-directory-details": ["src/components/admin/ProviderDirectoryTable.tsx", 'useAdminBehavioralSection("provider-directory-details"'],
  "unlinked-handoff-details": ["src/components/admin/ReferralUnlinkedHandoffs.tsx", 'useAdminBehavioralSection("unlinked-handoff-details"'],
  "search-diagnostics": ["src/app/admin/searches/[id]/page.tsx", 'data-admin-behavioral-disclosure="search-diagnostics"'],
  "settings-change-details": ["src/app/admin/settings/recent-changes/page.tsx", 'data-admin-behavioral-disclosure="settings-change-details"'],
  "request-context": ["src/app/admin/support/[id]/page.tsx", 'data-admin-behavioral-disclosure="request-context"'],
  "content-scope-details": ["src/app/admin/system/cms-health/page.tsx", 'data-admin-behavioral-disclosure="content-scope-details"'],
  "request-evidence": ["src/app/admin/users/bots/[id]/request-evidence.tsx", 'useAdminBehavioralSection("request-evidence"'],
  "activity-details": ["src/components/admin/AdminUnifiedActivityList.tsx", 'data-admin-behavioral-disclosure="activity-details"'],
  "activity-data-information": ["src/components/admin/AdminActivityDataDialog.tsx", 'data-admin-behavioral-control="activity-data-information"'],
};
const querySectionAnchors = {
  "/admin/providers": 'template === "/admin/providers"',
  "/admin/users": 'template === "/admin/users"',
  "/admin/users/devices": 'template === "/admin/users/devices"',
  "/admin/users/pages": 'template === "/admin/users/pages"',
  "/admin/users/[kind]/[id]/activity/all": 'template === "/admin/users/[kind]/[id]/activity/all"',
  "/admin/support": 'template === "/admin/support"',
  "/admin/content/homepage/[section]": 'template.startsWith("/admin/content/homepage/[section]")',
  "/admin/content/homepage/[section]/[id]": 'template.startsWith("/admin/content/homepage/[section]")',
  "/admin/content/homepage/[section]/new": 'template.startsWith("/admin/content/homepage/[section]")',
};

function recordAdminSection(label, [file, anchor], evidence) {
  const [line] = anchorLocations(file, anchor);
  if (!line) throw new Error(`Review Admin control anchor for ${label} in ${file}`);
  controlRows.push(["Admin web source", adminPlatform, label, adminDisabled,
    `${file}#L${line}`, `${adminObserver} → src/services/adminBehavioralNavigation.ts`, adminAuthority, evidence]);
}

for (const [route, keys] of Object.entries(adminSections.routes)) {
  for (const key of keys) {
    const label = `${route} › ${key}`;
    const definitionOnly = adminSections.definitionOnly?.[`${route}#${key}`];
    if (definitionOnly) {
      controlRows.push(["Admin web source", adminPlatform, label, "Definition or contract only", adminRoutes.get(route),
        "config/activity-tracking/definitions.json", adminAuthority, definitionOnly]);
    } else if (Object.hasOwn(explicitSectionSources, key)) {
      recordAdminSection(label, explicitSectionSources[key], "An explicit reviewed control commits the approved section. Its route or viewed record identifiers stay outside the event payload.");
    } else if (Object.hasOwn(querySectionAnchors, route)) {
      recordAdminSection(label, ["src/components/admin/withAdminBehavioralPage.tsx", querySectionAnchors[route]],
        "The selected allowed section is confirmed by the rendered workspace. Filter terms and other query values remain outside the event payload.");
    } else throw new Error(`Review the runtime source for the Admin section ${label}`);
  }
}
for (const key of adminSections.workspace) {
  const sectionSource = key === "notifications" ? ["src/components/admin/AdminHorizontalShell.tsx", 'useAdminBehavioralSection("notifications"']
    : ["src/components/admin/AdminWorkspaceSearch.tsx", key === "workspace-search"
      ? 'useAdminBehavioralSection("workspace-search"' : "useAdminBehavioralSection(`workspace-search-"];
  recordAdminSection(`Admin workspace › ${key}`, sectionSource, "The approved open panel or changed search category commits the section. Search text and results remain outside the event payload.");
}

csv("docs/architecture/activity-tracking-source-crosswalk.csv",
  ["Source family", "File", "Signal ID", "Occurrence in file", "Candidate category", "Source alignment", "Current source", "Current column", "Pinned source", "Pinned column", "Evidence status", "Registry basis", "Source expression"], sourceRows);
csv("docs/architecture/activity-tracking-control-evidence.csv",
  ["Source family", "Platform scope", "Observed control or outcome", "Runtime status", "Current source", "Writer or reader", "Authority", "Evidence and limitations"], controlRows);

console.log(`${matches.same + matches.new + matches.historical} source signals: ${matches.same} same file/expression, ${matches.new} current-only, ${matches.historical} audited-source-only.`);
console.log(`${routeMatches.same + routeMatches.new + routeMatches.historical} route files: ${routeMatches.same} same path, ${routeMatches.new} current-only, ${routeMatches.historical} audited-source-only.`);
console.log(`${controlRows.length} explicitly reviewed control occurrences; original workbook counts remain separate.`);
