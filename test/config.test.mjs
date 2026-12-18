import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  DEFAULT_DARK_BG,
  DEFAULT_ELECTRON_VERSION,
  DEFAULT_LIGHT_BG,
  DEFAULT_MIN_HEIGHT,
  DEFAULT_MIN_WIDTH,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  appIdFromUrl,
  defaultAppId,
  formatProductName,
  resolveDesktopConfig,
} from "../src/config.mjs";
import { generateDefaultPng } from "../src/icons.mjs";

function createProject(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-cfg-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

function write(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
}

test("formatProductName, defaultAppId, and appIdFromUrl derive clean identifiers", () => {
  assert.equal(formatProductName("@acme/my-web-app"), "My Web App");
  assert.equal(formatProductName("portal"), "Portal");
  assert.equal(defaultAppId("@acme/my-app"), "com.desktop.acme.my-app");
  assert.equal(appIdFromUrl("https://app.example.com/path"), "com.example.app");
  assert.match(appIdFromUrl("http://127.0.0.1:8080/"), /^com\.desktop\.host-[0-9a-f]{6}$/);
  assert.notEqual(
    appIdFromUrl("http://127.0.0.1:8000/"),
    appIdFromUrl("http://127.0.0.1:9000/"),
  );
});

test("zero-config positional URL defaults to 1080P adaptive window and derived appId", (t) => {
  const cwd = createProject(t);
  const cfg = resolveDesktopConfig({
    tauriReady: () => false,
    argv: ["https://app.example.com"],
    cwd,
    hostArch: "arm64",
    hostPlatform: "darwin",
  });

  assert.equal(cfg.command, "build");
  assert.equal(cfg.sourceMode, "url");
  assert.equal(cfg.url, "https://app.example.com");
  assert.equal(cfg.name, "app.example.com");
  assert.equal(cfg.appId, "com.example.app");
  assert.equal(cfg.engine, "electron");
  assert.equal(cfg.electronVersion, DEFAULT_ELECTRON_VERSION);
  assert.equal(cfg.window.width, DEFAULT_WINDOW_WIDTH);
  assert.equal(cfg.window.height, DEFAULT_WINDOW_HEIGHT);
  assert.equal(cfg.window.widthExplicit, false);
  assert.equal(cfg.window.heightExplicit, false);
  assert.equal(cfg.window.minWidth, DEFAULT_MIN_WIDTH);
  assert.equal(cfg.window.minHeight, DEFAULT_MIN_HEIGHT);
  assert.equal(cfg.window.backgroundExplicit, false);
  assert.equal(cfg.window.lightBackgroundColor, DEFAULT_LIGHT_BG);
  assert.equal(cfg.window.darkBackgroundColor, DEFAULT_DARK_BG);
  assert.deepEqual(cfg.targets, [{ arch: "arm64", format: "dmg", id: "macos-arm64", os: "macos" }]);
});

test("auto-detects static directories, HTML title, theme-color, and high-res icon over favicon.ico", (t) => {
  const cwd = createProject(t);
  write(
    path.join(cwd, "package.json"),
    JSON.stringify({ name: "sample-portal", version: "2.1.0" }),
  );
  write(
    path.join(cwd, ".output", "public", "index.html"),
    `<!doctype html><head>
      <title>智能分析系统</title>
      <meta name="theme-color" content="#102030">
      <link rel="icon" href="/favicon.ico">
    </head>`,
  );
  write(path.join(cwd, ".output", "public", "favicon.ico"), "ico");
  write(path.join(cwd, "public", "icon.png"), generateDefaultPng(512));

  const cfg = resolveDesktopConfig({
    argv: ["--engine", "electron"],
    cwd,
    hostArch: "x64",
    hostPlatform: "linux",
  });

  assert.equal(cfg.sourceMode, "static");
  assert.equal(cfg.staticDir, path.join(cwd, ".output", "public"));
  assert.equal(cfg.name, "Sample Portal");
  assert.equal(cfg.title, "智能分析系统");
  assert.equal(cfg.slug, "sample-portal");
  assert.equal(cfg.iconPath, path.join(cwd, "public", "icon.png"));
  assert.equal(cfg.window.lightBackgroundColor, "#102030");
  assert.equal(cfg.window.darkBackgroundColor, "#102030");
  assert.deepEqual(cfg.targets, [{ arch: "x64", format: "AppImage", id: "linux-x64", os: "linux" }]);
});

test("supports string shorthand and flat aliases in desktop config while CLI overrides all", (t) => {
  const cwd = createProject(t);
  write(
    path.join(cwd, "package.json"),
    JSON.stringify({
      name: "demo-app",
      version: "1.2.3",
      desktop: "https://shorthand.example.com",
    }),
  );

  const shorthandCfg = resolveDesktopConfig({
    argv: [],
    cwd,
    hostArch: "arm64",
    hostPlatform: "darwin",
  });
  assert.equal(shorthandCfg.sourceMode, "url");
  assert.equal(shorthandCfg.url, "https://shorthand.example.com");

  write(
    path.join(cwd, "desktop.json"),
    JSON.stringify({
      source: "./dist",
      width: 1440,
      gpu: "swiftshader",
      window: { height: 900, backgroundColor: "#0b1220" },
    }),
  );
  write(path.join(cwd, "dist", "index.html"), "<h1>ok</h1>");

  const mergedCfg = resolveDesktopConfig({
    argv: ["--config", "desktop.json", "--width", "1600", "--static", "./dist"],
    cwd,
    hostArch: "arm64",
    hostPlatform: "linux",
  });

  assert.equal(mergedCfg.sourceMode, "static");
  assert.equal(mergedCfg.window.width, 1600);
  assert.equal(mergedCfg.window.widthExplicit, true);
  assert.equal(mergedCfg.window.height, 900);
  assert.equal(mergedCfg.window.heightExplicit, true);
  assert.equal(mergedCfg.window.backgroundColor, "#0b1220");
  assert.equal(mergedCfg.window.backgroundExplicit, true);
  assert.equal(mergedCfg.linux.gpu, "swiftshader");
});

test("dev command stays decoupled from desktop.source when scripts.dev exists", (t) => {
  const cwd = createProject(t);
  write(
    path.join(cwd, "package.json"),
    JSON.stringify({
      name: "demo-app",
      scripts: { build: "vite build", dev: "vite" },
      desktop: {
        mode: "url",
        source: "https://prod.example.com/",
      },
    }),
  );
  write(path.join(cwd, "dist", "index.html"), "<h1>dist</h1>");

  const devAutoCfg = resolveDesktopConfig({ argv: ["dev"], cwd });
  assert.equal(devAutoCfg.sourceMode, "dev-auto");

  const devExplicitUrlCfg = resolveDesktopConfig({
    argv: ["dev", "https://staging.example.com/"],
    cwd,
  });
  assert.equal(devExplicitUrlCfg.sourceMode, "url");
  assert.equal(devExplicitUrlCfg.url, "https://staging.example.com/");

  const devStaticCfg = resolveDesktopConfig({
    argv: ["dev", "--mode", "static"],
    cwd,
  });
  assert.equal(devStaticCfg.sourceMode, "static");
  assert.equal(devStaticCfg.staticDir, path.join(cwd, "dist"));

  const buildCfg = resolveDesktopConfig({ argv: ["build"], cwd });
  assert.equal(buildCfg.sourceMode, "url");
  assert.equal(buildCfg.url, "https://prod.example.com/");

  const buildStaticOverride = resolveDesktopConfig({
    argv: ["build", "--static"],
    cwd,
  });
  assert.equal(buildStaticOverride.sourceMode, "static");
});

test("supports --static <dir> shorthand and ./build directory without command ambiguity", (t) => {
  const cwd = createProject(t);
  write(path.join(cwd, "custom-out", "index.html"), "<h1>custom</h1>");
  write(path.join(cwd, "build", "index.html"), "<h1>build</h1>");

  const customCfg = resolveDesktopConfig({
    argv: ["--static", "./custom-out"],
    cwd,
  });
  assert.equal(customCfg.sourceMode, "static");
  assert.equal(customCfg.staticDir, path.join(cwd, "custom-out"));

  const buildDirCfg = resolveDesktopConfig({
    argv: ["./build"],
    cwd,
  });
  assert.equal(buildDirCfg.command, "build");
  assert.equal(buildDirCfg.staticDir, path.join(cwd, "build"));
});

test("rejects invalid configuration values, missing flag values, and conflicting sources", (t) => {
  const cwd = createProject(t);
  write(path.join(cwd, "dist", "index.html"), "<h1>ok</h1>");

  assert.throws(
    () => resolveDesktopConfig({ argv: ["--engine", "unknown"], cwd }),
    /Invalid engine/,
  );
  assert.throws(
    () => resolveDesktopConfig({ argv: ["--url", "ftp://example.com"], cwd }),
    /--url must be/,
  );
  assert.throws(
    () => resolveDesktopConfig({ argv: ["--name", "--width", "1400"], cwd }),
    /--name requires a non-empty value/,
  );
  assert.throws(
    () =>
      resolveDesktopConfig({
        argv: ["--url", "https://example.com", "--static-dir", "./dist"],
        cwd,
      }),
    /Conflicting source arguments/,
  );
  assert.throws(
    () => resolveDesktopConfig({ argv: ["--static", "https://example.com"], cwd }),
    /--static cannot be used/,
  );
  assert.throws(
    () => resolveDesktopConfig({ argv: ["--min-width", "1200", "--width", "900"], cwd }),
    /cannot exceed width/,
  );
  assert.throws(
    () =>
      resolveDesktopConfig({
        argv: ["--engine", "tauri", "--allow-insecure-https", "https://example.com"],
        cwd,
      }),
    /--allow-insecure-https is only supported/,
  );
  assert.throws(
    () => resolveDesktopConfig({ argv: ["--port", "70000"], cwd }),
    /1 and 65535/,
  );
  assert.throws(
    () => resolveDesktopConfig({ argv: ["--background", "red"], cwd }),
    /hex color/,
  );
  assert.throws(
    () => resolveDesktopConfig({ argv: ["--gpu", "vulkan"], cwd }),
    /Invalid --gpu/,
  );
  assert.throws(
    () => resolveDesktopConfig({ argv: ["--out-dir", "."], cwd }),
    /outDir must point/,
  );
});

test("rejects Electron-only CLI flags on --engine tauri while tolerating shared desktop config", (t) => {
  const cwd = createProject(t);
  write(
    path.join(cwd, "package.json"),
    JSON.stringify({
      name: "shared-cfg",
      desktop: { gpu: "swiftshader", showMenu: true, electronVersion: "45.7.0" },
    }),
  );
  write(path.join(cwd, "dist", "index.html"), "<h1>ok</h1>");

  const tauriFromShared = resolveDesktopConfig({
    argv: ["--engine", "tauri"],
    cwd,
    hostArch: "arm64",
    hostPlatform: "darwin",
  });
  assert.equal(tauriFromShared.engine, "tauri");

  for (const args of [
    ["--engine", "tauri", "--gpu", "swiftshader"],
    ["--engine", "tauri", "--no-sandbox"],
    ["--engine", "tauri", "--show-menu"],
    ["--engine", "tauri", "--electron-version", "45.7.0"],
  ]) {
    assert.throws(
      () => resolveDesktopConfig({ argv: args, cwd }),
      /only supported with the electron engine/,
    );
  }
});

test("dev and build prefer available Tauri unless explicitly overridden", (t) => {
  const cwd = createProject(t);
  for (const command of ["dev", "build"]) {
    const argv = [command, "https://example.com"];
    const tauriReady = () => true;
    assert.equal(resolveDesktopConfig({ cwd, argv, tauriReady }).engine, "tauri");
    assert.equal(resolveDesktopConfig({ cwd, argv: [...argv, "--engine", "electron"], tauriReady }).engine, "electron");
  }
});
