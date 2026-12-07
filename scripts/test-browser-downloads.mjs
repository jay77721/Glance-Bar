import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import {
  chmod,
  mkdtemp,
  mkdir,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { createFirefoxFixture } from "./fixtures/firefox-downloads.mjs";

const firefox = process.argv[2] === "--firefox";
const mac = process.platform === "darwin";
const disposableMac =
  process.env.RUNNER_ENVIRONMENT === "github-hosted" ||
  process.env.GLANCE_DISPOSABLE_MAC_ACCOUNT === "1";
if (mac && !disposableMac) {
  throw new Error(
    "Use the hosted Mac workflow or a disposable account marked GLANCE_DISPOSABLE_MAC_ACCOUNT=1",
  );
}
const prefix = mac ? `glance-test-${randomUUID()}` : "private";

// The browser and native reader share only a test-owned download directory.
// Browser filenames, URLs, GUIDs and paths can never appear in native output.
const root = await mkdtemp(join(tmpdir(), "glance-browser-downloads-"));
const config = join(root, "config");
let target = join(root, "Custom downloads");
let createdMacFolder = false;
const streams = new Map();
const block = Buffer.alloc(256 * 1024);
const server = createServer((request, response) => {
  const id = request.url.slice(1);
  const start = /^start-(first|second|recovery)$/.exec(id);
  if (start) {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(
      `<a href="/${start[1]}" download>Save</a><script>setTimeout(() => document.querySelector("a").click(), 400)</script>`,
    );
    return;
  }
  if (!["first", "second", "recovery"].includes(id)) {
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(
      '<a href="/first">first</a><a href="/second">second</a><a href="/recovery">recovery</a>',
    );
    return;
  }
  response.writeHead(200, {
    "Content-Disposition": `attachment; filename="${prefix}-${id}.bin"`,
    "Content-Length": block.length * 2,
    "Content-Type": "application/octet-stream",
  });
  response.write(block);
  streams.set(id, response);
});
let browser;
let native;
try {
  await mkdir(config);
  if (mac) {
    // Use a second public Foundation call to choose the browsers' destination.
    // The Rust reader independently discovers the user-domain Downloads folder.
    const { stdout } = await promisify(execFile)(
      "swift",
      [
        "-e",
        "import Foundation; print(FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0].path)",
      ],
      { timeout: 60_000 },
    );
    target = stdout.trim();
    assert.ok(
      isAbsolute(target) && target !== "/",
      "Foundation did not return a downloads directory",
    );
    try {
      await mkdir(target);
      createdMacFolder = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    console.log(
      "Browsers will write UUID-scoped fixtures in the disposable account's Foundation Downloads directory.",
    );
  } else {
    await mkdir(target);
  }
  // An unrelated marker in the conventional directory must not be counted.
  const home = join(root, "home");
  await mkdir(join(home, "Downloads"), { recursive: true });
  await writeFile(join(home, "Downloads", "decoy.crdownload"), "");
  const settings = join(config, "user-dirs.dirs");
  await writeFile(settings, `XDG_DOWNLOAD_DIR="${target}"\n`);
  const { stdout } = await promisify(execFile)(
    "cargo",
    [
      "test",
      "--locked",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--lib",
      "--features",
      mac ? "macos-downloads-validation" : "linux-downloads-validation",
      "--no-run",
      "--message-format=json",
    ],
    { timeout: 600_000, maxBuffer: 16 * 1024 * 1024 },
  );
  const test = stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find(
      (result) =>
        result.reason === "compiler-artifact" &&
        result.target?.name === "app_lib" &&
        result.profile?.test &&
        result.executable,
    );
  assert.ok(test, "Cargo did not emit the native test executable");
  const environment = {
    ...process.env,
    HOME: mac ? process.env.HOME : home,
    XDG_CONFIG_HOME: config,
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_RUNTIME_DIR: join(root, "runtime"),
    GLANCE_DOWNLOAD_TEST_CONFIG: config,
    ...(mac ? { GLANCE_DISPOSABLE_MAC_ACCOUNT: "1" } : {}),
  };
  await mkdir(environment.XDG_RUNTIME_DIR, { mode: 0o700 });
  native = spawn(
    test.executable,
    ["monitoring::downloads::tests::browser_observations", "--exact", "--ignored", "--nocapture"],
    { env: environment, stdio: ["pipe", "pipe", "inherit"] },
  );
  const lines = createInterface({ input: native.stdout })[Symbol.asyncIterator]();
  async function read(prefix, timeoutMs) {
    let timer;
    try {
      return await Promise.race([
        (async () => {
          for (;;) {
            const { value, done } = await lines.next();
            if (done) throw new Error("Native reader exited before reporting its observation");
            if (value.includes(prefix)) return value.slice(value.indexOf(prefix) + prefix.length);
          }
        })(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Native reader timed out")), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  await read("DOWNLOAD_TEST_READY", 10_000);
  async function expect(status, active, code = "available", command = "next") {
    let observation;
    const deadline = Date.now() + (firefox ? 60_000 : 12_000);
    do {
      native.stdin.write(`${command}\n`);
      observation = JSON.parse(await read("DOWNLOAD_OBSERVATION ", 3_000));
      assert.deepEqual(Object.keys(observation).sort(), [
        "activeDownloads",
        "checkedAt",
        "code",
        "controllable",
        "progress",
        "progressAccuracy",
        "status",
      ]);
      assert.equal(observation.controllable, false);
      assert.equal(observation.progress, null);
      assert.equal(observation.progressAccuracy, "none");
      if (
        observation.status === status &&
        observation.activeDownloads === active &&
        observation.code === code
      ) {
        if (command === "next" && mac && process.env.GLANCE_MAC_CARD_OBSERVER) {
          const card =
            status === "active"
              ? active === 2
                ? "two"
                : "one"
              : status === "ended_unknown"
                ? "ended"
                : status === "idle"
                  ? "resident"
                  : undefined;
          assert.ok(card, "Unexpected state for the installed Mac card");
          const { stdout } = await promisify(execFile)(
            process.env.GLANCE_MAC_CARD_OBSERVER,
            [process.env.GLANCE_MAC_INSTALLED_PID, process.env.GLANCE_MAC_INSTALLED_BUNDLE, card],
            { timeout: 35_000 },
          );
          console.log(stdout.trim());
        }
        console.log(`${command}: ${status} (${active}), ${code}`);
        return;
      }
      await delay(100);
    } while (Date.now() < deadline);
    throw new Error(
      `Expected ${status} (${active}), ${code}; observed ${JSON.stringify(observation)}`,
    );
  }

  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const origin = `http://127.0.0.1:${server.address().port}`;
  let start;
  if (firefox) {
    browser = await createFirefoxFixture({ root, target, origin, environment });
    start = browser.start;
  } else {
    browser = await chromium.launch({
      env: environment,
      executablePath: process.env.GLANCE_CHROMIUM || undefined,
    });
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(origin);
    const session = await browser.newBrowserCDPSession();
    const { browserContextId } = (
      await (await context.newCDPSession(page)).send("Target.getTargetInfo")
    ).targetInfo;
    await session.send("Browser.setDownloadBehavior", {
      behavior: "allow",
      browserContextId,
      downloadPath: target,
      eventsEnabled: true,
    });
    console.log(`Testing Chromium ${browser.version()} on a loopback server`);
    start = async (id) => {
      const started = page.waitForEvent("download", { timeout: 8_000 });
      await page.getByRole("link", { name: id }).click();
      return started;
    };
  }
  await expect("idle", 0);
  await start("first");
  await expect("active", 1);
  const second = await start("second");
  await expect("active", 2);
  const extension = firefox ? ".part" : ".crdownload";
  const markers = (await readdir(target, { withFileTypes: true })).filter(
    (entry) => entry.isFile() && entry.name.toLowerCase().endsWith(extension),
  );
  assert.equal(
    markers.length,
    2,
    "Expected two live markers from the browser's actual download manager",
  );
  console.log(`Browser created two ${extension} markers in the selected directory.`);
  await expect("active", 2, "available", "snapshot");
  streams.get("first").end(block);
  await expect("active", 1);
  if (firefox) streams.get("second").end(block);
  else await second.cancel();
  await expect("ended_unknown", 0);
  await expect("idle", 0);
  if (!mac && process.getuid() !== 0) {
    await chmod(target, 0);
    try {
      await expect("error", 0, "permission-denied");
    } finally {
      await chmod(target, 0o700);
    }
    await expect("idle", 0);
  }
  if (!mac) {
    await rename(target, join(root, "previous"));
    await expect("error", 0, "error");
    await mkdir(target);
    await expect("idle", 0);
  }
  await start("recovery");
  await expect("active", 1);
  streams.get("recovery").end(block);
  await expect("ended_unknown", 0);
  if (mac && process.env.GLANCE_MAC_CARD_OBSERVER) await expect("idle", 0);
  // The fully written file is independent ground truth for successful completion.
  // Even in this case the directory observer must report an unknown outcome.
  assert.equal((await stat(join(target, `${prefix}-recovery.bin`))).size, block.length * 2);
  if (!mac) {
    await writeFile(settings, 'XDG_DOWNLOAD_DIR="$HOME/"\n');
    await expect("idle", 0, "unsupported");
  }
  native.stdin.end("quit\n");
  assert.equal(await new Promise((resolve) => native.once("exit", resolve)), 0);
} finally {
  if (native?.exitCode === null) native.kill();
  await browser?.close();
  server.closeAllConnections();
  server.close();
  if (mac) {
    // Leave any unrelated and browser-generated temporary files alone.
    for (const id of ["first", "second", "recovery"]) {
      await rm(join(target, `${prefix}-${id}.bin`), { force: true });
    }
    if (createdMacFolder)
      await rmdir(target).catch((err) => {
        if (err.code !== "ENOTEMPTY") throw err;
      });
  }
  await rm(root, { recursive: true, force: true });
}
