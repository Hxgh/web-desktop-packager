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
  dev [source]               Launch desktop preview against dev server or URL
  doctor                     Inspect local Electron / Tauri readiness

Quick Start:
  web-desktop https://example.com --name MyApp
  web-desktop --static --target linux-arm64
  web-desktop dev

Options:
  --engine <electron|tauri>  Desktop runtime engine (default: electron)
  --target <target>          Target platform/arch (default: current)
                             e.g. linux-arm64, linux-x64, windows-x64, macos-arm64
  --format <fmt>             Installer format (AppImage, deb, nsis, portable, dmg, zip, dir)
  --mode <auto|url|static>   Source mode (default: auto)
  --source <url|dir>         Web URL or local static directory
  --url <url>                Explicit remote Web URL
  --static-dir <dir>         Explicit static directory (default: auto-detect dist/build/out)
  --static                   Force static mode
  --name <name>              Desktop application display name
  --app-id <id>              Bundle / application identifier (e.g. com.example.app)
  --app-version <semver>     Application version (default: package.json version or 1.0.0)
  --icon <path>              Application icon (.png, .ico, .icns, .svg)
  --out-dir <dir>            Final output directory (default: desktop-release)
  --config <path>            Optional JSON config file (overrides package.json "desktop")
  --build-script <name>      Package script to run before static packaging (default: build)
  --dev-script <name>        Package script for dev command (default: dev)
  --dev-url <url>            Explicit local dev server URL to wait for
  --no-build                 Skip running build script before static packaging
  --no-spa                   Disable SPA index.html fallback in static mode
  --port <1-65535>           Preferred local HTTP port for embedded static server
  --width <px>               Initial window width (default: 1280)
  --height <px>              Initial window height (default: 800)
  --min-width <px>           Minimum window width
  --min-height <px>          Minimum window height
  --title <title>            Initial window title
  --background <hex>         Window background color (default: #ffffff)
  --fullscreen               Launch in fullscreen mode
  --kiosk                    Launch in kiosk mode
  --show-menu                Keep default application menu bar on Linux/Windows
  --no-sandbox               Pass --no-sandbox on Linux
  --gpu <auto|swiftshader|disable>
                             Linux GPU rendering mode (default: auto)
  --allow-insecure-https     Trust self-signed TLS certs for target origin
  --external-links <browser|window|ignore>
                             Handling for cross-origin window.open (default: browser)
  --electron-version <ver>   Override Electron runtime version
  -h, --help                 Show help
  -v, --version              Show version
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
    `Tauri CLI:        ${report.tauri.cli || "not found (optional, needed only for --engine tauri)"}`,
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