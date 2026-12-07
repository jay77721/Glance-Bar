// geckodriver launches the runner's stock Firefox with a new temporary profile.
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { createInterface } from "node:readline";

export async function startFirefoxDownloads({ root, directory, url, headless }) {
  const executable = process.env.GECKOWEBDRIVER
    ? path.join(process.env.GECKOWEBDRIVER, "geckodriver.exe") : "geckodriver";
  const driver = spawn(executable, ["--host", "127.0.0.1", "--port", "0", "--profile-root", root], {
    stdio: ["ignore", "pipe", "inherit"], windowsHide: true,
  });
  const lines = createInterface({ input: driver.stdout });
  let endpoint;
  let session;
  async function request(method, route, body) {
    const response = await fetch(endpoint + route, {
      method, headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(55000),
    });
    const { value } = await response.json();
    if (!response.ok) throw new Error(`Firefox WebDriver ${route}: ${value?.error ?? response.status}`);
    return value;
  }
  async function close() {
    try {
      if (session) await request("DELETE", session);
    } finally {
      if (driver.pid && driver.exitCode === null && driver.signalCode === null) {
        const exited = once(driver, "exit");
        driver.kill();
        await exited;
      }
      lines.close();
    }
  }
  try {
    endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("geckodriver did not publish a local port")), 15000);
      driver.once("error", err => { clearTimeout(timer); reject(err); });
      driver.once("exit", () => { clearTimeout(timer); reject(new Error("geckodriver exited")); });
      lines.on("line", line => {
        const port = line.match(/Listening on 127\.0\.0\.1:(\d+)/)?.[1];
        if (port) { clearTimeout(timer); resolve(`http://127.0.0.1:${port}`); }
      });
    });
    const created = await request("POST", "/session", {
      capabilities: { alwaysMatch: {
        browserName: "firefox",
        "moz:firefoxOptions": {
          ...(process.env.GLANCE_FIREFOX ? { binary: process.env.GLANCE_FIREFOX } : {}),
          args: headless ? ["-headless"] : [],
          prefs: {
            "browser.download.folderList": 2,
            "browser.download.dir": directory,
            "browser.download.useDownloadDir": true,
            "browser.download.always_ask_before_handling_new_types": false,
            "browser.helperApps.neverAsk.saveToDisk": "text/plain,application/octet-stream",
          },
        },
      } },
    });
    session = `/session/${created.sessionId}`;
    await request("POST", session + "/url", { url });
    for (const name of ["Download 1", "Download 2"]) {
      const link = await request("POST", session + "/element", { using: "link text", value: name });
      const id = link["element-6066-11e4-a52e-4f735466cecf"];
      await request("POST", session + `/element/${id}/click`, {});
    }
    return { version: created.capabilities.browserVersion, close };
  } catch (error) {
    await close();
    throw error;
  }
}
