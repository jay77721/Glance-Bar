import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright";

// Hold a real browser transfer until the installed bar has displayed it.
const directory = process.argv[2];
const chunk = Buffer.alloc(256 * 1024);
let transfer;
const server = createServer((request, response) => {
  if (request.url === "/fixture") {
    transfer = response;
    response.writeHead(200, {
      "Content-Disposition": 'attachment; filename="preview-transfer.bin"',
      "Content-Length": chunk.length * 2,
      "Content-Type": "application/octet-stream",
    });
    response.write(chunk);
    return;
  }
  response.end('<a href="/fixture">Download fixture</a>');
});
let browser;
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  browser = await chromium.launch({ executablePath: process.env.GLANCE_CHROMIUM || undefined });
  const context = await browser.newContext();
  const page = await context.newPage();
  const session = await browser.newBrowserCDPSession();
  const { targetInfo } = await (await context.newCDPSession(page)).send("Target.getTargetInfo");
  await session.send("Browser.setDownloadBehavior", {
    behavior: "allow",
    browserContextId: targetInfo.browserContextId,
    downloadPath: directory,
    eventsEnabled: true,
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const started = page.waitForEvent("download", { timeout: 12_000 });
  await page.getByRole("link", { name: "Download fixture" }).click();
  const download = await started;
  for await (const input of process.stdin) {
    if (input.length) break;
  }
  transfer.end(chunk);
  assert.equal(await download.failure(), null);
  assert.equal((await stat(join(directory, "preview-transfer.bin"))).size, chunk.length * 2);
  console.log("Chromium completed the loopback transfer into the private XDG Downloads folder.");
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
