import assert from "node:assert/strict";
import test from "node:test";
import { expect, type Locator } from "@playwright/test";
import tailwindcss from "@tailwindcss/postcss";
import postcss from "postcss";
import { componentBundle, withComponentBrowser } from "../../test-support/componentBrowser";
import { decodeActivityJourneyReturn } from "../../lib/adminActivityJourneyNavigation";

const bundle = () => componentBundle({ list: "src/components/admin/AdminUnifiedActivityList.tsx" });
const styles = postcss([tailwindcss()]).process(
  '@import "tailwindcss" source(none);\n@source "./AdminUnifiedActivityList.tsx";',
  { from: "src/components/admin/AdminUnifiedActivityList.css" },
);
const setup = `
  const React=require('react'),{createRoot}=require('react-dom/client'),{AdminUnifiedActivityList}=require('list');
  const root=createRoot(document.getElementById('root'));
  const at=new Date('2026-11-27T10:00:00Z');
  window.fixtureEvents=[
    {id:'s-guest-search',at,stage:'SEARCH_COMPLETED',label:'Search completed',detail:'CAR · CDG → CDG · FAILED',product:'CAR',resultCount:0,
      searchHistoryId:'original-guest-search-0001',interface:'customer',originalSearchIdentity:'guest',searchOutcome:'FAILED',platform:'WEB',platformSource:'search'},
    {id:'e-saved',at:new Date(+at-1000),stage:'ACCOUNT_ACTIVITY',label:'Save confirmed',detail:'Flight · Web · Reference: result-0123456789',product:'FLIGHT',platform:'WEB',platformSource:'action',interface:'customer',originalIdentity:'registered',originalSearchIdentity:'guest'},
    {id:'e-page',at:new Date(+at-2000),stage:'PAGE_VIEW',label:'Homepage',detail:'/ · Desktop web',pageView:{path:'/',previousPath:'/cars',transport:'web',platform:'Desktop web',href:'https://staging.kurioticket.com/',interface:'customer',originalIdentity:'guest'}},
    {id:'e-unlabelled',at:new Date(+at-3000),stage:'SEARCH_COMPLETED',label:'Search completed',detail:'HOTEL · Lagos · '+('LongRecordedSearchDescription').repeat(12),product:'HOTEL',resultCount:0,originalSearchIdentity:'registered'},
    {id:'e-old',at:new Date(+at-4000),stage:'ADMIN_NAVIGATION',label:'Admin section opened',detail:'/admin/users',interface:'admin',originalIdentity:'administrator'}
  ];
  window.fixtureRender=()=>root.render(React.createElement(AdminUnifiedActivityList,{
    events:window.fixtureEvents,environment:'staging',timeZone:'UTC',overview:true,
    returnHref:'/admin/users/user/account-0001/activity/all?range=today&tab=searches',
    allHref:'/admin/users/user/account-0001/activity/all?range=today'
  }));
  window.fixtureRender();
`;

