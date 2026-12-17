import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createElectronMainScript } from "../src/engines/electron/main-template.mjs";

test("createElectronMainScript generates valid JavaScript with 1080P adaptive, theme-color, and Linux auto GPU", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-tpl-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));

  const staticScript = createElectronMainScript({
    allowInsecureHttps: false,
    appId: "com.example.staticapp",
    externalLinks: "browser",
    fullscreen: false,
    kiosk: false,
    linux: { gpu: "auto", noSandbox: false },
    mode: "static",
    port: 45123,
    showMenu: false,
    spa: true,
    title: "Static App",
    window: {
      backgroundColor: null,
      backgroundExplicit: false,
      darkBackgroundColor: "#141413",
      height: 1080,
      heightExplicit: false,
      lightBackgroundColor: "#f7f7f5",
      minHeight: 600,
      minHeightExplicit: false,
      minWidth: 800,
      minWidthExplicit: false,
      width: 1920,
      widthExplicit: false,
    },
  });

  const staticFile = path.join(dir, "static-main.cjs");
  writeFileSync(staticFile, staticScript);
  const checkStatic = spawnSync(process.execPath, ["--check", staticFile], {
    encoding: "utf8",
  });
  assert.equal(checkStatic.status, 0, checkStatic.stderr);
  assert.match(staticScript, /screen\.getPrimaryDisplay\(\)\.workArea/);
  assert.match(staticScript, /nativeTheme\.shouldUseDarkColors/);
  assert.match(staticScript, /hasAccessibleRenderNode/);
  assert.match(staticScript, /hasBundledSwiftShader/);
  assert.match(staticScript, /process\.getuid\(\) === 0/);
  assert.match(staticScript, /#f7f7f5/);
  assert.match(staticScript, /#141413/);
  assert.match(staticScript, /45123/);

  const urlScript = createElectronMainScript({
    allowInsecureHttps: true,
    appId: "com.example.urlapp",
    externalLinks: "window",
    fullscreen: true,
    kiosk: false,
    linux: { gpu: "disable", noSandbox: true },
    mode: "url",
    showMenu: true,
    spa: false,
    title: "URL App",
    url: "https://app.example.com/",
    window: {
      backgroundColor: "#0b1220",
      backgroundExplicit: true,
      height: 900,
      heightExplicit: true,
      width: 1440,
      widthExplicit: true,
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
  assert.match(urlScript, /#0b1220/);
});