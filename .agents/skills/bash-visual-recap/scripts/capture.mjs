import { spawn } from "node:child_process"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { setTimeout as delay } from "node:timers/promises"

const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

function parseArgs(argv) {
  const args = {
    baseUrl: "http://localhost:3099",
    outDir: "",
    configPath: "",
    port: 9229,
    chromePath: process.env.CHROME_PATH || DEFAULT_CHROME,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]
    const next = argv[i + 1]
    if (flag === "--base-url" && next) {
      args.baseUrl = next.replace(/\/+$/, "")
      i += 1
    } else if (flag === "--out-dir" && next) {
      args.outDir = resolve(next)
      i += 1
    } else if (flag === "--config" && next) {
      args.configPath = resolve(next)
      i += 1
    } else if (flag === "--port" && next) {
      args.port = Number(next)
      i += 1
    } else if (flag === "--chrome" && next) {
      args.chromePath = next
      i += 1
    }
  }
  if (!args.outDir || !args.configPath) {
    throw new Error(
      "Usage: node capture.mjs --base-url <url> --out-dir <dir> --config <shots.json> [--port 9229] [--chrome <path>]"
    )
  }
  return args
}

async function waitForDebugger(port) {
  for (let i = 0; i < 50; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`)
      if (response.ok) {
        const targets = await response.json()
        const page = targets.find((target) => target.type === "page")
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl
      }
    } catch {
      // Chrome DevTools endpoint is still starting up.
    }
    await delay(200)
  }
  throw new Error(`Timed out waiting for Chrome DevTools on port ${port}`)
}

class CdpClient {
  constructor(socket) {
    this.socket = socket
    this.nextId = 0
    this.pending = new Map()
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data))
      if (message.id && this.pending.has(message.id)) {
        const { resolve: done, reject: fail } = this.pending.get(message.id)
        this.pending.delete(message.id)
        if (message.error) fail(new Error(message.error.message))
        else done(message.result)
      }
    })
  }

  send(method, params = {}) {
    const id = ++this.nextId
    return new Promise((done, fail) => {
      this.pending.set(id, { resolve: done, reject: fail })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }
}

async function setViewport(cdp, viewport = {}) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width ?? 1280,
    height: viewport.height ?? 900,
    deviceScaleFactor: viewport.scale ?? 2,
    mobile: viewport.mobile ?? false,
  })
}

async function navigateAndWait(cdp, url, { waitForText, waitForSelector }) {
  await cdp.send("Page.navigate", { url })
  for (let i = 0; i < 60; i += 1) {
    await delay(250)
    const result = await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        if (document.readyState !== "complete") return false;
        const text = ${JSON.stringify(waitForText ?? null)};
        if (text && !(document.body.textContent || "").includes(text)) return false;
        const selector = ${JSON.stringify(waitForSelector ?? null)};
        if (selector && !document.querySelector(selector)) return false;
        return true;
      })()`,
      returnByValue: true,
    })
    if (result.result?.value) break
  }
  await cdp.send("Runtime.evaluate", {
    expression:
      "document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))",
    awaitPromise: true,
  })
  await delay(300)
}

async function runAction(cdp, action) {
  if (typeof action.waitMs === "number") {
    await delay(action.waitMs)
    return
  }
  if (typeof action.scrollTo === "number") {
    await cdp.send("Runtime.evaluate", {
      expression: `window.scrollTo(0, ${action.scrollTo})`,
    })
    await delay(250)
    return
  }
  if (action.clickSelector) {
    const result = await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const el = document.querySelector(${JSON.stringify(action.clickSelector)});
        if (!el) return false;
        el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        el.click();
        return true;
      })()`,
      returnByValue: true,
    })
    if (!result.result?.value) throw new Error(`Selector not found: ${action.clickSelector}`)
    await delay(action.afterMs ?? 600)
    return
  }
  if (action.clickText) {
    const result = await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const scope = ${JSON.stringify(action.scope ?? null)};
        const root = scope ? document.querySelector(scope) : document.body;
        if (!root) return false;
        const exact = ${JSON.stringify(action.exact ?? true)};
        const target = ${JSON.stringify(action.clickText)};
        const candidates = [...root.querySelectorAll('button, [role="tab"], summary, a')];
        const match = candidates.find((el) => {
          const text = (el.textContent || "").trim();
          return exact ? text === target : text.includes(target);
        });
        if (!match) return false;
        match.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        match.click();
        return true;
      })()`,
      returnByValue: true,
    })
    if (!result.result?.value) throw new Error(`Interactive element not found: ${action.clickText}`)
    await delay(action.afterMs ?? 600)
  }
}

async function captureShot(cdp, outDir, shot) {
  let clip
  if (shot.fullPage) {
    const metrics = await cdp.send("Page.getLayoutMetrics")
    const { width, height } = metrics.cssContentSize
    const maxHeight = shot.maxHeight ?? 4200
    clip = { x: 0, y: 0, width, height: Math.min(height, maxHeight), scale: 1 }
  }
  const { data } = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: Boolean(shot.fullPage),
    ...(clip ? { clip } : {}),
  })
  const outputPath = join(outDir, shot.out)
  writeFileSync(outputPath, Buffer.from(data, "base64"))
  console.log(`Saved ${outputPath}`)
}

async function main() {
  const { baseUrl, outDir, configPath, port, chromePath } = parseArgs(process.argv.slice(2))
  const shots = JSON.parse(readFileSync(configPath, "utf8"))
  if (!Array.isArray(shots) || shots.length === 0) {
    throw new Error("Shot manifest must be a non-empty JSON array.")
  }

  mkdirSync(outDir, { recursive: true })
  const profileDir = join(tmpdir(), `bash-visual-recap-${process.pid}`)

  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "--window-size=1280,900",
      "about:blank",
    ],
    { stdio: "ignore" }
  )

  try {
    const wsUrl = await waitForDebugger(port)
    const socket = new WebSocket(wsUrl)
    await new Promise((done, fail) => {
      socket.addEventListener("open", done, { once: true })
      socket.addEventListener("error", fail, { once: true })
    })
    const cdp = new CdpClient(socket)
    await cdp.send("Page.enable")
    await cdp.send("Runtime.enable")

    for (const shot of shots) {
      await setViewport(cdp, shot.viewport)
      const targetUrl = shot.url.startsWith("http") ? shot.url : `${baseUrl}${shot.url}`
      await navigateAndWait(cdp, targetUrl, shot)
      for (const action of shot.actions ?? []) {
        await runAction(cdp, action)
      }
      await captureShot(cdp, outDir, shot)
    }

    socket.close()
  } finally {
    chrome.kill("SIGKILL")
    rmSync(profileDir, { recursive: true, force: true })
  }
}

await main()
