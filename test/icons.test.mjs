import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";

import {
  discoverIconPath,
  generateDefaultPng,
  pngToIcnsBuffer,
  pngToIcoBuffer,
  preparePlatformIcons,
  rasterizeSvgToPng,
  readPngDimensions,
  resizePngBuffer,
} from "../src/icons.mjs";

function createTempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wdp-icons-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  return dir;
}

function makePngWithChunk(ihdrBytes, extraChunks, rawScanlines) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdrBytes),
    ...extraChunks.map(([t, d]) => chunk(t, d)),
    chunk("IDAT", zlib.deflateSync(rawScanlines)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("generateDefaultPng and resizePngBuffer handle RGBA, indexed, and grayscale PNGs", () => {
  const png512 = generateDefaultPng(512);
  assert.deepEqual(readPngDimensions(png512), { width: 512, height: 512 });

  const png128 = resizePngBuffer(png512, 128);
  assert.deepEqual(readPngDimensions(png128), { width: 128, height: 128 });

  // 8-bit indexed PNG (colorType=3)
  const ihdrIndexed = Buffer.from([
    0, 0, 0, 16, 0, 0, 0, 16, 8, 3, 0, 0, 0,
  ]);
  const plte = Buffer.from([20, 80, 200, 255, 255, 255]);
  const rawIndexed = Buffer.alloc(16 * 17, 0);
  const indexedPng = makePngWithChunk(ihdrIndexed, [["PLTE", plte]], rawIndexed);
  assert.deepEqual(readPngDimensions(resizePngBuffer(indexedPng, 32)), {
    width: 32,
    height: 32,
  });

  // 8-bit grayscale PNG (colorType=0)
  const ihdrGray = Buffer.from([0, 0, 0, 16, 0, 0, 0, 16, 8, 0, 0, 0, 0]);
  const rawGray = Buffer.alloc(16 * 17, 128);
  for (let y = 0; y < 16; y += 1) rawGray[y * 17] = 0;
  const grayPng = makePngWithChunk(ihdrGray, [], rawGray);
  assert.deepEqual(readPngDimensions(resizePngBuffer(grayPng, 32)), {
    width: 32,
    height: 32,
  });
});

test("pngToIcoBuffer and pngToIcnsBuffer write standard headers and chunk sizes", () => {
  const png512 = generateDefaultPng(512);
  const ico = pngToIcoBuffer(png512);

  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 1);
  assert.equal(ico[6], 0);
  assert.equal(ico[7], 0);
  assert.deepEqual(readPngDimensions(ico.subarray(22)), { width: 256, height: 256 });

  const icns = pngToIcnsBuffer(png512);
  assert.equal(icns.subarray(0, 4).toString("ascii"), "icns");
  assert.equal(icns.readUInt32BE(4), icns.length);
  assert.equal(icns.subarray(8, 12).toString("ascii"), "ic09");
});

test("preparePlatformIcons generates defaults when omitted and preserves platform-native icons", (t) => {
  const workDir = createTempDir(t);
  const generated = preparePlatformIcons({ workDir });
  assert.ok(generated.linux?.endsWith(".png"));
  assert.ok(generated.windows?.endsWith(".ico"));
  assert.ok(generated.macos?.endsWith(".icns"));

  const projectDir = createTempDir(t);
  const icoPath = path.join(projectDir, "public", "favicon.ico");
  mkdirSync(path.dirname(icoPath), { recursive: true });
  writeFileSync(icoPath, pngToIcoBuffer(generateDefaultPng(256)));
  assert.equal(discoverIconPath(projectDir), icoPath);

  const withIco = preparePlatformIcons({ iconPath: icoPath, workDir });
  assert.equal(withIco.windows, icoPath);
  assert.ok(withIco.linux?.endsWith(".png"));
  assert.ok(withIco.macos?.endsWith(".icns"));
});

test("preparePlatformIcons rasterizes SVG on macOS or falls back gracefully when not explicit", (t) => {
  const projectDir = createTempDir(t);
  const workDir = createTempDir(t);
  const svgPath = path.join(projectDir, "icon.svg");
  writeFileSync(
    svgPath,
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#1e40af"/></svg>`,
  );

  if (process.platform === "darwin") {
    const png = rasterizeSvgToPng(svgPath, 256);
    assert.ok(png);
    assert.deepEqual(readPngDimensions(png), { width: 256, height: 256 });
  }

  const prepared = preparePlatformIcons({
    iconExplicit: false,
    iconPath: svgPath,
    workDir,
  });
  assert.equal(prepared.linux, svgPath);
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