import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  cleanHtmlTitle,
  discoverProjectMetadata,
  extractHtmlMetadata,
  normalizeHexColor,
} from "../src/html-meta.mjs";
import { generateDefaultPng } from "../src/icons.mjs";

function createDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-html-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

test("cleanHtmlTitle filters boilerplate template titles and keeps real titles", () => {
  assert.equal(cleanHtmlTitle("Vite App"), undefined);
  assert.equal(cleanHtmlTitle("Vite + React + TS"), undefined);
  assert.equal(cleanHtmlTitle("{{ appTitle }}"), undefined);
  assert.equal(cleanHtmlTitle("%VITE_APP_TITLE%"), undefined);
  assert.equal(cleanHtmlTitle("  My  &amp; Portal  "), "My & Portal");
  assert.equal(cleanHtmlTitle("频谱监测平台"), "频谱监测平台");
});

test("normalizeHexColor normalizes hex and rgb values and ignores invalid colors", () => {
  assert.equal(normalizeHexColor("#abc"), "#aabbcc");
  assert.equal(normalizeHexColor("#0B1220"), "#0b1220");
  assert.equal(normalizeHexColor("rgb(11, 18, 32)"), "#0b1220");
  assert.equal(normalizeHexColor("red"), null);
  assert.equal(normalizeHexColor("var(--bg)"), null);
});

test("extractHtmlMetadata parses title, light/dark theme-color, base href, and best icon", (t) => {
  const cwd = createDir(t);
  const distDir = path.join(cwd, "dist");
  mkdirSync(path.join(distDir, "sub", "icons"), { recursive: true });
  writeFileSync(path.join(distDir, "sub", "icons", "small.ico"), "ico");
  writeFileSync(path.join(distDir, "sub", "icons", "app-192.png"), generateDefaultPng(192));
  writeFileSync(path.join(distDir, "sub", "logo.svg"), "<svg/>");

  const htmlPath = path.join(distDir, "index.html");
  writeFileSync(
    htmlPath,
    `<!doctype html>
    <html>
      <head>
        <!-- <title>Commented Out</title> -->
        <base href="/sub/">
        <meta name="theme-color" content="#f7f7f5" media="(prefers-color-scheme: light)">
        <meta name="theme-color" content="#141413" media="(prefers-color-scheme: dark)">
        <link rel="icon" href="icons/small.ico?v=1">
        <link rel="icon" type="image/svg+xml" href="logo.svg">
        <link rel="apple-touch-icon" sizes="192x192" href="icons/app-192.png?hash=abc">
        <title>Sample Portal</title>
      </head>
    </html>`,
  );

  const meta = extractHtmlMetadata({ assetRoots: [distDir], htmlPath });
  assert.equal(meta.title, "Sample Portal");
  assert.equal(meta.lightBackgroundColor, "#f7f7f5");
  assert.equal(meta.darkBackgroundColor, "#141413");
  assert.equal(meta.iconPath, path.join(distDir, "sub", "icons", "app-192.png"));
});

test("discoverProjectMetadata prefers built static HTML and falls back to source HTML", (t) => {
  const cwd = createDir(t);
  mkdirSync(path.join(cwd, "src"), { recursive: true });
  mkdirSync(path.join(cwd, "dist"), { recursive: true });
  mkdirSync(path.join(cwd, "public"), { recursive: true });
  writeFileSync(path.join(cwd, "public", "logo.png"), generateDefaultPng(256));
  writeFileSync(
    path.join(cwd, "src", "index.html"),
    `<title>Source Title</title><meta name="theme-color" content="#102030"><link rel="icon" href="/logo.png">`,
  );
  writeFileSync(path.join(cwd, "dist", "index.html"), `<div>empty</div>`);

  const meta = discoverProjectMetadata({ cwd, staticDir: path.join(cwd, "dist") });
  assert.equal(meta.title, "Source Title");
  assert.equal(meta.lightBackgroundColor, "#102030");
  assert.equal(meta.darkBackgroundColor, "#102030");
  assert.equal(meta.iconPath, path.join(cwd, "public", "logo.png"));
});