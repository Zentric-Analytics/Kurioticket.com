import definitions from "../../config/activity-tracking/definitions.json";

const canonicalPageTemplates = new Set(definitions.routes.admin.deferred.map(
  (source) => source.replace(/^src\/app/, "").replace(/\/page\.[jt]sx?$/, ""),
));
const workspaceSections: readonly string[] = definitions.adminBehavioralSections.workspace;
const pageSections: Readonly<Record<string, readonly string[]>> = definitions.adminBehavioralSections.routes;

export const adminBehavioralRecordName = "admin_navigation_observed";
export const adminBehavioralRecordPurpose = "admin_employee_behavior";

export function adminBehavioralDestinationKey(routeTemplate: string, section?: string): string | null {
  if (!canonicalPageTemplates.has(routeTemplate)) return null;
  if (section === undefined) return routeTemplate;
  if (workspaceSections.includes(section) || pageSections[routeTemplate]?.includes(section)) {
    return `${routeTemplate}#${section}`;
  }
  return null;
}

export function isAdminBehavioralRuntimeDestinationKey(value: string): boolean {
  if (Object.hasOwn(definitions.adminBehavioralSections.definitionOnly, value)) return false;
  const [routeTemplate, section] = value.split("#", 2);
  return adminBehavioralDestinationKey(routeTemplate, section) === value;
}
