import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "playwright";
import { componentBundle, withComponentBrowser } from "../../test-support/componentBrowser";

const setup = `const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { flushSync } = require('react-dom');
  const { AdminWorkspaceSearch } = require('search');
  window.requests = [];
  window.pageActions = 0;
  window.fetch = (url, options) => new Promise(resolve => window.requests.push({ url, signal: options.signal, resolve }));
  sessionStorage.setItem('admin-search-recent:owner', '["Owner recent"]');
  sessionStorage.setItem('admin-search-recent:other', '["Other recent","Other fallback"]');
  const root = createRoot(document.getElementById('root'));
  window.mount = (account = 'owner') => flushSync(() => root.render(React.createElement(React.Fragment, null,
    React.createElement('header', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
      React.createElement('nav', { 'aria-label': 'Admin navigation' }, 'Normal navigation'),
      React.createElement(AdminWorkspaceSearch, { account, key: account })),
    React.createElement('main', null, React.createElement('button', { type: 'button', onClick: () => { window.pageActions++; } }, 'Current page action')))));
  window.mount();`;

const bundle = () => componentBundle({ search: "src/components/admin/AdminWorkspaceSearch.tsx" }, {
  "next/link": `module.exports = { __esModule: true, default: ({ children, onClick, onNavigate, prefetch, ...props }) =>
    require('react').createElement('a', { ...props, onClick(event) {
      onClick?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      let cancelled = false;
      onNavigate?.({ preventDefault: () => { cancelled = true; } });
      if (!cancelled) window.fixtureNavigation.push(props.href);
    } }, children) };`,
});

function controls(page: Page) {
  return {
    trigger: page.getByRole("button", { name: "Search Kurioticket admin" }),
    input: page.getByRole("textbox", { name: "Search admin workspaces and records" }),
    suggestions: page.getByRole("region", { name: "Search suggestions" }),
    pageAction: page.getByRole("button", { name: "Current page action" }),
  };
}

const matches = {
  pages: [
    { id: "page-health", href: "/admin/platform-health", title: "Platforms", detail: "Platform Health", status: "Workspace" },
    { id: "page-attribution", href: "/admin/providers?view=attribution", title: "Referral Attribution", detail: "Workspace", status: "Workspace" },
    { id: "page-homepage-fares", href: "/admin/homepage-fares", title: "Homepage Fares", detail: "Workspace", status: "Workspace" },
  ],
  users: [
    { id: "u", href: "/admin/users/u", title: "Current user", detail: "contact@example.invalid", status: "ACTIVE" },
    { id: "anonymous", href: "/admin/users/anonymous", title: "unnamed@example.invalid", detail: "unnamed@example.invalid", status: "ACTIVE" },
  ],
  searches: [{ id: "s", href: "/admin/searches/fixture", title: "FLIGHT: LOS → LHR", detail: "Dec 5, 2026, 9:34 AM", status: "SUCCESS" }],
  providers: [{ id: "p", href: "/admin/providers?product=Hotels", title: "Hotels · Fixture provider", detail: "Preview environment", status: "Search ready" }],
  databaseUnavailable: false,
};

test("inline search keeps the page and navigation visible and leaves browser shortcuts alone", async () => {
  await withComponentBrowser(bundle(), setup, async page => {
    const { trigger, input, suggestions, pageAction } = controls(page);
    await trigger.focus();
    assert.equal(await trigger.getAttribute("aria-keyshortcuts"), null);
    assert.doesNotMatch(await trigger.innerText(), /Ctrl|Cmd/);
    for (const modifier of ["Control", "Meta"] as const) {
      await page.keyboard.press(`${modifier}+k`);
      assert.equal(await suggestions.count(), 0);
      const uncancelled = await trigger.evaluate((node, name) => node.dispatchEvent(new KeyboardEvent("keydown", {
        key: "k", bubbles: true, cancelable: true, ctrlKey: name === "Control", metaKey: name === "Meta",
      })), modifier);
      assert.equal(uncancelled, true);
    }
    await trigger.click();
    await suggestions.waitFor();
    await input.waitFor();
    assert.equal(await input.evaluate(node => node === document.activeElement), true);
    assert.equal(await pageAction.isVisible(), true);
    assert.equal(await page.getByRole("navigation", { name: "Admin navigation" }).isVisible(), true);
    assert.equal(await suggestions.getByText("Owner recent", { exact: true }).isVisible(), true);
    assert.equal(await suggestions.getByText("Other recent", { exact: true }).count(), 0);

    await input.press("Meta+k");
    assert.equal(await suggestions.isVisible(), true);
    await pageAction.click();
    assert.equal(await page.evaluate("window.pageActions"), 1);
    await suggestions.waitFor({ state: "hidden" });
    assert.equal(await trigger.isVisible(), true);

    await page.evaluate("window.mount('other')");
    await trigger.click();
    await suggestions.getByText("Other recent", { exact: true }).waitFor();
    assert.equal(await suggestions.getByText("Owner recent", { exact: true }).count(), 0);
    await suggestions.getByRole("button", { name: "Remove recent search Other fallback", exact: true }).click();
    assert.equal(await input.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.evaluate("sessionStorage.getItem('admin-search-recent:other')"), '["Other recent"]');
    await suggestions.getByRole("button", { name: "Clear recent", exact: true }).click();
    assert.equal(await input.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.evaluate("sessionStorage.getItem('admin-search-recent:other')"), "[]");
    assert.equal(await page.evaluate("sessionStorage.getItem('admin-search-recent:owner')"), '["Owner recent"]');
    await suggestions.getByText("No recent searches.", { exact: true }).waitFor();
    assert.equal(await suggestions.getByRole("heading", { name: "Recent searches", exact: true }).count(), 0);
    assert.equal(await suggestions.getByText(/Your recent searches will appear here/).count(), 0);
    await input.press("Escape");
    await suggestions.waitFor({ state: "hidden" });
    await trigger.waitFor();
    assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.evaluate("window.requests.length"), 0);
  });
});

