import { execFile, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

// A stock Firefox runs each transfer in a test-owned profile. Its normal
// download manager creates the .part marker; automation never writes one.
export async function createFirefoxFixture({ root, target, origin, environment }) {
  const executable = process.env.GLANCE_FIREFOX || "firefox";
  const { stdout } = await promisify(execFile)(executable, ["--version"], { timeout: 10_000 });
  console.log(`Testing ${stdout.trim()} on a loopback server`);
  const preferences = {
    "browser.download.folderList": 2,
    "browser.download.dir": target,
    "browser.download.useDownloadDir": true,
    "browser.download.always_ask_before_handling_new_types": false,
    "browser.helperApps.neverAsk.saveToDisk": "application/octet-stream",
    "browser.shell.checkDefaultBrowser": false,
    "network.proxy.type": 0,
    "browser.aboutwelcome.enabled": false,
    "dom.security.https_first": false,
    "datareporting.policy.dataSubmissionPolicyBypassNotification": true,
    "browser.startup.page": 0,
    "browser.startup.homepage_override.mstone": "ignore",
  };
  const profiles = [];
  return {
    async start(id) {
      const profile = join(root, `firefox-${id}`);
      await mkdir(profile);
      const settings = Object.entries(preferences)
        .map(([key, value]) => `user_pref(${JSON.stringify(key)}, ${JSON.stringify(value)});`)
        .join("\n");
      await writeFile(join(profile, "user.js"), settings);
      const child = spawn(
        executable,
        ["--headless", "--no-remote", "--profile", profile, "-new-window", `${origin}/start-${id}`],
        { env: environment, stdio: "ignore", detached: true },
      );
      profiles.push(child);
      await new Promise((resolve, reject) => child.once("spawn", resolve).once("error", reject));
    },
    async close() {
      await Promise.all(
        profiles.map((child) => {
          if (!child.pid || child.exitCode !== null || child.signalCode) return;
          return new Promise((resolve) => {
            const timer = setTimeout(() => process.kill(-child.pid, "SIGKILL"), 5_000);
            child.once("exit", () => {
              clearTimeout(timer);
              resolve();
            });
            process.kill(-child.pid, "SIGTERM");
          });
        }),
      );
    },
  };
}
