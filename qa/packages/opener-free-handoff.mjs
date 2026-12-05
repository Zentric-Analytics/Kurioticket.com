import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createJiti } from "jiti";
import { chromium } from "playwright";

// This fixture uses the real transfer client and handler with controlled
// inventory and identity. It only listens on localhost and never contacts a provider.
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { createPackageHandoffTransferHandler } = jiti("../../src/lib/deals/packageHandoffTransfer.ts");
const { transferPackageHandoff } = jiti("../../src/lib/deals/guidedPackageSearchClient.ts");
const { issueResultHandoffAuthorization } = jiti("../../src/services/resultHandoffAuthorization.ts");
const { getPublicEnvironment } = jiti("../../src/lib/stagingSafety.ts");

const id = "flight-browser-fixture";
const expiresAt = Date.now() + 120_000;
const binding = {
  requestId: randomUUID(), bindingId: randomUUID(), originProduct: "flight", userId: null, sessionId: randomUUID(),
  transport: "web", environment: getPublicEnvironment(), expiresAt: Date.now() - 1,
  packageComponent: { parentRequestId: randomUUID(), stage: "flight" },
};
const consumed = new Set();
const navigationHeaders = [];
const handleTransfer = createPackageHandoffTransferHandler({
  selectedResult: async (product, target) => product === "flight" && target === id ? { binding, scope: "search", expiresAt } : undefined,
  identity: async () => null,
  consume: async digest => {
    if (consumed.has(digest)) return false;
    consumed.add(digest);
    return true;
  },
});

let origin;
let authorization;
const server = createServer(async (request, response) => {
  try {
    if (request.url === "/api/packages/handoff-transfer") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      navigationHeaders.push({ origin: request.headers.origin, site: request.headers["sec-fetch-site"], referer: request.headers.referer });
      const transferred = await handleTransfer(new Request(origin + request.url, {
        method: "POST", headers: request.headers, body: Buffer.concat(chunks),
      }));
      response.writeHead(transferred.status, Object.fromEntries(transferred.headers));
      response.end(Buffer.from(await transferred.arrayBuffer()));
      return;
    }
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    if (request.url.startsWith("/redirect?")) response.end("<title>Fixture redirect</title>");
    else response.end(`<button id="open">Continue to provider</button><script>
      document.querySelector("#open").onclick = () => (${transferPackageHandoff.toString()})("flight", ${JSON.stringify(id)}, "/redirect", ${JSON.stringify(authorization)});
    </script>`);
  } catch (error) {
    response.statusCode = 500;
    response.end(String(error));
  }
});

await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  origin = `http://127.0.0.1:${server.address().port}`;
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE = "issue";
  process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_SECRET = "isolated-browser-package-result-handoff-signing-key";
  authorization = issueResultHandoffAuthorization(binding, "search", expiresAt, new Request(origin, {
    headers: { "sec-fetch-site": "same-origin", "x-kt-result-handoff-protocol": "v2" },
  })).resultHandoffAuthorization;
  assert.ok(authorization);
  delete process.env.TRAVEL_RESULT_HANDOFF_AUTHORIZATION_MODE;
  browser = await chromium.launch({ executablePath: process.env.PACKAGE_QA_CHROMIUM, headless: true });
  for (const [width, height] of [[1366, 820], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 500, isMobile: width < 500 });
    const source = await context.newPage();
    await source.goto(origin);
    await source.evaluate(() => sessionStorage.setItem("source-private-fixture", "must not transfer"));
    const [destination] = await Promise.all([context.waitForEvent("page"), source.locator("#open").click()]);
    await destination.waitForURL(`**/redirect?id=${id}&type=flight`);
    const state = await destination.evaluate(() => ({
      opener: Boolean(window.opener), source: sessionStorage.getItem("source-private-fixture"),
      transfer: JSON.parse(sessionStorage.getItem("kt:handoff-transfer:v2") ?? "null"),
    }));
    assert.equal(state.opener, false);
    assert.equal(state.source, null);
    assert.deepEqual(state.transfer, { product: "flight", resultIds: [id], resultHandoffAuthorization: authorization, resultHandoffAuthorizationExpiresAt: expiresAt });
    assert.equal(destination.url().includes(authorization), false);
    process.stdout.write(`Package transfer passed at ${width} × ${height}\n`);
    await context.close();
  }
  assert.equal(consumed.size, 2);
  assert.ok(navigationHeaders.every(item => item.origin === "null" && item.site === "same-origin" && item.referer === undefined));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
