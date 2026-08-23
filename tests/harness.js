"use strict";

/* Shared headless-Chrome harness for the real-entrypoint browser regressions.
   Every test drives the actual page over the DevTools protocol from a clean
   profile: no application state is manufactured, and files are handed to the
   real <input type="file"> so parsing, grouping, decoding, and routing are all
   exercised together. */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function stop(child){
  if (!child || child.exitCode !== null) return;
  await new Promise(resolve => {
    const force = setTimeout(() => child.kill("SIGKILL"), 2000);
    child.once("exit", () => { clearTimeout(force); resolve(); });
    child.kill("SIGTERM");
  });
}

function devtoolsUrl(chrome){
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error(`Chrome DevTools endpoint timed out: ${buffer}`)), 15000);
    chrome.stderr.on("data", chunk => {
      buffer += chunk;
      const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match){ clearTimeout(timer); resolve(match[1]); }
    });
    chrome.once("exit", code => reject(new Error(`Chrome exited before DevTools was ready (${code})`)));
  });
}

function cdp(wsUrl){
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const job = pending.get(message.id);
    if (!job) return;
    pending.delete(message.id);
    if (message.error) job.reject(new Error(message.error.message));
    else job.resolve(message.result);
  };
  const ready = new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("Chrome DevTools websocket failed"));
  });
  return {
    ready,
    close: () => ws.close(),
    send(method, params = {}, sessionId) {
      const id = nextId++;
      const message = { id, method, params };
      if (sessionId) message.sessionId = sessionId;
      ws.send(JSON.stringify(message));
      return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    }
  };
}

/* Start a static server plus a headless Chrome on a clean profile and attach to
   the page target. Returns the evaluation helpers the tests actually use. */
async function launch({ port = 8137, hash = "#viewer", windowSize = null } = {}){
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "meridian-chrome-"));
  const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"]
  });
  const chrome = spawn("google-chrome", [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--remote-allow-origins=*",
    ...(windowSize ? [`--window-size=${windowSize}`] : []),
    `http://127.0.0.1:${port}/${hash}`
  ], { stdio: ["ignore", "ignore", "pipe"] });

  const dispose = async () => {
    await Promise.all([stop(chrome), stop(server)]);
    // Chrome can still be writing profile files as its process exits, which
    // surfaces as ENOTEMPTY on the directory. A leftover temp profile is not a
    // test failure — never let cleanup mask or invent one.
    try {
      fs.rmSync(profile, { recursive:true, force:true, maxRetries:5, retryDelay:150 });
    } catch (error) {
      console.warn(`Left a temporary Chrome profile behind (${error.code}): ${profile}`);
    }
  };

  try {
    const endpoint = devtoolsUrl(chrome);
    await delay(300);
    const browser = cdp(await endpoint);
    await browser.ready;
    const { targetInfos } = await browser.send("Target.getTargets");
    const page = targetInfos.find(target => target.type === "page");
    assert(page, "Chrome did not create a page target");
    const { sessionId } = await browser.send("Target.attachToTarget", { targetId:page.targetId, flatten:true });
    await browser.send("Runtime.enable", {}, sessionId);
    await delay(700);

    const evaluate = async (expression, awaitPromise = false) => {
      const result = await browser.send("Runtime.evaluate", {
        expression,
        awaitPromise,
        returnByValue:true
      }, sessionId);
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || "Page evaluation failed");
      return result.result.value;
    };

    // Set actual files on the real input rather than manufacturing application
    // state, so the parser, grouping, decoder, volume construction, routing, and
    // initial renderer are validated together from a clean browser profile.
    const setFiles = async (selector, files) => {
      const { root: documentRoot } = await browser.send("DOM.getDocument", {}, sessionId);
      const { nodeId } = await browser.send("DOM.querySelector", {
        nodeId: documentRoot.nodeId,
        selector
      }, sessionId);
      assert(nodeId, `the ${selector} file input should exist`);
      await browser.send("DOM.setFileInputFiles", { files, nodeId }, sessionId);
    };

    return {
      evaluate,
      setFiles,
      send: (method, params, extra = sessionId) => browser.send(method, params, extra),
      sessionId,
      close: () => browser.close(),
      dispose: async () => { browser.close(); await dispose(); }
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}

module.exports = { launch, delay, stop, root };