for (const width of [390, 1280]) test(`activity details open by keyboard, retain identity and stay open across inserted records at ${width}px`, async () => {
  await withComponentBrowser(bundle(), setup, async page => {
    await page.addStyleTag({ content: (await styles).css });
    const interfaceField = (summary: Locator) => summary.getByText("Interface", { exact: true }).locator("..");
    const guest = page.locator('[data-activity-id="s-guest-search"]');
    const saved = page.locator('[data-activity-id="e-saved"]');
    const admin = page.locator('[data-activity-id="e-old"] summary');
    await expect(guest.locator("summary")).toContainText("Search failed");
    await expect(guest.locator("summary").getByText("Search originally recorded as guest", { exact: true })).toBeVisible();
    await expect(interfaceField(guest.locator("summary"))).toBeVisible();
    await expect(interfaceField(guest.locator("summary"))).toHaveText(/^Interface\s*Customer$/);
    await expect(guest.getByRole("link", { name: "View original search" })).not.toBeVisible();
    await expect(saved.locator("code")).not.toBeVisible();
    await expect(saved.locator("summary")).toContainText(/Acting identity\s*·\s*Registered account/);
    await expect(interfaceField(saved.locator("summary"))).toHaveText(/^Interface\s*Customer$/);
    await expect(saved.locator("summary").getByText("Search originally recorded as guest", { exact: true })).toBeVisible();
    await expect(admin).toContainText(/Acting identity\s*·\s*Administrator/);
    await expect(interfaceField(admin)).toBeVisible();
    await expect(interfaceField(admin)).toHaveText(/^Interface\s*Admin$/);
    const visit = page.locator('[data-activity-id="e-page"]');
    await expect(visit.locator("summary")).toContainText(/Identity at visit\s*·\s*Guest/);
    const missingInterface = interfaceField(visit.locator("summary"));
    if (width === 1280) {
      await expect(missingInterface).toBeVisible();
      await expect(missingInterface).toHaveText(/^Interface\s*—$/);
    } else {
      await expect(missingInterface).toBeHidden();
    }
    await visit.locator("summary").focus();
    await page.keyboard.press("Enter");
    const visitDetails = visit.getByTestId("activity-event-details");
    await expect(visitDetails.getByText("Identity at visit")).toBeVisible();
    await expect(visitDetails.getByText("Guest", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "View pages visited" })).toHaveCount(0);
    const unlabelled = page.locator('[data-activity-id="e-unlabelled"]');
    await expect(unlabelled.locator("summary")).toHaveCSS("display", "grid");
    await expect(unlabelled.locator("summary").getByText(/LongRecordedSearchDescription/)).toHaveCSS("overflow-wrap", "anywhere");
    await expect(unlabelled.locator("summary")).toContainText(/Original search identity\s*·\s*Registered account/);
    await expect(unlabelled.locator("summary")).not.toContainText("guest");
    await expect(unlabelled.locator("summary")).not.toContainText("Search failed");
    await unlabelled.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(unlabelled.getByTestId("activity-event-details")).toContainText("LongRecordedSearchDescription".repeat(12));
    await expect(unlabelled.getByTestId("activity-event-details")).toBeVisible();
    await page.keyboard.press("Enter");
    const initialUrl = page.url();
    await guest.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(guest.locator("details")).toHaveAttribute("open", "");
    const guestDetails = guest.getByTestId("activity-event-details");
    await expect(guestDetails.getByText("Original search identity", { exact: true })).toBeVisible();
    await expect(guestDetails.getByText("Guest", { exact: true })).toBeVisible();
    const link = guest.getByRole("link", { name: "View original search" });
    await expect(link).toBeVisible();
    const target = new URL((await link.getAttribute("href"))!, "https://admin.invalid");
    assert.equal(target.pathname, "/admin/searches/original-guest-search-0001");
    const returnPath = new URL(decodeActivityJourneyReturn(target.searchParams.get("activityReturn"))!, "https://admin.invalid");
    assert.equal(returnPath.pathname, "/admin/users/user/account-0001/activity/all");
    assert.equal(returnPath.searchParams.get("range"), "today");
    assert.equal(returnPath.searchParams.get("tab"), "searches");
    await saved.locator("summary").focus();
    await page.keyboard.press("Space");
    await expect(saved.locator("code")).toHaveText("result-0123456789");
    await expect(saved.locator("code")).toBeVisible();
    await page.evaluate(() => {
      const fixture = window as unknown as { fixtureEvents: unknown[]; fixtureRender: () => void };
      fixture.fixtureEvents = [{ id: "e-arrived", at: new Date("2026-11-27T10:01:00Z"), stage: "ACCOUNT_ACTIVITY", label: "Price alert paused", detail: "Flight", product: "FLIGHT" }, ...fixture.fixtureEvents];
      fixture.fixtureRender();
    });
    await expect(page.locator("[data-activity-id]")).toHaveCount(5);
    await expect(page.locator("[data-activity-id]").first()).toHaveAttribute("data-activity-id", "e-arrived");
    await expect(saved.locator("details")).toHaveAttribute("open", "");
    await expect(guest.locator("details")).toHaveAttribute("open", "");
    await expect(page.locator('[data-activity-id="e-old"]')).toHaveCount(0);
    assert.equal(page.url(), initialUrl, "expanding an action must not leave the selected profile");
    await saved.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(saved.locator("code")).not.toBeVisible();
    const viewportGeometry = () => page.evaluate(() => ({
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
      mode: document.compatMode,
      outside: [...document.querySelectorAll("[data-testid='unified-activity-list'], [data-testid='unified-activity-list'] *")]
        .map(node => {
          const rect = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return { tag: node.tagName, classes: node.getAttribute("class"), activity: node.closest("[data-activity-id]")?.getAttribute("data-activity-id"),
            left: rect.left, right: rect.right, width: rect.width, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth,
            rotate: style.rotate, transform: style.transform };
        }).filter(rect => rect.left < -1 || rect.right > window.innerWidth + 1),
    }));
    const closing = await viewportGeometry();
    assert.ok(closing.document <= closing.viewport + 1, "the action list must not overflow the viewport: " + JSON.stringify(closing));

    // A square has its widest transformed bounds at 45 degrees. Pause the
    // real disclosure icon there to cover every intermediate animation frame
    // without relying on wall-clock timing or removing its transition.
    await saved.locator("summary .lucide-chevron-right").evaluate(node => {
      const animation = node.animate([{ rotate: "45deg" }, { rotate: "45deg" }], { duration: 1000, fill: "both" });
      animation.pause();
      animation.currentTime = 500;
    });
    const midpoint = await viewportGeometry();
    assert.ok(midpoint.document <= midpoint.viewport + 1, "the disclosure animation must not overflow the viewport at 45 degrees: " + JSON.stringify(midpoint));
    await saved.locator("summary .lucide-chevron-right").evaluate(node => node.getAnimations().forEach(animation => animation.cancel()));
  }, width);
});
