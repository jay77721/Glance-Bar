// Play real audio in two independently installed browsers. Only the browser profiles use Playwright.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";

const [productId, observer, candidateCommit, installerSha256] = process.argv.slice(2);
const selfTest = productId === "--self-test";
if (!selfTest) { assert.equal(process.platform, "win32"); assert.match(productId, /^\d+$/); }
const temporary = await mkdtemp(path.join(tmpdir(), "glance-media-"));
const players = new Map();
const observations = [];

// A quiet, audible six-second PCM track. Looping keeps each browser alive through the UI checks.
const rate = 16000;
const samples = rate * 6;
const wav = Buffer.alloc(44 + samples * 2);
wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(samples * 2, 40);
for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(2000 * Math.sin(i * 2 * Math.PI * 220 / rate)), 44 + i * 2);
const server = createServer((req, res) => {
  if (req.url === "/tone.wav") {
    res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": wav.length });
    res.end(wav);
    return;
  }
  const label = { "/chrome": "A", "/msedge": "B" }[req.url];
  if (!label) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><title>Media fixture ${label}</title><audio src="/tone.wav" loop></audio>
<button id="play">Play track</button><button id="pause">Pause track</button><script>
const audio = document.querySelector('audio');
document.querySelector('#play').onclick = () => audio.play();
document.querySelector('#pause').onclick = () => audio.pause();
navigator.mediaSession.metadata = new MediaMetadata({title: "Glance test track ${label}", artist: "Test artist ${label}"});
navigator.mediaSession.setActionHandler('play', () => audio.play());
navigator.mediaSession.setActionHandler('pause', () => audio.pause());
audio.onplaying = () => navigator.mediaSession.playbackState = 'playing';
audio.onpause = () => navigator.mediaSession.playbackState = 'paused';
</script>`);
});

async function startPlayer(channel) {
  const profile = path.join(temporary, channel);
  // Playwright's ordinary Chromium flags disable GlobalMediaControls. Keep stock media defaults.
  const context = await chromium.launchPersistentContext(profile, {
    ...(selfTest ? { executablePath: process.env.CHROMIUM_PATH } : { channel }),
    ignoreDefaultArgs: true,
    args: ["--remote-debugging-pipe", "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check",
      ...(selfTest ? ["--headless=new", "--no-sandbox"] : []), "about:blank"],
  });
  players.set(channel, context);
  const page = context.pages()[0] ?? await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/${channel}`);
  await play(page);
  const metadata = await page.evaluate(() => ({
    title: navigator.mediaSession.metadata.title, artist: navigator.mediaSession.metadata.artist,
  }));
  const label = channel === "chrome" ? "A" : "B";
  assert.deepEqual(metadata, { title: `Glance test track ${label}`, artist: `Test artist ${label}` });
  observations.push({ browser: channel, version: context.browser().version(), playing: true });
  console.log(`${selfTest ? "Local Chromium fixture for " : ""}${channel} ${context.browser().version()} played its labeled waveform.`);
  return page;
}

async function play(page) {
  await page.bringToFront();
  await page.getByRole("button", { name: "Play track" }).click();
  await verifyPlaying(page);
}

async function verifyPlaying(page) {
  const start = await page.locator("audio").evaluate(el => el.currentTime);
  await page.waitForFunction(previous => {
    const audio = document.querySelector("audio");
    return !audio.paused && Math.abs(audio.currentTime - previous) > 0.2;
  }, start);
}

async function observe(stage, allowed = [0]) {
  const rc = await new Promise((resolve, reject) => {
    const child = spawn("dotnet", [observer, productId, stage], { stdio: "inherit", timeout: 65000 });
    child.on("error", reject);
    child.on("exit", resolve);
  });
  assert.ok(allowed.includes(rc), `Native observer stage ${stage} exited with ${rc}`);
  observations.push({ stage, rc, utc: new Date().toISOString() });
  return rc;
}

async function closePlayer(channel) {
  await players.get(channel).close();
  players.delete(channel);
}

try {
  await new Promise((resolve, reject) => {
    server.once("error", reject); server.listen(0, "127.0.0.1", resolve);
  });
  if (!selfTest) await observe("baseline");
  const first = await startPlayer("chrome");
  if (!selfTest) await observe("first");
  if (!selfTest && await observe("pause", [0, 4]) === 0) {
    await first.waitForFunction(() => document.querySelector("audio").paused);
    const resumed = await observe("resume", [0, 4]);
    if (resumed === 0) await verifyPlaying(first);
    else await play(first);
  }
  // Windows may retain either currently playing session. Make Edge the only playing
  // browser while Chrome stays registered so the switch has an unambiguous source.
  await first.getByRole("button", { name: "Pause track" }).click();
  await first.waitForFunction(() => document.querySelector("audio").paused);
  await startPlayer("msedge");
  if (!selfTest) await observe("second");
  await closePlayer("msedge");
  await play(first);
  if (!selfTest) await observe("first");
  await closePlayer("chrome");
  if (!selfTest) {
    await observe("empty");
    await writeFile("output/windows-media-players.json", JSON.stringify({
      candidateCommit, installerSha256, result: "observed-two-sessions",
      observations, run: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    }, null, 2) + "\n");
  }
} finally {
  for (const context of players.values()) await context.close();
  server.closeAllConnections();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await rm(temporary, { recursive: true, force: true, maxRetries: 4 });
}