test("inline search renders one compact list and preserves cancellation, retries and pointer and keyboard selection", async () => {
  await withComponentBrowser(bundle(), setup, async page => {
    const { trigger, input, suggestions } = controls(page);
    await trigger.click();
    await input.fill("A & B");
    await page.waitForFunction("window.requests.length===1");
    assert.equal(await page.evaluate("window.requests[0].url"), "/api/admin/search?q=A%20%26%20B");
    await input.fill("current");
    await page.waitForFunction("window.requests.length===2");
    assert.equal(await page.evaluate("window.requests[0].signal.aborted"), true);
    await suggestions.getByText("Searching…", { exact: true }).waitFor();
    await page.evaluate(`window.requests[1].resolve({ok:true,json:async()=>(${JSON.stringify(matches)})})`);
    const platforms = suggestions.getByRole("link", { name: "Platforms", exact: true });
    const attribution = suggestions.getByRole("link", { name: "Referral Attribution", exact: true });
    await platforms.waitFor();
    await suggestions.getByText("Suggestions available", { exact: true }).waitFor();
    assert.equal(await suggestions.getByRole("group", { name: "Search categories" }).count(), 0);
    assert.equal(await suggestions.getByRole("button", { name: /^(?:All|Pages|Users|Searches|Providers)$/ }).count(), 0);
    assert.equal(await suggestions.getByRole("heading").count(), 0);
    assert.equal(await suggestions.getByText(/(?:Pages|Users|Searches|Providers) · \d+|\d+ results/).count(), 0);
    assert.equal(await suggestions.getByRole("list").count(), 1);
    assert.deepEqual(await suggestions.getByRole("list").getByRole("link").evaluateAll(links => links.map(link => link.getAttribute("href"))),
      [...matches.pages, ...matches.users, ...matches.searches, ...matches.providers].map(item => item.href));
    assert.equal(await suggestions.getByRole("link", { name: "Homepage Fares", exact: true }).count(), 1);
    const user = suggestions.getByRole("link", { name: /^Current user/ });
    assert.equal(await user.getByText("contact@example.invalid", { exact: true }).count(), 1);
    assert.equal(await suggestions.getByRole("link", { name: "unnamed@example.invalid", exact: true }).count(), 1);
    const savedSearch = suggestions.getByRole("link", { name: /^FLIGHT: LOS → LHR/ });
    assert.equal(await savedSearch.getByText("Dec 5, 2026, 9:34 AM", { exact: true }).count(), 1);
    assert.equal(await suggestions.getByRole("link", { name: "Hotels · Fixture provider", exact: true }).count(), 1);
    for (const detail of ["Platform Health", "Workspace", "ACTIVE", "SUCCESS", "Preview environment", "Search ready"]) {
      assert.equal(await suggestions.getByText(detail, { exact: true }).count(), 0, detail);
    }
    await input.press("ArrowDown");
    assert.equal(await platforms.evaluate(node => node === document.activeElement), true);
    await platforms.press("ArrowDown");
    assert.equal(await attribution.evaluate(node => node === document.activeElement), true);
    await attribution.press("ArrowUp");
    assert.equal(await platforms.evaluate(node => node === document.activeElement), true);
    await input.fill("denied");
    await page.waitForFunction("window.requests.length===3");
    await page.evaluate("window.requests[2].resolve({ok:false,status:403})");
    await suggestions.getByText("Your admin session has expired. Sign in again to search.", { exact: true }).last().waitFor();
    await suggestions.getByRole("button", { name: "Retry" }).click();
    assert.equal(await input.evaluate(node => node === document.activeElement), true);
    await page.waitForFunction("window.requests.length===4");
    await page.evaluate("window.requests[3].resolve({ok:false,status:503})");
    await suggestions.getByText("Search is temporarily unavailable. Try again.", { exact: true }).last().waitFor();

    await input.fill("no match");
    await page.waitForFunction("window.requests.length===5");
    await page.evaluate("window.requests[4].resolve({ok:true,json:async()=>({pages:[],users:[],searches:[],providers:[]})})");
    await suggestions.getByText(/No matches for “no match”/).waitFor();
    await input.press("Escape");
    await suggestions.waitFor({ state: "hidden" });

    await trigger.click();
    await input.fill("current");
    await page.waitForFunction("window.requests.length===6");
    await page.evaluate(`window.requests[5].resolve({ok:true,json:async()=>(${JSON.stringify(matches)})})`);
    await platforms.waitFor();
    await input.press("ArrowDown");
    assert.equal(await platforms.evaluate(node => node === document.activeElement), true);
    await platforms.press("Enter");
    await suggestions.waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate("window.fixtureNavigation"), ["/admin/platform-health"]);
    assert.equal(await page.evaluate("sessionStorage.getItem('admin-search-recent:owner')"), '["current","Owner recent"]');

    await trigger.click();
    await suggestions.getByRole("button", { name: "current", exact: true }).click();
    await page.waitForFunction("window.requests.length===7");
    await page.evaluate(`window.requests[6].resolve({ok:true,json:async()=>(${JSON.stringify(matches)})})`);
    await attribution.click();
    await suggestions.waitFor({ state: "hidden" });
    assert.deepEqual(await page.evaluate("window.fixtureNavigation"), ["/admin/platform-health", "/admin/providers?view=attribution"]);
    assert.equal(await page.evaluate("window.requests.length"), 7);
  }, 375);
});
