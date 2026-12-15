import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createElectronMainScript } from "../src/engines/electron/main-template.mjs";

test("createElectronMainScript generates valid JavaScript for static and URL modes", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-tpl-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));

  const staticScript = createElectronMainScript({
    allowInsecureHttps: false,
    appId: "com.example.staticapp",
    externalLinks: "browser",
    fullscreen: false,
    kiosk: false,
    linux: { gpu: "swiftshader", noSandbox: true },
    mode: "static",
    port: 45123,
    showMenu: false,
    spa: true,
    title: "Static App",
    window: {
      backgroundColor: "#0b1220",
      height: 900,
      minHeight: 720,
      minWidth: 1024,
      width: 1440,
    },
  });

  const staticFile = path.join(dir, "static-main.cjs");
  writeFileSync(staticFile, staticScript);
  const checkStatic = spawnSync(process.execPath, ["--check", staticFile], {
    encoding: "utf8",
  });
  assert.equal(checkStatic.status, 0, checkStatic.stderr);
  assert.match(staticScript, /enable-unsafe-swiftshader/);
  assert.match(staticScript, /no-sandbox/);
  assert.match(staticScript, /45123/);

  const urlScript = createElectronMainScript({
    allowInsecureHttps: true,
    appId: "com.example.urlapp",
    externalLinks: "window",
    fullscreen: true,
    kiosk: false,
    linux: { gpu: "disable", noSandbox: false },
    mode: "url",
    showMenu: true,
    spa: false,
    title: "URL App",
    url: "https://app.example.com/",
    window: {
      backgroundColor: "#ffffff",
      height: 800,
      width: 1280,
    },
  });

  const urlFile = path.join(dir, "url-main.cjs");
  writeFileSync(urlFile, urlScript);
  const checkUrl = spawnSync(process.execPath, ["--check", urlFile], {
    encoding: "utf8",
  });
  assert.equal(checkUrl.status, 0, checkUrl.stderr);
  assert.match(urlScript, /https:\/\/app\.example\.com\//);
  assert.match(urlScript, /certificate-error/);
});