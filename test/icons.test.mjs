import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  discoverIconPath,
  generateDefaultPng,
  pngToIcnsBuffer,
  pngToIcoBuffer,
  preparePlatformIcons,
  readPngDimensions,
  resizePngBuffer,
} from "../src/icons.mjs";

function createTempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-icons-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

test("generateDefaultPng and resizePngBuffer produce valid RGBA PNGs", () => {
  const png512 = generateDefaultPng(512);
  assert.deepEqual(readPngDimensions(png512), { width: 512, height: 512 });

  const png128 = resizePngBuffer(png512, 128);
  assert.deepEqual(readPngDimensions(png128), { width: 128, height: 128 });
});

test("pngToIcoBuffer downscales oversized PNG to 256x256 and writes valid ICO header", () => {
  const png512 = generateDefaultPng(512);
  const ico = pngToIcoBuffer(png512);

  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 1);
  assert.equal(ico[6], 0); // 0 represents 256 in ICO directory entry.
  assert.equal(ico[7], 0);
  const embeddedPng = ico.subarray(22);
  assert.deepEqual(readPngDimensions(embeddedPng), { width: 256, height: 256 });
});

test("pngToIcnsBuffer writes a valid icns container", () => {
  const png512 = generateDefaultPng(512);
  const icns = pngToIcnsBuffer(png512);

  assert.equal(icns.subarray(0, 4).toString("ascii"), "icns");
  assert.equal(icns.readUInt32BE(4), icns.length);
  assert.equal(icns.subarray(8, 12).toString("ascii"), "ic09");
});

test("discoverIconPath and preparePlatformIcons resolve and convert PNG cleanly", (t) => {
  const projectDir = createTempDir(t);
  const workDir = createTempDir(t);
  const iconFile = path.join(projectDir, "public", "icon.png");
  mkdirSync(path.dirname(iconFile), { recursive: true });
  writeFileSync(iconFile, generateDefaultPng(512));

  assert.equal(discoverIconPath(projectDir), iconFile);

  const prepared = preparePlatformIcons({ iconPath: iconFile, workDir });
  assert.ok(prepared.linux?.endsWith(".png"));
  assert.ok(prepared.windows?.endsWith(".ico"));
  assert.ok(prepared.macos?.endsWith(".icns"));
  assert.equal(readFileSync(prepared.macos).subarray(0, 4).toString("ascii"), "icns");
});

test("preparePlatformIcons rejects missing or unsupported icon files", (t) => {
  const workDir = createTempDir(t);
  assert.throws(
    () => preparePlatformIcons({ iconPath: path.join(workDir, "missing.png"), workDir }),
    /Icon file not found/,
  );

  const badFile = path.join(workDir, "icon.webp");
  writeFileSync(badFile, "fake");
  assert.throws(
    () => preparePlatformIcons({ iconPath: badFile, workDir }),
    /Unsupported icon format/,
  );
});