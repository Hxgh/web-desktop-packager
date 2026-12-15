import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  DEFAULT_ELECTRON_VERSION,
  defaultAppId,
  formatProductName,
  resolveDesktopConfig,
} from "../src/config.mjs";

function createProject(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-cfg-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

function write(filePath, content) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
}

test("formatProductName and defaultAppId handle scoped and plain names", () => {
  assert.equal(formatProductName("@acme/my-web-app"), "My Web App");
  assert.equal(formatProductName("portal"), "Portal");
  assert.equal(defaultAppId("@acme/my-app"), "com.desktop.acme.my-app");
});

test("zero-config positional URL works without package.json", (t) => {
  const cwd = createProject(t);
  const cfg = resolveDesktopConfig({
    argv: ["https://app.example.com", "--name", "ExampleApp"],
    cwd,
    hostArch: "arm64",
    hostPlatform: "darwin",
  });

  assert.equal(cfg.command, "build");
  assert.equal(cfg.sourceMode, "url");
  assert.equal(cfg.url, "https://app.example.com");
  assert.equal(cfg.name, "ExampleApp");
  assert.equal(cfg.engine, "electron");
  assert.equal(cfg.electronVersion, DEFAULT_ELECTRON_VERSION);
  assert.deepEqual(cfg.targets, [{ arch: "arm64", format: "dmg", id: "macos-arm64", os: "macos" }]);
});

test("auto-detects static output directory when package.json has dist/index.html", (t) => {
  const cwd = createProject(t);
  write(
    path.join(cwd, "package.json"),
    JSON.stringify({ name: "sample-portal", version: "2.1.0" }),
  );
  write(path.join(cwd, "dist", "index.html"), "<h1>ok</h1>");

  const cfg = resolveDesktopConfig({
    argv: [],
    cwd,
    hostArch: "x64",
    hostPlatform: "linux",
  });

  assert.equal(cfg.sourceMode, "static");
  assert.equal(cfg.staticDir, path.join(cwd, "dist"));
  assert.equal(cfg.name, "Sample Portal");
  assert.equal(cfg.version, "2.1.0");
  assert.deepEqual(cfg.targets, [{ arch: "x64", format: "AppImage", id: "linux-x64", os: "linux" }]);
});

test("CLI flags override package.json desktop configuration", (t) => {
  const cwd = createProject(t);
  write(
    path.join(cwd, "package.json"),
    JSON.stringify({
      name: "demo-app",
      version: "1.2.3",
      scripts: { build: "vite build" },
      desktop: {
        name: "Demo Desktop",
        appId: "com.example.demo",
        source: "./dist",
        engine: "electron",
        target: "linux-arm64",
        window: {
          width: 1440,
          height: 900,
          minWidth: 1024,
          minHeight: 720,
          backgroundColor: "#0b1220",
        },
        linux: {
          gpu: "swiftshader",
          noSandbox: true,
        },
      },
    }),
  );

  const cfg = resolveDesktopConfig({
    argv: [
      "build",
      "--engine",
      "tauri",
      "--target",
      "macos-arm64",
      "--url",
      "https://staging.example.com",
      "--width",
      "1600",
      "--no-spa",
      "--no-build",
    ],
    cwd,
    hostArch: "arm64",
    hostPlatform: "darwin",
  });

  assert.equal(cfg.engine, "tauri");
  assert.equal(cfg.sourceMode, "url");
  assert.equal(cfg.url, "https://staging.example.com");
  assert.equal(cfg.window.width, 1600);
  assert.equal(cfg.window.height, 900);
  assert.equal(cfg.window.minWidth, 1024);
  assert.equal(cfg.window.backgroundColor, "#0b1220");
  assert.equal(cfg.linux.gpu, "swiftshader");
  assert.equal(cfg.linux.noSandbox, true);
  assert.equal(cfg.spa, false);
  assert.equal(cfg.skipBuild, true);
  assert.deepEqual(cfg.targets, [{ arch: "arm64", format: "dmg", id: "macos-arm64", os: "macos" }]);
});

test("supports external --config JSON file", (t) => {
  const cwd = createProject(t);
  write(
    path.join(cwd, "desktop.json"),
    JSON.stringify({
      name: "ExternalConfigApp",
      source: "https://example.org",
      target: "windows-x64",
    }),
  );

  const cfg = resolveDesktopConfig({
    argv: ["--config", "desktop.json"],
    cwd,
    hostArch: "x64",
    hostPlatform: "win32",
  });

  assert.equal(cfg.name, "ExternalConfigApp");
  assert.equal(cfg.url, "https://example.org");
  assert.deepEqual(cfg.targets, [{ arch: "x64", format: "nsis", id: "windows-x64", os: "windows" }]);
});

test("rejects invalid configuration values clearly", (t) => {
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
    () => resolveDesktopConfig({ argv: ["--port", "70000"], cwd }),
    /1 and 65535/,
  );
  assert.throws(
    () => resolveDesktopConfig({ argv: ["--min-width", "0"], cwd }),
    /positive integer/,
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
  assert.throws(
    () => resolveDesktopConfig({ argv: ["--mode", "url", "./dist"], cwd }),
    /requires an http/,
  );
});