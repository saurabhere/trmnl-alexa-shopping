// Screenshot preview sheets in headless Chrome over DevTools, in real time, so
// the framework's terminalize step (Overflow, Clamp, adaptive images) runs.
//
//   node preview/shoot.mjs http://localhost:8790 sheet-error-password-og [...]  ->  preview/out/<name>.png

import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [base, ...names] = process.argv.slice(2);
const outDir = fileURLToPath(new URL("./out/", import.meta.url));
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const port = 9333;
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "shoot-"))}`, "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    target = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).then((t) => t.find((x) => x.type === "page")).catch(() => null);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m.result); });
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });

  for (const name of names) {
    await send("Emulation.setDeviceMetricsOverride", { width: 2400, height: 1200, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: `${base}/${name}.html` });
    await sleep(3500);
    const { width, height } = await send("Runtime.evaluate", { expression: "JSON.stringify({width: document.querySelector('.gx-wrap').scrollWidth + 48, height: document.documentElement.scrollHeight})", returnByValue: true })
      .then((r) => JSON.parse(r.result.value));
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(800);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${outDir}${name}.png`, Buffer.from(shot.data, "base64"));
    console.log(`${outDir}${name}.png`);
  }
  ws.close();
} finally {
  chrome.kill();
}
