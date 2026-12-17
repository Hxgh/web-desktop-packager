#!/usr/bin/env node

import { readFileSync } from "node:fs";

import { runPackager } from "./packager.mjs";

const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

const HELP = `Usage: web-desktop-packager [command] [source] [options]
Alias: web-desktop

Commands:
  build [source]             Package a Web URL or static output (default)
  dev [source]               Launch desktop preview (auto-runs dev script)
  doctor                     Check local Electron / Tauri readiness

Quick Start:
  web-desktop                            Auto-build & package local web project
  web-desktop https://example.com        Package any website into a desktop app
  web-desktop dev                        Preview local dev server in desktop window

Common Options:
  --engine <tauri|electron>  Runtime engine (default: Tauri when available, otherwise Electron)
  --target <target>          e.g. current, linux-arm64, windows-x64, macos-arm64
  --format <fmt>             AppImage, deb, nsis, portable, dmg, zip, dir
  --name <name>              Application display name
  --icon <path>              Custom icon (.png, .ico, .icns, .svg)
  --out-dir <dir>            Output folder (default: desktop-release)
  --static [dir]             Package static output (auto-detects dist/build/out)
  --no-build                 Skip build script before static packaging
  -h, --help                 Show help
  -v, --version              Show version

Advanced Options:
  Source & Scripts:
    --url <url>              Explicit Web URL
    --static-dir <dir>       Explicit static build directory
    --source <url|dir>       Explicit URL or static directory
    --mode <auto|url|static> Force source mode
    --config <path>          External JSON config file
    --build-script <name>    Build script name (default: build)
    --dev-script <name>      Dev script name (default: dev)
    --dev-url <url>          Explicit dev server URL to wait for
    --no-spa                 Disable static SPA index.html fallback
    --port <1-65535>         Preferred port for embedded static server

  Window & Display (defaults: 1920x1080 clamped to display work area):
    --width / --height <px>  Initial window size
    --min-width / --min-height <px>  Minimum size (default: 800x600 clamped)
    --title <title>          Initial window title
    --background <hex>       Override window background (auto theme-color by default)
    --fullscreen / --kiosk   Launch in fullscreen or kiosk mode
    --show-menu              Keep default menu bar on Linux/Windows

  Runtime & Identity:
    --app-id <id>            Bundle identifier (auto-derived from package/domain)
    --app-version <semver>   Application version (default: package.json or 1.0.0)
    --gpu <auto|hardware|swiftshader|disable>
                             Linux GPU mode (default: auto)
    --no-sandbox             Pass --no-sandbox on Linux
    --allow-insecure-https   Trust self-signed certs for target origin (Electron)
    --external-links <browser|window|ignore>
                             Cross-origin window.open policy (default: browser)
    --electron-version <ver> Override Electron runtime version
`;

function ensureNodeVersion() {
  const major = Number(process.versions.node.split(".")[0]);
  if (!Number.isInteger(major) || major < 22) {
    throw new Error("Node.js 22 or newer is required");
  }
}

function formatDoctorReport(report) {
  return [
    `Node.js:          ${report.nodeVersion}`,
    `Package Manager:  ${report.packageManager}`,
    `Host Target:      ${report.hostTarget}`,
    `Global Cache:     ${report.cacheRoot}`,
    `Electron Builder: ${report.electron.builderReady ? "ready" : "missing"} (default Electron v${report.electron.defaultVersion})`,
    `Electron Cache:   ${report.electron.cacheDir}`,
    `Project Electron: ${report.electron.projectBinary || "not installed (will use global cache on demand)"}`,
    `Cargo / Rust:     ${report.tauri.cargoReady ? "ready" : "not found"}`,
    `Tauri CLI:        ${report.tauri.cli || "not found (automatic fallback to Electron)"}`,
    `Tauri Cache:      ${report.tauri.targetCacheDir}`,
  ].join("\n");
}

async function main() {
  ensureNodeVersion();
  const result = await runPackager({
    argv: process.argv.slice(2),
    cwd: process.cwd(),
  });

  if (result.help) {
    process.stdout.write(HELP);
    return;
  }
  if (result.versionFlag) {
    process.stdout.write(`${packageJson.version}\n`);
    return;
  }
  if (result.command === "doctor") {
    process.stdout.write(`${formatDoctorReport(result.report)}\n`);
    return;
  }
  if (result.command === "build") {
    const lines = [
      `Built ${result.targets.map((t) => `${t.id} (${t.format})`).join(", ")} with ${result.engine}:`,
      ...result.artifacts.map((artifact) => `  - ${artifact}`),
    ];
    process.stdout.write(`${lines.join("\n")}\n`);
  }
}

main().catch((error) => {
  if (process.env.DEBUG) {
    process.stderr.write(`${error.stack || error.message}\n`);
  } else {
    process.stderr.write(`[web-desktop-packager] ${error.message}\n`);
  }
  process.exitCode = 1;
});
