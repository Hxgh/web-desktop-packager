#!/usr/bin/env node

// src/cli.mjs
import { readFileSync as readFileSync7 } from "node:fs";

// src/packager.mjs
import { spawn as spawn3, spawnSync as spawnSync5 } from "node:child_process";
import { existsSync as existsSync8 } from "node:fs";
import path8 from "node:path";

// src/cache.mjs
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
var selfRequire = createRequire(import.meta.url);
function getCacheRoot(environment = process.env, platform = process.platform, homeDir = os.homedir()) {
  if (typeof environment.WEB_DESKTOP_CACHE_DIR === "string" && environment.WEB_DESKTOP_CACHE_DIR.trim().length > 0) {
    return path.resolve(environment.WEB_DESKTOP_CACHE_DIR.trim());
  }
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Caches", "web-desktop-packager");
  }
  if (platform === "win32") {
    const localAppData = environment.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    return path.join(localAppData, "web-desktop-packager", "Cache");
  }
  const xdgCache = environment.XDG_CACHE_HOME || path.join(homeDir, ".cache");
  return path.join(xdgCache, "web-desktop-packager");
}
function getElectronCacheDir(environment = process.env, platform = process.platform, homeDir = os.homedir()) {
  return path.join(getCacheRoot(environment, platform, homeDir), "electron");
}
function getTauriTargetDir(environment = process.env, platform = process.platform, homeDir = os.homedir()) {
  return path.join(
    getCacheRoot(environment, platform, homeDir),
    "tauri-target"
  );
}
function defaultElectronGetCacheDir(environment = process.env, hostPlatform = process.platform, homeDir = os.homedir()) {
  if (typeof environment.electron_config_cache === "string" && environment.electron_config_cache.trim().length > 0) {
    return path.resolve(environment.electron_config_cache.trim());
  }
  if (hostPlatform === "darwin") {
    return path.join(homeDir, "Library", "Caches", "electron");
  }
  if (hostPlatform === "win32") {
    const localAppData = environment.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    return path.join(localAppData, "electron", "Cache");
  }
  const xdgCache = environment.XDG_CACHE_HOME || path.join(homeDir, ".cache");
  return path.join(xdgCache, "electron");
}
function electronPlatformName(targetOs) {
  if (targetOs === "macos") return "darwin";
  if (targetOs === "windows") return "win32";
  if (targetOs === "linux") return "linux";
  return targetOs;
}
function findCachedElectronZip({
  arch,
  environment = process.env,
  homeDir = os.homedir(),
  hostPlatform = process.platform,
  targetPlatform,
  version
}) {
  if (environment.force_no_cache === "true") {
    return void 0;
  }
  const fileName = `electron-v${version}-${targetPlatform}-${arch}.zip`;
  const roots = [
    getElectronCacheDir(environment, hostPlatform, homeDir),
    defaultElectronGetCacheDir(environment, hostPlatform, homeDir)
  ];
  for (const root of new Set(roots)) {
    if (!existsSync(root)) {
      continue;
    }
    const direct = path.join(root, fileName);
    if (existsSync(direct) && statSync(direct).size > 0) {
      return { dir: root, zipPath: direct };
    }
    let entries = [];
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      const nested = path.join(root, entry.name, fileName);
      if (existsSync(nested) && statSync(nested).size > 0) {
        return { dir: path.dirname(nested), zipPath: nested };
      }
    }
  }
  return void 0;
}
function findCachedElectronDist({
  arch,
  cwd,
  environment = process.env,
  homeDir = os.homedir(),
  hostArch = process.arch,
  hostPlatform = process.platform,
  targetPlatform,
  version
}) {
  if (arch === "universal" || environment.force_no_cache === "true") {
    return void 0;
  }
  const zipHit = findCachedElectronZip({
    arch,
    environment,
    homeDir,
    hostPlatform,
    targetPlatform,
    version
  });
  if (zipHit) {
    return zipHit.dir;
  }
  if (cwd && targetPlatform === hostPlatform && arch === hostArch) {
    const distDir = path.join(cwd, "node_modules", "electron", "dist");
    const versionFile = path.join(distDir, "version");
    const binFile = path.join(
      distDir,
      getElectronExecutableRelativePath(hostPlatform)
    );
    if (existsSync(versionFile) && existsSync(binFile)) {
      const installedVersion = readFileSync(versionFile, "utf8").replace(/^v/, "").trim();
      if (installedVersion === version) {
        return distDir;
      }
    }
  }
  return void 0;
}
function resolveElectronBuilder() {
  const ebPkgPath = selfRequire.resolve("electron-builder/package.json");
  const ebRequire = createRequire(ebPkgPath);
  const ablPkgPath = ebRequire.resolve("app-builder-lib/package.json");
  const ablRequire = createRequire(ablPkgPath);
  const ablDir = path.dirname(ablPkgPath);
  return {
    electronBuilder: selfRequire("electron-builder"),
    electronGet: ablRequire("@electron/get"),
    appBuilderElectronGet: ablRequire(
      path.join(ablDir, "out", "util", "electronGet.js")
    )
  };
}
function getElectronExecutableRelativePath(platform = process.platform) {
  switch (platform) {
    case "darwin":
      return path.join("Electron.app", "Contents", "MacOS", "Electron");
    case "win32":
      return "electron.exe";
    case "linux":
      return "electron";
    default:
      throw new Error(`Unsupported host platform for Electron: ${platform}`);
  }
}
function findInstalledElectronBinary(cwd, platform = process.platform) {
  const pkgJsonPath = path.join(cwd, "node_modules", "electron", "package.json");
  if (!existsSync(pkgJsonPath)) {
    return void 0;
  }
  const electronDir = path.dirname(pkgJsonPath);
  const pathTxt = path.join(electronDir, "path.txt");
  const relativeBin = existsSync(pathTxt) ? readFileSync(pathTxt, "utf8").trim() : getElectronExecutableRelativePath(platform);
  const candidate = path.join(electronDir, "dist", relativeBin);
  if (!existsSync(candidate)) {
    return void 0;
  }
  let installedVersion;
  try {
    installedVersion = JSON.parse(readFileSync(pkgJsonPath, "utf8")).version;
  } catch {
    installedVersion = void 0;
  }
  return { binaryPath: candidate, version: installedVersion };
}
async function ensureHostElectronBinary({
  arch = process.arch,
  cwd,
  environment = process.env,
  platform = process.platform,
  version
}) {
  const installed = findInstalledElectronBinary(cwd, platform);
  if (installed && (!version || installed.version === version)) {
    return installed.binaryPath;
  }
  const cacheDir = getElectronCacheDir(environment, platform);
  const extractDir = path.join(cacheDir, `${version}-${platform}-${arch}`);
  const binaryPath = path.join(
    extractDir,
    getElectronExecutableRelativePath(platform)
  );
  if (existsSync(binaryPath)) {
    return binaryPath;
  }
  mkdirSync(cacheDir, { recursive: true });
  const { appBuilderElectronGet, electronGet } = resolveElectronBuilder();
  const cachedZip = findCachedElectronZip({
    arch,
    environment,
    hostPlatform: platform,
    targetPlatform: platform,
    version
  });
  const zipPath = cachedZip ? cachedZip.zipPath : await electronGet.downloadArtifact({
    artifactName: "electron",
    arch,
    platform,
    version
  });
  try {
    await appBuilderElectronGet.extractArchive(zipPath, extractDir);
  } catch (error) {
    rmSync(extractDir, { force: true, recursive: true });
    throw error;
  }
  if (!existsSync(binaryPath)) {
    throw new Error(
      `Electron binary missing after extraction: ${binaryPath}`
    );
  }
  return binaryPath;
}

// src/config.mjs
import { existsSync as existsSync4, readFileSync as readFileSync4 } from "node:fs";
import { spawnSync as spawnSync2 } from "node:child_process";
import path4 from "node:path";

// src/html-meta.mjs
import { existsSync as existsSync2, readFileSync as readFileSync2 } from "node:fs";
import path2 from "node:path";
var BOILERPLATE_TITLES = /* @__PURE__ */ new Set([
  "app",
  "create next app",
  "document",
  "index",
  "loading",
  "loading...",
  "next.js",
  "react app",
  "untitled",
  "vite + react",
  "vite + react + ts",
  "vite + vue",
  "vite + vue + ts",
  "vite app",
  "web app",
  "welcome"
]);
function decodeHtmlEntities(text) {
  return text.replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec))).replace(
    /&#x([0-9a-fA-F]+);/g,
    (_m, hex) => String.fromCodePoint(Number.parseInt(hex, 16))
  ).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ");
}
function parseAttributes(tagContent) {
  const attrs = {};
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of tagContent.matchAll(attrRegex)) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeHtmlEntities(val).trim();
  }
  return attrs;
}
function normalizeHexColor(value) {
  if (typeof value !== "string") {
    return null;
  }
  const raw = value.trim();
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{4}$/.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}${raw[4]}${raw[4]}`.toLowerCase();
  }
  if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(raw)) {
    return raw.toLowerCase();
  }
  const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(?:1|0?\.\d+|0))?\s*\)$/i.exec(
    raw
  );
  if (rgbMatch) {
    const channels = [rgbMatch[1], rgbMatch[2], rgbMatch[3]].map((n) => Number(n));
    if (channels.every((c) => c >= 0 && c <= 255)) {
      return `#${channels.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return null;
}
function cleanHtmlTitle(rawTitle) {
  if (typeof rawTitle !== "string") {
    return void 0;
  }
  const normalized = decodeHtmlEntities(rawTitle).replace(/\s+/g, " ").trim();
  if (!normalized) {
    return void 0;
  }
  if (BOILERPLATE_TITLES.has(normalized.toLowerCase()) || normalized.includes("{{") || normalized.includes("${") || /%[A-Z0-9_]+%/.test(normalized)) {
    return void 0;
  }
  return normalized;
}
function parseIconSizeScore(sizesValue) {
  if (!sizesValue || typeof sizesValue !== "string") {
    return 0;
  }
  if (sizesValue.toLowerCase() === "any") {
    return 512;
  }
  let max = 0;
  for (const token of sizesValue.split(/\s+/)) {
    const match = /^(\d+)x(\d+)$/i.exec(token.trim());
    if (match) {
      max = Math.max(max, Number(match[1]), Number(match[2]));
    }
  }
  return max;
}
function resolveLocalAsset(href, { baseHref, htmlDir, assetRoots }) {
  if (!href || /^(?:https?:|data:|javascript:|blob:|\/\/)/i.test(href)) {
    return void 0;
  }
  const cleanHref = href.split(/[?#]/, 1)[0].trim();
  if (!cleanHref) {
    return void 0;
  }
  let effectivePath = cleanHref;
  if (baseHref && !cleanHref.startsWith("/") && !/^(?:https?:|\/\/)/i.test(baseHref)) {
    const cleanBase = baseHref.split(/[?#]/, 1)[0].trim();
    if (cleanBase.startsWith("/")) {
      effectivePath = path2.posix.join(cleanBase, cleanHref);
    } else if (cleanBase) {
      effectivePath = path2.posix.join(cleanBase, cleanHref);
    }
  }
  const candidates = [];
  if (effectivePath.startsWith("/")) {
    const trimmed = effectivePath.replace(/^\/+/, "");
    for (const root of assetRoots) {
      if (root) {
        candidates.push(path2.join(root, trimmed));
      }
    }
  } else {
    candidates.push(path2.resolve(htmlDir, effectivePath));
    for (const root of assetRoots) {
      if (root) {
        candidates.push(path2.resolve(root, effectivePath));
      }
    }
  }
  for (const candidate of candidates) {
    if (existsSync2(candidate)) {
      return candidate;
    }
  }
  return void 0;
}
function scoreIconCandidate({ ext, rel, sizeScore }) {
  let score = sizeScore;
  if (ext === ".png") score += 400;
  else if (ext === ".svg") score += 280;
  else if (ext === ".icns" || ext === ".ico") score += 200;
  else return -1;
  if (rel.includes("apple-touch-icon")) {
    score += 40;
  }
  return score;
}
function findHtmlCandidates({ cwd, staticDir }) {
  const candidates = [];
  if (staticDir) {
    const staticHtml = path2.join(staticDir, "index.html");
    if (existsSync2(staticHtml)) {
      candidates.push({
        assetRoots: [staticDir, path2.join(cwd, "public"), cwd],
        htmlPath: staticHtml
      });
    }
  }
  for (const rel of ["index.html", "src/index.html", "public/index.html"]) {
    const htmlPath = path2.join(cwd, rel);
    if (existsSync2(htmlPath)) {
      candidates.push({
        assetRoots: [
          ...staticDir ? [staticDir] : [],
          path2.join(cwd, "public"),
          path2.dirname(htmlPath),
          cwd
        ],
        htmlPath
      });
    }
  }
  return candidates;
}
function extractHtmlMetadata({ assetRoots = [], htmlPath }) {
  if (!htmlPath || !existsSync2(htmlPath)) {
    return {};
  }
  const htmlDir = path2.dirname(htmlPath);
  const rawHtml = readFileSync2(htmlPath, "utf8");
  const stripped = rawHtml.replace(/<!--[\s\S]*?-->/g, "");
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(stripped);
  const title = titleMatch ? cleanHtmlTitle(titleMatch[1]) : void 0;
  let baseHref;
  const baseMatch = /<base\b([^>]*)>/i.exec(stripped);
  if (baseMatch) {
    baseHref = parseAttributes(baseMatch[1]).href;
  }
  let lightBackgroundColor;
  let darkBackgroundColor;
  let defaultThemeColor;
  for (const match of stripped.matchAll(/<meta\b([^>]*)>/gi)) {
    const attrs = parseAttributes(match[1]);
    if (attrs.name?.toLowerCase() !== "theme-color") {
      continue;
    }
    const color = normalizeHexColor(attrs.content);
    if (!color) {
      continue;
    }
    const media = (attrs.media || "").toLowerCase();
    if (media.includes("prefers-color-scheme") && media.includes("dark")) {
      darkBackgroundColor = darkBackgroundColor || color;
    } else if (media.includes("prefers-color-scheme") && media.includes("light")) {
      lightBackgroundColor = lightBackgroundColor || color;
    } else if (!media) {
      defaultThemeColor = defaultThemeColor || color;
    }
  }
  if (defaultThemeColor) {
    lightBackgroundColor = lightBackgroundColor || defaultThemeColor;
    darkBackgroundColor = darkBackgroundColor || defaultThemeColor;
  }
  const iconCandidates = [];
  for (const match of stripped.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = parseAttributes(match[1]);
    const rel = (attrs.rel || "").toLowerCase();
    const relTokens = rel.split(/\s+/).filter(Boolean);
    const isIconRel = relTokens.includes("icon") || relTokens.includes("apple-touch-icon") || relTokens.includes("apple-touch-icon-precomposed");
    if (!isIconRel || !attrs.href) {
      continue;
    }
    const resolved = resolveLocalAsset(attrs.href, {
      assetRoots: [...assetRoots, htmlDir],
      baseHref,
      htmlDir
    });
    if (!resolved) {
      continue;
    }
    const ext = path2.extname(resolved).toLowerCase();
    const score = scoreIconCandidate({
      ext,
      rel,
      sizeScore: parseIconSizeScore(attrs.sizes)
    });
    if (score >= 0) {
      iconCandidates.push({ path: resolved, score });
    }
  }
  iconCandidates.sort((a, b) => b.score - a.score);
  const iconPath = iconCandidates[0]?.path;
  return {
    ...darkBackgroundColor ? { darkBackgroundColor } : {},
    ...iconPath ? { iconPath } : {},
    ...lightBackgroundColor ? { lightBackgroundColor } : {},
    ...title ? { title } : {}
  };
}
function discoverProjectMetadata({ cwd, staticDir }) {
  const candidates = findHtmlCandidates({ cwd, staticDir });
  const merged = {};
  for (const candidate of candidates) {
    const meta = extractHtmlMetadata(candidate);
    if (!merged.title && meta.title) merged.title = meta.title;
    if (!merged.iconPath && meta.iconPath) merged.iconPath = meta.iconPath;
    if (!merged.lightBackgroundColor && meta.lightBackgroundColor) {
      merged.lightBackgroundColor = meta.lightBackgroundColor;
    }
    if (!merged.darkBackgroundColor && meta.darkBackgroundColor) {
      merged.darkBackgroundColor = meta.darkBackgroundColor;
    }
  }
  return merged;
}

// src/icons.mjs
import { spawnSync } from "node:child_process";
import { existsSync as existsSync3, mkdirSync as mkdirSync2, readFileSync as readFileSync3, rmSync as rmSync2, writeFileSync } from "node:fs";
import os2 from "node:os";
import path3 from "node:path";
import zlib from "node:zlib";
var ICON_CANDIDATES = [
  "icon.png",
  "public/icon.png",
  "assets/icon.png",
  "src/assets/icon.png",
  "build/icon.png",
  "public/favicon.png",
  "icon.icns",
  "icon.ico",
  "public/favicon.ico",
  "favicon.ico",
  "icon.svg",
  "public/icon.svg",
  "public/favicon.svg"
];
var PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
var CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buffer) {
  let c = 4294967295;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 255] ^ c >>> 8;
  }
  return (c ^ 4294967295) >>> 0;
}
function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const lenBytes = Buffer.alloc(4);
  lenBytes.writeUInt32BE(data.length, 0);
  const crcBytes = Buffer.alloc(4);
  crcBytes.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([lenBytes, typeBytes, data, crcBytes]);
}
function encodeRgbaPng(width, height, rgbaPixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rowLength = 1 + width * 4;
  const raw = Buffer.alloc(rowLength * height);
  for (let y = 0; y < height; y += 1) {
    const srcOffset = y * width * 4;
    const dstOffset = y * rowLength;
    raw[dstOffset] = 0;
    rgbaPixels.copy(raw, dstOffset + 1, srcOffset, srcOffset + width * 4);
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}
function readPngDimensions(buffer) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE) || buffer.subarray(12, 16).toString("ascii") !== "IHDR") {
    throw new Error("Invalid PNG image buffer");
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20)
  };
}
function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}
function samplesPerPixel(colorType) {
  switch (colorType) {
    case 0:
    case 3:
      return 1;
    case 2:
      return 3;
    case 4:
      return 2;
    case 6:
      return 4;
    default:
      return 0;
  }
}
function decodePngRgba(buffer) {
  const { width, height } = readPngDimensions(buffer);
  let offset = 8;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  let trns = null;
  const idatParts = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) {
      break;
    }
    const data = buffer.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "tRNS") {
      trns = data;
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }
  const spp = samplesPerPixel(colorType);
  if (spp === 0 || interlace !== 0 || ![1, 2, 4, 8, 16].includes(bitDepth) || colorType === 3 && !palette) {
    return null;
  }
  const bpp = Math.max(1, Math.ceil(spp * bitDepth / 8));
  const rowBytes = Math.ceil(width * spp * bitDepth / 8);
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const reconstructed = Buffer.alloc(height * rowBytes);
  for (let y = 0; y < height; y += 1) {
    const rowIn = y * (rowBytes + 1);
    const filter = raw[rowIn];
    const rowOut = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 1) {
      const value = raw[rowIn + 1 + x];
      const left = x >= bpp ? reconstructed[rowOut + x - bpp] : 0;
      const up = y > 0 ? reconstructed[rowOut - rowBytes + x] : 0;
      const upLeft = y > 0 && x >= bpp ? reconstructed[rowOut - rowBytes + x - bpp] : 0;
      let out;
      if (filter === 0) out = value;
      else if (filter === 1) out = value + left & 255;
      else if (filter === 2) out = value + up & 255;
      else if (filter === 3) out = value + (left + up >> 1) & 255;
      else if (filter === 4) out = value + paethPredictor(left, up, upLeft) & 255;
      else return null;
      reconstructed[rowOut + x] = out;
    }
  }
  const rgba = Buffer.alloc(width * height * 4);
  const readRawSample = (rowOffset, sampleIndex) => {
    if (bitDepth === 8) {
      return reconstructed[rowOffset + sampleIndex];
    }
    if (bitDepth === 16) {
      return reconstructed[rowOffset + sampleIndex * 2];
    }
    const bitPos = sampleIndex * bitDepth;
    const byteVal = reconstructed[rowOffset + (bitPos >> 3)];
    const shift = 8 - bitDepth - (bitPos & 7);
    const mask = (1 << bitDepth) - 1;
    return byteVal >> shift & mask;
  };
  const readSample = (rowOffset, sampleIndex) => {
    const rawSample = readRawSample(rowOffset, sampleIndex);
    if (bitDepth >= 8 || colorType === 3) {
      return rawSample;
    }
    const mask = (1 << bitDepth) - 1;
    return Math.round(rawSample * 255 / mask);
  };
  for (let y = 0; y < height; y += 1) {
    const rowOut = y * rowBytes;
    for (let x = 0; x < width; x += 1) {
      const dst = (y * width + x) * 4;
      const baseSample = x * spp;
      if (colorType === 6) {
        rgba[dst] = readSample(rowOut, baseSample);
        rgba[dst + 1] = readSample(rowOut, baseSample + 1);
        rgba[dst + 2] = readSample(rowOut, baseSample + 2);
        rgba[dst + 3] = readSample(rowOut, baseSample + 3);
      } else if (colorType === 2) {
        const r = readSample(rowOut, baseSample);
        const g = readSample(rowOut, baseSample + 1);
        const b = readSample(rowOut, baseSample + 2);
        let a = 255;
        if (trns && trns.length >= 6) {
          const tr = trns.readUInt16BE(0) & 255;
          const tg = trns.readUInt16BE(2) & 255;
          const tb = trns.readUInt16BE(4) & 255;
          if (r === tr && g === tg && b === tb) {
            a = 0;
          }
        }
        rgba[dst] = r;
        rgba[dst + 1] = g;
        rgba[dst + 2] = b;
        rgba[dst + 3] = a;
      } else if (colorType === 3) {
        const idx = readSample(rowOut, baseSample);
        const pOff = idx * 3;
        rgba[dst] = pOff + 2 < palette.length ? palette[pOff] : 0;
        rgba[dst + 1] = pOff + 2 < palette.length ? palette[pOff + 1] : 0;
        rgba[dst + 2] = pOff + 2 < palette.length ? palette[pOff + 2] : 0;
        rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
      } else if (colorType === 0) {
        const rawGray = readRawSample(rowOut, baseSample);
        const gray = readSample(rowOut, baseSample);
        let a = 255;
        if (trns && trns.length >= 2) {
          const trnsVal = bitDepth === 16 ? trns.readUInt16BE(0) >> 8 : trns.readUInt16BE(0);
          if (trnsVal === rawGray) {
            a = 0;
          }
        }
        rgba[dst] = gray;
        rgba[dst + 1] = gray;
        rgba[dst + 2] = gray;
        rgba[dst + 3] = a;
      } else if (colorType === 4) {
        const gray = readSample(rowOut, baseSample);
        const a = readSample(rowOut, baseSample + 1);
        rgba[dst] = gray;
        rgba[dst + 1] = gray;
        rgba[dst + 2] = gray;
        rgba[dst + 3] = a;
      }
    }
  }
  return { height, pixels: rgba, width };
}
function resizePngBuffer(pngBuffer, targetSize) {
  const { width, height } = readPngDimensions(pngBuffer);
  if (width === targetSize && height === targetSize) {
    return pngBuffer;
  }
  if (process.platform === "darwin" && existsSync3("/usr/bin/sips")) {
    const tempDir = path3.join(
      os2.tmpdir(),
      `wdp-sips-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    );
    mkdirSync2(tempDir, { recursive: true });
    try {
      const srcPath = path3.join(tempDir, "src.png");
      const outPath = path3.join(tempDir, "out.png");
      writeFileSync(srcPath, pngBuffer);
      const res = spawnSync(
        "/usr/bin/sips",
        ["-z", String(targetSize), String(targetSize), srcPath, "--out", outPath],
        { stdio: "ignore" }
      );
      if (res.status === 0 && existsSync3(outPath)) {
        return readFileSync3(outPath);
      }
    } finally {
      rmSync2(tempDir, { force: true, recursive: true });
    }
  }
  const decoded = decodePngRgba(pngBuffer);
  if (!decoded) {
    throw new Error(
      `Icon PNG (${width}x${height}) cannot be resized automatically on this host; please provide a 256x256 or 512x512 PNG.`
    );
  }
  const out = Buffer.alloc(targetSize * targetSize * 4);
  for (let dy = 0; dy < targetSize; dy += 1) {
    const sy0 = Math.floor(dy * decoded.height / targetSize);
    const sy1 = Math.max(
      sy0 + 1,
      Math.floor((dy + 1) * decoded.height / targetSize)
    );
    for (let dx = 0; dx < targetSize; dx += 1) {
      const sx0 = Math.floor(dx * decoded.width / targetSize);
      const sx1 = Math.max(
        sx0 + 1,
        Math.floor((dx + 1) * decoded.width / targetSize)
      );
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          const idx = (sy * decoded.width + sx) * 4;
          r += decoded.pixels[idx];
          g += decoded.pixels[idx + 1];
          b += decoded.pixels[idx + 2];
          a += decoded.pixels[idx + 3];
          count += 1;
        }
      }
      const dstIdx = (dy * targetSize + dx) * 4;
      out[dstIdx] = Math.round(r / count);
      out[dstIdx + 1] = Math.round(g / count);
      out[dstIdx + 2] = Math.round(b / count);
      out[dstIdx + 3] = Math.round(a / count);
    }
  }
  return encodeRgbaPng(targetSize, targetSize, out);
}
function pngToIcoBuffer(pngBuffer) {
  const { width, height } = readPngDimensions(pngBuffer);
  const sizedPng = width > 256 || height > 256 || width !== height ? resizePngBuffer(pngBuffer, Math.min(256, Math.max(width, height))) : pngBuffer;
  const dims = readPngDimensions(sizedPng);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = dims.width >= 256 ? 0 : dims.width;
  entry[1] = dims.height >= 256 ? 0 : dims.height;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(sizedPng.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, sizedPng]);
}
function icnsChunk(type, payload) {
  const header = Buffer.alloc(8);
  header.write(type, 0, "ascii");
  header.writeUInt32BE(8 + payload.length, 4);
  return Buffer.concat([header, payload]);
}
function pngToIcnsBuffer(pngBuffer) {
  const { width, height } = readPngDimensions(pngBuffer);
  const maxDim = Math.max(width, height);
  const chunks = [];
  if (maxDim >= 1024) {
    chunks.push(icnsChunk("ic10", resizePngBuffer(pngBuffer, 1024)));
  }
  if (maxDim >= 512) {
    chunks.push(icnsChunk("ic09", resizePngBuffer(pngBuffer, 512)));
    chunks.push(icnsChunk("ic08", resizePngBuffer(pngBuffer, 256)));
  } else {
    chunks.push(icnsChunk("ic08", resizePngBuffer(pngBuffer, 256)));
    chunks.push(icnsChunk("ic09", resizePngBuffer(pngBuffer, 512)));
  }
  const body = Buffer.concat(chunks);
  const fileHeader = Buffer.alloc(8);
  fileHeader.write("icns", 0, "ascii");
  fileHeader.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([fileHeader, body]);
}
function rasterizeSvgToPng(svgPath, size = 512) {
  const tempDir = path3.join(
    os2.tmpdir(),
    `wdp-svg-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
  );
  mkdirSync2(tempDir, { recursive: true });
  const outPng = path3.join(tempDir, "icon.png");
  try {
    if (process.platform === "darwin" && existsSync3("/usr/bin/qlmanage")) {
      const res = spawnSync(
        "/usr/bin/qlmanage",
        ["-t", "-s", String(size), "-o", tempDir, svgPath],
        { stdio: "ignore" }
      );
      const qlOut = path3.join(tempDir, `${path3.basename(svgPath)}.png`);
      if (res.status === 0 && existsSync3(qlOut)) {
        return resizePngBuffer(readFileSync3(qlOut), size);
      }
    }
    const candidates = [
      ["rsvg-convert", ["-w", String(size), "-h", String(size), svgPath, "-o", outPng]],
      ["resvg", ["-w", String(size), "-h", String(size), svgPath, outPng]],
      ["magick", ["-background", "none", svgPath, "-resize", `${size}x${size}`, outPng]],
      ["inkscape", [svgPath, "--export-type=png", `-w`, String(size), `-h`, String(size), "-o", outPng]]
    ];
    for (const [cmd, args] of candidates) {
      const res = spawnSync(cmd, args, {
        shell: process.platform === "win32",
        stdio: "ignore"
      });
      if (res.status === 0 && existsSync3(outPng)) {
        return resizePngBuffer(readFileSync3(outPng), size);
      }
    }
    if (process.platform === "darwin" && existsSync3("/usr/bin/sips")) {
      const res = spawnSync(
        "/usr/bin/sips",
        ["-s", "format", "png", "-z", String(size), String(size), svgPath, "--out", outPng],
        { stdio: "ignore" }
      );
      if (res.status === 0 && existsSync3(outPng)) {
        return readFileSync3(outPng);
      }
    }
    return null;
  } finally {
    rmSync2(tempDir, { force: true, recursive: true });
  }
}
function generateDefaultPng(size = 512) {
  const pixels = Buffer.alloc(size * size * 4);
  const margin = Math.round(size * 0.08);
  const radius = Math.round(size * 0.22);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const dx = Math.max(margin + radius - x, 0, x - (size - 1 - margin - radius));
      const dy = Math.max(margin + radius - y, 0, y - (size - 1 - margin - radius));
      const inside = x >= margin && x < size - margin && y >= margin && y < size - margin && dx * dx + dy * dy <= radius * radius;
      if (!inside) {
        continue;
      }
      const t = (x + y) / (2 * size);
      pixels[idx] = Math.round(24 + t * 28);
      pixels[idx + 1] = Math.round(92 + t * 70);
      pixels[idx + 2] = Math.round(210 + t * 35);
      pixels[idx + 3] = 255;
      const winLeft = Math.round(size * 0.26);
      const winRight = Math.round(size * 0.74);
      const winTop = Math.round(size * 0.3);
      const winBottom = Math.round(size * 0.7);
      const barBottom = Math.round(size * 0.39);
      if (x >= winLeft && x <= winRight && y >= winTop && y <= winBottom) {
        const border = Math.max(2, Math.round(size * 0.025));
        const onFrame = x < winLeft + border || x > winRight - border || y < barBottom || y > winBottom - border;
        if (onFrame) {
          pixels[idx] = 245;
          pixels[idx + 1] = 248;
          pixels[idx + 2] = 255;
        }
      }
    }
  }
  return encodeRgbaPng(size, size, pixels);
}
function discoverIconPath(cwd, staticDir) {
  const roots = staticDir ? [cwd, staticDir] : [cwd];
  for (const candidate of ICON_CANDIDATES) {
    for (const root of roots) {
      const fullPath = path3.join(root, candidate);
      if (existsSync3(fullPath)) {
        return fullPath;
      }
    }
  }
  return void 0;
}
function buildIcnsFromPng(pngBuffer, pngFilePath, iconsDir, icnsPath) {
  if (process.platform === "darwin" && existsSync3("/usr/bin/sips") && existsSync3("/usr/bin/iconutil")) {
    const iconsetDir = path3.join(iconsDir, "app.iconset");
    mkdirSync2(iconsetDir, { recursive: true });
    const sizes = [
      [16, "16x16"],
      [32, "16x16@2x"],
      [32, "32x32"],
      [64, "32x32@2x"],
      [128, "128x128"],
      [256, "128x128@2x"],
      [256, "256x256"],
      [512, "256x256@2x"],
      [512, "512x512"],
      [1024, "512x512@2x"]
    ];
    let ok = true;
    for (const [px, label] of sizes) {
      const res = spawnSync(
        "/usr/bin/sips",
        ["-z", String(px), String(px), pngFilePath, "--out", path3.join(iconsetDir, `icon_${label}.png`)],
        { stdio: "ignore" }
      );
      if (res.status !== 0) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const iconutilRes = spawnSync(
        "/usr/bin/iconutil",
        ["-c", "icns", iconsetDir, "-o", icnsPath],
        { stdio: "ignore" }
      );
      if (iconutilRes.status === 0 && existsSync3(icnsPath)) {
        return;
      }
    }
  }
  writeFileSync(icnsPath, pngToIcnsBuffer(pngBuffer));
}
function prepareFromPngBuffer(pngBuffer, iconsDir) {
  const dims = readPngDimensions(pngBuffer);
  const normalizedPng = Math.max(dims.width, dims.height) < 256 || dims.width !== dims.height ? resizePngBuffer(pngBuffer, Math.max(256, Math.min(512, Math.max(dims.width, dims.height)))) : pngBuffer;
  const linuxPngPath = path3.join(iconsDir, "icon-512.png");
  writeFileSync(linuxPngPath, normalizedPng);
  const icoPath = path3.join(iconsDir, "icon.ico");
  writeFileSync(icoPath, pngToIcoBuffer(normalizedPng));
  const icnsPath = path3.join(iconsDir, "icon.icns");
  buildIcnsFromPng(normalizedPng, linuxPngPath, iconsDir, icnsPath);
  return {
    linux: linuxPngPath,
    macos: icnsPath,
    png: linuxPngPath,
    windows: icoPath
  };
}
function preparePlatformIcons({
  iconExplicit = false,
  iconPath,
  workDir
}) {
  const iconsDir = path3.join(workDir, ".icons");
  mkdirSync2(iconsDir, { recursive: true });
  if (!iconPath) {
    return prepareFromPngBuffer(generateDefaultPng(512), iconsDir);
  }
  if (!existsSync3(iconPath)) {
    throw new Error(`Icon file not found: ${iconPath}`);
  }
  const ext = path3.extname(iconPath).toLowerCase();
  if (ext === ".ico") {
    const fallback = prepareFromPngBuffer(generateDefaultPng(512), iconsDir);
    return { ...fallback, windows: iconPath };
  }
  if (ext === ".icns") {
    const fallback = prepareFromPngBuffer(generateDefaultPng(512), iconsDir);
    return { ...fallback, macos: iconPath };
  }
  if (ext === ".svg") {
    const rasterized = rasterizeSvgToPng(iconPath, 512);
    if (rasterized) {
      const converted = prepareFromPngBuffer(rasterized, iconsDir);
      return { ...converted, linux: iconPath };
    }
    if (!iconExplicit) {
      const fallback = prepareFromPngBuffer(generateDefaultPng(512), iconsDir);
      return { ...fallback, linux: iconPath };
    }
    return { linux: iconPath, svgRasterizeFailed: true };
  }
  if (ext !== ".png") {
    throw new Error(
      `Unsupported icon format "${ext}". Use .png, .ico, .icns, or .svg.`
    );
  }
  return prepareFromPngBuffer(readFileSync3(iconPath), iconsDir);
}

// src/targets.mjs
var OS_ALIASES = /* @__PURE__ */ new Map([
  ["linux", "linux"],
  ["win", "windows"],
  ["win32", "windows"],
  ["windows", "windows"],
  ["mac", "macos"],
  ["macos", "macos"],
  ["darwin", "macos"]
]);
var VALID_ARCHES = /* @__PURE__ */ new Set(["x64", "arm64", "universal"]);
var ELECTRON_FORMATS = /* @__PURE__ */ new Map([
  [
    "linux",
    /* @__PURE__ */ new Map([
      ["appimage", "AppImage"],
      ["deb", "deb"],
      ["tar.gz", "tar.gz"],
      ["targz", "tar.gz"],
      ["dir", "dir"]
    ])
  ],
  [
    "windows",
    /* @__PURE__ */ new Map([
      ["nsis", "nsis"],
      ["portable", "portable"],
      ["zip", "zip"],
      ["dir", "dir"]
    ])
  ],
  [
    "macos",
    /* @__PURE__ */ new Map([
      ["dmg", "dmg"],
      ["zip", "zip"],
      ["dir", "dir"]
    ])
  ]
]);
var ELECTRON_DEFAULT_FORMAT = /* @__PURE__ */ new Map([
  ["linux", "AppImage"],
  ["windows", "nsis"],
  ["macos", "dmg"]
]);
var TAURI_FORMATS = /* @__PURE__ */ new Map([
  [
    "linux",
    /* @__PURE__ */ new Map([
      ["appimage", "appimage"],
      ["deb", "deb"],
      ["rpm", "rpm"],
      ["dir", "dir"]
    ])
  ],
  [
    "windows",
    /* @__PURE__ */ new Map([
      ["nsis", "nsis"],
      ["msi", "msi"],
      ["dir", "dir"]
    ])
  ],
  [
    "macos",
    /* @__PURE__ */ new Map([
      ["dmg", "dmg"],
      ["app", "app"],
      ["dir", "dir"]
    ])
  ]
]);
var TAURI_DEFAULT_FORMAT = /* @__PURE__ */ new Map([
  ["linux", "appimage"],
  ["windows", "nsis"],
  ["macos", "dmg"]
]);
function hostOsFromPlatform(platform = process.platform) {
  if (platform === "darwin") {
    return "macos";
  }
  if (platform === "win32") {
    return "windows";
  }
  if (platform === "linux") {
    return "linux";
  }
  throw new Error(`Unsupported host platform: ${platform}`);
}
function normalizeTarget(spec, hostPlatform = process.platform, hostArch = process.arch) {
  if (typeof spec !== "string" || spec.trim().length === 0) {
    throw new Error("Target must be a non-empty string");
  }
  const normalized = spec.trim().toLowerCase();
  if (normalized === "current") {
    const osName2 = hostOsFromPlatform(hostPlatform);
    if (!VALID_ARCHES.has(hostArch)) {
      throw new Error(`Unsupported host architecture: ${hostArch}`);
    }
    return { arch: hostArch, id: `${osName2}-${hostArch}`, os: osName2 };
  }
  const dashIndex = normalized.lastIndexOf("-");
  if (dashIndex <= 0 || dashIndex === normalized.length - 1) {
    throw new Error(
      `Invalid target "${spec}". Expected <os>-<arch> (e.g. linux-arm64, windows-x64, macos-arm64) or "current"`
    );
  }
  const rawOs = normalized.slice(0, dashIndex);
  const arch = normalized.slice(dashIndex + 1);
  const osName = OS_ALIASES.get(rawOs);
  if (!osName) {
    throw new Error(`Unsupported target OS in "${spec}"`);
  }
  if (!VALID_ARCHES.has(arch)) {
    throw new Error(`Unsupported target architecture in "${spec}"`);
  }
  if (arch === "universal" && osName !== "macos") {
    throw new Error("universal architecture is only supported for macOS");
  }
  return { arch, id: `${osName}-${arch}`, os: osName };
}
function parseTargets(input, hostPlatform = process.platform, hostArch = process.arch) {
  const rawItems = input == null ? ["current"] : Array.isArray(input) ? input.flatMap((item) => String(item).split(",")) : String(input).split(",");
  const trimmed = rawItems.map((item) => item.trim()).filter(Boolean);
  const list = trimmed.length > 0 ? trimmed : ["current"];
  const seen = /* @__PURE__ */ new Set();
  const targets = [];
  for (const spec of list) {
    const parsed = normalizeTarget(spec, hostPlatform, hostArch);
    if (!seen.has(parsed.id)) {
      seen.add(parsed.id);
      targets.push(parsed);
    }
  }
  return targets;
}
function resolveFormatForTarget(target, requestedFormat, engine) {
  const formatsByOs = engine === "tauri" ? TAURI_FORMATS : ELECTRON_FORMATS;
  const defaultByOs = engine === "tauri" ? TAURI_DEFAULT_FORMAT : ELECTRON_DEFAULT_FORMAT;
  if (!requestedFormat) {
    return defaultByOs.get(target.os);
  }
  const lookup = formatsByOs.get(target.os);
  const resolved = lookup?.get(String(requestedFormat).trim().toLowerCase());
  if (!resolved) {
    const supported = Array.from(new Set(lookup?.values() || [])).join(", ");
    throw new Error(
      `Unsupported format "${requestedFormat}" for ${engine} on ${target.os}. Supported: ${supported}`
    );
  }
  return resolved;
}
function assertTargetBuildSupport({
  engine,
  format,
  hostPlatform = process.platform,
  target
}) {
  if (engine === "electron") {
    if (target.os === "macos" && format === "dmg" && hostPlatform !== "darwin") {
      throw new Error(
        'Building macOS .dmg requires macOS (hdiutil). Use "--format zip" or "--format dir", or build on a macOS runner.'
      );
    }
    return;
  }
  if (engine === "tauri") {
    const currentOs = hostOsFromPlatform(hostPlatform);
    if (target.os !== currentOs) {
      throw new Error(
        `Tauri engine builds native ${currentOs} targets on this host; cross-OS target "${target.id}" requires running on ${target.os} (e.g. GitHub Actions matrix).`
      );
    }
  }
}
function tauriTripleForTarget(target) {
  const table = /* @__PURE__ */ new Map([
    ["macos-arm64", "aarch64-apple-darwin"],
    ["macos-x64", "x86_64-apple-darwin"],
    ["macos-universal", "universal-apple-darwin"],
    ["windows-x64", "x86_64-pc-windows-msvc"],
    ["windows-arm64", "aarch64-pc-windows-msvc"],
    ["linux-x64", "x86_64-unknown-linux-gnu"],
    ["linux-arm64", "aarch64-unknown-linux-gnu"]
  ]);
  const triple = table.get(target.id);
  if (!triple) {
    throw new Error(`No Tauri target triple mapped for ${target.id}`);
  }
  return triple;
}

// src/config.mjs
var DEFAULT_ELECTRON_VERSION = "45.7.0";
var DEFAULT_WINDOW_WIDTH = 1920;
var DEFAULT_WINDOW_HEIGHT = 1080;
var DEFAULT_MIN_WIDTH = 800;
var DEFAULT_MIN_HEIGHT = 600;
var DEFAULT_LIGHT_BG = "#ffffff";
var DEFAULT_DARK_BG = "#0b1220";
var STATIC_DIR_CANDIDATES = [
  "dist",
  "dist/client",
  "build",
  "build/client",
  "out",
  ".output/public"
];
var VALID_ENGINES = /* @__PURE__ */ new Set(["electron", "tauri"]);
var VALID_GPU_MODES = /* @__PURE__ */ new Set(["auto", "hardware", "swiftshader", "disable"]);
var VALID_EXTERNAL_LINKS = /* @__PURE__ */ new Set(["browser", "window", "ignore"]);
var VALID_MODES = /* @__PURE__ */ new Set(["auto", "url", "static"]);
function commandAvailable(command, args = []) {
  const result = spawnSync2(command, args, {
    stdio: "ignore",
    windowsHide: true
  });
  return result.status === 0;
}
function isTauriAvailable(platform = process.platform) {
  const tauriCommand = platform === "win32" ? "tauri.cmd" : "tauri";
  return commandAvailable("cargo", ["--version"]) && (commandAvailable(tauriCommand, ["--version"]) || commandAvailable("cargo", ["tauri", "--version"]));
}
var VALUE_OPTIONS = /* @__PURE__ */ new Map([
  ["--engine", "engine"],
  ["--target", "target"],
  ["--format", "format"],
  ["--mode", "mode"],
  ["--source", "source"],
  ["--url", "url"],
  ["--static-dir", "staticDir"],
  ["--name", "name"],
  ["--app-id", "appId"],
  ["--app-version", "appVersion"],
  ["--icon", "icon"],
  ["--out-dir", "outDir"],
  ["--config", "configPath"],
  ["--build-script", "buildScript"],
  ["--dev-script", "devScript"],
  ["--dev-url", "devUrl"],
  ["--port", "port"],
  ["--width", "width"],
  ["--height", "height"],
  ["--min-width", "minWidth"],
  ["--min-height", "minHeight"],
  ["--title", "title"],
  ["--background", "backgroundColor"],
  ["--gpu", "gpu"],
  ["--external-links", "externalLinks"],
  ["--electron-version", "electronVersion"]
]);
var BOOLEAN_FLAGS = /* @__PURE__ */ new Map([
  ["--help", ["help", true]],
  ["-h", ["help", true]],
  ["--version", ["versionFlag", true]],
  ["-v", ["versionFlag", true]],
  ["--static", ["forceStatic", true]],
  ["--no-build", ["skipBuild", true]],
  ["--no-spa", ["spa", false]],
  ["--fullscreen", ["fullscreen", true]],
  ["--kiosk", ["kiosk", true]],
  ["--show-menu", ["showMenu", true]],
  ["--no-sandbox", ["noSandbox", true]],
  ["--allow-insecure-https", ["allowInsecureHttps", true]]
]);
function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function isKnownFlagToken(token) {
  if (typeof token !== "string") {
    return false;
  }
  if (BOOLEAN_FLAGS.has(token)) {
    return true;
  }
  const eq = token.indexOf("=");
  const name = eq >= 0 ? token.slice(0, eq) : token;
  return VALUE_OPTIONS.has(name);
}
function readOptionValue(args, index) {
  const argument = args[index];
  const sep = argument.indexOf("=");
  if (sep >= 0) {
    return {
      inline: true,
      name: argument.slice(0, sep),
      nextIndex: index,
      value: argument.slice(sep + 1)
    };
  }
  return {
    inline: false,
    name: argument,
    nextIndex: index + 1,
    value: args[index + 1]
  };
}
function parseCliArgs(argv) {
  const args = [...argv];
  let command = "build";
  let commandExplicit = false;
  if (args[0] && !args[0].startsWith("-")) {
    if (args[0] === "build" || args[0] === "dev" || args[0] === "doctor") {
      command = args.shift();
      commandExplicit = true;
    }
  }
  const flags = {
    targets: []
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("-")) {
      if (flags.positionalSource !== void 0) {
        throw new Error(`Unexpected positional argument: ${arg}`);
      }
      flags.positionalSource = arg;
      continue;
    }
    const boolEntry = BOOLEAN_FLAGS.get(arg);
    if (boolEntry) {
      flags[boolEntry[0]] = boolEntry[1];
      continue;
    }
    const { inline, name, nextIndex, value } = readOptionValue(args, index);
    const property = VALUE_OPTIONS.get(name);
    if (!property) {
      throw new Error(`Unknown option: ${name}`);
    }
    if (typeof value !== "string" || value.length === 0 || !inline && isKnownFlagToken(value)) {
      throw new Error(`${name} requires a non-empty value`);
    }
    if (property === "target") {
      flags.targets.push(value);
    } else {
      flags[property] = value;
    }
    index = nextIndex;
  }
  if (flags.targets.length === 0) {
    delete flags.targets;
  }
  if (command === "doctor" && flags.positionalSource !== void 0) {
    throw new Error(`Unexpected argument for doctor: ${flags.positionalSource}`);
  }
  const sourceFlags = [
    flags.url !== void 0 ? "--url" : null,
    flags.staticDir !== void 0 ? "--static-dir" : null,
    flags.source !== void 0 ? "--source" : null,
    flags.positionalSource !== void 0 ? "<source>" : null
  ].filter(Boolean);
  if (sourceFlags.length > 1) {
    throw new Error(
      `Conflicting source arguments (${sourceFlags.join(", ")}). Provide only one source.`
    );
  }
  return { command, commandExplicit, flags };
}
function isHttpUrl(value) {
  if (typeof value !== "string") {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
function formatProductName(packageName) {
  if (!packageName || typeof packageName !== "string") {
    return "Desktop App";
  }
  const base = packageName.startsWith("@") ? packageName.slice(packageName.indexOf("/") + 1) : packageName;
  const words = base.split(/[^a-zA-Z0-9]+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1));
  return words.join(" ") || "Desktop App";
}
function shortHash(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0").slice(0, 6);
}
function defaultAppId(packageName) {
  const withoutScope = String(packageName || "desktop-app").replace(/^@/, "");
  const segments = withoutScope.split(/[/.]+/).map(
    (segment) => segment.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")
  ).filter(Boolean);
  const suffix = segments.join(".") || "app";
  return `com.desktop.${suffix}`;
}
function appIdFromUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.+$/, "");
    const isIpOrLocal = hostname === "localhost" || hostname.includes(":") || /^\d+(?:\.\d+){3}$/.test(hostname) || !hostname.includes(".");
    if (isIpOrLocal) {
      return `com.desktop.host-${shortHash(parsed.origin)}`;
    }
    const labels = hostname.split(".").reverse().map(
      (label) => label.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")
    ).filter(Boolean);
    if (labels.length < 2) {
      return `com.desktop.host-${shortHash(parsed.origin)}`;
    }
    return labels.join(".");
  } catch {
    return "com.desktop.app";
  }
}
function displayNameFromUrl(urlString) {
  try {
    const hostname = new URL(urlString).hostname.replace(/^\[|\]$/g, "");
    if (hostname === "localhost" || hostname.includes(":") || /^\d+(?:\.\d+){3}$/.test(hostname)) {
      return "Desktop App";
    }
    return hostname || "Desktop App";
  } catch {
    return "Desktop App";
  }
}
function sanitizeSlug(name) {
  const slug = String(name || "desktop-app").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "desktop-app";
}
function readJsonFile(filePath, label) {
  try {
    return JSON.parse(readFileSync4(filePath, "utf8"));
  } catch (error) {
    throw new Error(`Invalid ${label} at ${filePath}: ${error.message}`);
  }
}
function parsePositiveInt(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${label} must be a positive integer`);
  }
  return n;
}
function normalizeDesktopLayer(raw, label) {
  if (raw === void 0 || raw === null) {
    return { linux: {}, window: {} };
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new Error(`${label} string shorthand must not be empty`);
    }
    return { linux: {}, source: trimmed, window: {} };
  }
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: expected string or object`);
  }
  const windowObj = isPlainObject(raw.window) ? raw.window : {};
  const linuxObj = isPlainObject(raw.linux) ? raw.linux : {};
  const windowFields = {
    ...raw.width !== void 0 ? { width: raw.width } : {},
    ...raw.height !== void 0 ? { height: raw.height } : {},
    ...raw.minWidth !== void 0 ? { minWidth: raw.minWidth } : {},
    ...raw.minHeight !== void 0 ? { minHeight: raw.minHeight } : {},
    ...raw.title !== void 0 ? { title: raw.title } : {},
    ...raw.backgroundColor !== void 0 ? { backgroundColor: raw.backgroundColor } : {},
    ...raw.fullscreen !== void 0 ? { fullscreen: raw.fullscreen } : {},
    ...raw.kiosk !== void 0 ? { kiosk: raw.kiosk } : {},
    ...raw.showMenu !== void 0 ? { showMenu: raw.showMenu } : {},
    ...windowObj
  };
  const linuxFields = {
    ...raw.gpu !== void 0 ? { gpu: raw.gpu } : {},
    ...raw.noSandbox !== void 0 ? { noSandbox: raw.noSandbox } : {},
    ...raw.category !== void 0 ? { category: raw.category } : {},
    ...linuxObj
  };
  return {
    ...raw,
    linux: linuxFields,
    window: windowFields
  };
}
function mergeDesktopLayers(base, override) {
  return {
    ...base,
    ...override,
    linux: { ...base.linux, ...override.linux },
    window: { ...base.window, ...override.window }
  };
}
function resolveElectronVersion({ cwd, explicitVersion, projectPkg }) {
  if (explicitVersion) {
    return String(explicitVersion);
  }
  const installedPkg = path4.join(cwd, "node_modules", "electron", "package.json");
  if (existsSync4(installedPkg)) {
    try {
      const version = JSON.parse(readFileSync4(installedPkg, "utf8")).version;
      if (typeof version === "string" && version.length > 0) {
        return version;
      }
    } catch {
    }
  }
  const depVersion = projectPkg?.devDependencies?.electron || projectPkg?.dependencies?.electron;
  if (typeof depVersion === "string" && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(depVersion.trim())) {
    return depVersion.trim();
  }
  return DEFAULT_ELECTRON_VERSION;
}
function detectDefaultStaticDir(cwd) {
  for (const candidate of STATIC_DIR_CANDIDATES) {
    if (existsSync4(path4.join(cwd, candidate, "index.html"))) {
      return candidate;
    }
  }
  return "dist";
}
function applyHtmlMetadata(config, { staticDir } = {}) {
  const targetStaticDir = staticDir ?? config.staticDir;
  const meta = discoverProjectMetadata({
    cwd: config.cwd,
    staticDir: config.sourceMode === "url" ? void 0 : targetStaticDir
  });
  const next = {
    ...config,
    window: { ...config.window }
  };
  if (staticDir) {
    next.staticDir = staticDir;
  }
  if (!next.titleExplicit && !next.nameExplicit && meta.title) {
    next.title = meta.title;
  }
  if (!next.iconExplicit) {
    const fileIcon = discoverIconPath(next.cwd, targetStaticDir);
    const metaExt = meta.iconPath ? path4.extname(meta.iconPath).toLowerCase() : "";
    const fileExt = fileIcon ? path4.extname(fileIcon).toLowerCase() : "";
    if (fileIcon && (!meta.iconPath || (metaExt === ".ico" || metaExt === ".icns") && (fileExt === ".png" || fileExt === ".svg"))) {
      next.iconPath = fileIcon;
    } else {
      next.iconPath = meta.iconPath || fileIcon;
    }
  }
  if (!next.window.backgroundExplicit) {
    next.window.lightBackgroundColor = meta.lightBackgroundColor || DEFAULT_LIGHT_BG;
    next.window.darkBackgroundColor = meta.darkBackgroundColor || DEFAULT_DARK_BG;
  }
  return next;
}
function resolveDesktopConfig({
  argv = [],
  cwd,
  hostArch = process.arch,
  hostPlatform = process.platform
}) {
  const { command, flags } = parseCliArgs(argv);
  if (flags.help || flags.versionFlag || command === "doctor") {
    return {
      command,
      help: Boolean(flags.help),
      versionFlag: Boolean(flags.versionFlag)
    };
  }
  const pkgPath = path4.join(cwd, "package.json");
  const projectPkg = existsSync4(pkgPath) ? readJsonFile(pkgPath, "package.json") : {};
  let desktopCfg = normalizeDesktopLayer(
    projectPkg.desktop,
    'package.json "desktop"'
  );
  if (flags.configPath) {
    const resolvedCfgPath = path4.resolve(cwd, flags.configPath);
    if (!existsSync4(resolvedCfgPath)) {
      throw new Error(`Config file not found: ${resolvedCfgPath}`);
    }
    const externalCfg = normalizeDesktopLayer(
      readJsonFile(resolvedCfgPath, "config file"),
      "config file"
    );
    desktopCfg = mergeDesktopLayers(desktopCfg, externalCfg);
  }
  const requestedEngine = flags.engine ?? desktopCfg.engine;
  const engine = String(
    requestedEngine ?? (isTauriAvailable(hostPlatform) ? "tauri" : "electron")
  ).toLowerCase();
  if (!VALID_ENGINES.has(engine)) {
    throw new Error(`Invalid engine "${engine}". Expected "electron" or "tauri".`);
  }
  const rawTargets = flags.targets ?? desktopCfg.targets ?? desktopCfg.target;
  const targets = parseTargets(rawTargets, hostPlatform, hostArch);
  const requestedFormat = flags.format ?? desktopCfg.format;
  const resolvedTargets = targets.map((target) => ({
    ...target,
    format: resolveFormatForTarget(target, requestedFormat, engine)
  }));
  const buildScript = String(
    flags.buildScript ?? desktopCfg.buildScript ?? "build"
  );
  const devScript = String(flags.devScript ?? desktopCfg.devScript ?? "dev");
  const hasBuildScript = Boolean(projectPkg.scripts?.[buildScript]);
  const hasDevScript = Boolean(projectPkg.scripts?.[devScript]);
  const devUrl = flags.devUrl ?? desktopCfg.devUrl;
  if (devUrl && !isHttpUrl(devUrl)) {
    throw new Error(`devUrl must be an http:// or https:// URL: ${devUrl}`);
  }
  const cliMode = flags.mode ? String(flags.mode).toLowerCase() : void 0;
  const cfgMode = desktopCfg.mode ? String(desktopCfg.mode).toLowerCase() : void 0;
  if (cliMode && !VALID_MODES.has(cliMode)) {
    throw new Error(`Invalid mode "${cliMode}". Expected auto, url, or static.`);
  }
  if (cfgMode && !VALID_MODES.has(cfgMode)) {
    throw new Error(`Invalid mode "${cfgMode}". Expected auto, url, or static.`);
  }
  const cliSource = flags.url ?? flags.staticDir ?? flags.source ?? flags.positionalSource;
  if (flags.forceStatic) {
    if (flags.url || cliMode === "url" || cliSource && isHttpUrl(cliSource)) {
      throw new Error("--static cannot be used with a URL source");
    }
  }
  if (flags.url && !isHttpUrl(flags.url)) {
    throw new Error(`--url must be an http:// or https:// URL: ${flags.url}`);
  }
  const desktopSource = desktopCfg.source ?? desktopCfg.url ?? desktopCfg.staticDir;
  let sourceMode;
  let url;
  let staticDir;
  let staticDirExplicit = false;
  if (command === "dev") {
    const hasCliSource = cliSource !== void 0 || Boolean(flags.forceStatic);
    if (hasCliSource) {
      if (flags.url) {
        sourceMode = "url";
        url = flags.url;
      } else if (flags.staticDir || flags.forceStatic) {
        sourceMode = "static";
        const rawDir = flags.staticDir || flags.positionalSource;
        staticDirExplicit = Boolean(rawDir);
        staticDir = rawDir || detectDefaultStaticDir(cwd);
      } else if (isHttpUrl(cliSource)) {
        sourceMode = "url";
        url = cliSource;
      } else {
        sourceMode = "static";
        staticDirExplicit = true;
        staticDir = String(cliSource);
      }
    } else if (cliMode === "static") {
      sourceMode = "static";
      staticDir = detectDefaultStaticDir(cwd);
    } else if (hasDevScript) {
      sourceMode = "dev-auto";
      staticDir = detectDefaultStaticDir(cwd);
    } else if (devUrl) {
      sourceMode = "url";
      url = devUrl;
    } else if (desktopSource !== void 0) {
      if (isHttpUrl(desktopSource)) {
        sourceMode = "url";
        url = desktopSource;
      } else {
        sourceMode = "static";
        staticDirExplicit = true;
        staticDir = String(desktopSource);
      }
    } else {
      sourceMode = "dev-auto";
      staticDir = detectDefaultStaticDir(cwd);
    }
    if (cliMode === "url" && sourceMode !== "url") {
      throw new Error('Mode "url" requires an http:// or https:// URL via --url or --source');
    }
    if (cliMode === "static" && sourceMode === "url") {
      throw new Error('Mode "static" cannot be used with an HTTP URL source');
    }
  } else {
    const rawSource = cliSource ?? (flags.forceStatic ? detectDefaultStaticDir(cwd) : void 0) ?? desktopSource;
    if (flags.url) {
      sourceMode = "url";
      url = flags.url;
    } else if (flags.staticDir || flags.forceStatic) {
      sourceMode = "static";
      const rawDir = flags.staticDir || flags.positionalSource;
      staticDirExplicit = Boolean(rawDir);
      staticDir = rawDir || detectDefaultStaticDir(cwd);
    } else if (rawSource !== void 0) {
      if (isHttpUrl(rawSource)) {
        sourceMode = "url";
        url = rawSource;
      } else {
        sourceMode = "static";
        staticDirExplicit = true;
        staticDir = String(rawSource);
      }
    } else {
      const detected = detectDefaultStaticDir(cwd);
      const hasStaticOutput = existsSync4(path4.join(cwd, detected, "index.html"));
      if (!hasBuildScript && !hasStaticOutput) {
        throw new Error(
          'Could not infer source. Pass a URL or static directory (e.g. "web-desktop https://example.com" or "web-desktop --static-dir ./dist"), or configure "desktop" in package.json.'
        );
      }
      sourceMode = "static";
      staticDir = detected;
    }
    const requestedMode = cliMode ?? (cliSource !== void 0 || flags.forceStatic ? "auto" : cfgMode ?? "auto");
    if (requestedMode === "url" && sourceMode !== "url") {
      throw new Error('Mode "url" requires an http:// or https:// URL via --url or --source');
    }
    if (requestedMode === "static" && sourceMode === "url") {
      throw new Error('Mode "static" cannot be used with an HTTP URL source');
    }
  }
  const nameExplicit = Boolean(
    flags.name ?? desktopCfg.name ?? desktopCfg.productName
  );
  const rawName = flags.name ?? desktopCfg.name ?? desktopCfg.productName ?? (projectPkg.name ? formatProductName(projectPkg.name) : void 0) ?? (url ? displayNameFromUrl(url) : "Desktop App");
  if (typeof rawName !== "string" || rawName.trim().length === 0) {
    throw new Error("Application name must not be empty");
  }
  const name = rawName.trim();
  const appIdExplicit = Boolean(flags.appId ?? desktopCfg.appId);
  const appId = flags.appId ?? desktopCfg.appId ?? (projectPkg.name ? defaultAppId(projectPkg.name) : url ? appIdFromUrl(url) : defaultAppId(name));
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(appId)) {
    throw new Error(`Invalid appId "${appId}"`);
  }
  const slugSource = projectPkg.name || (url ? new URL(url).hostname : void 0) || name;
  const slug = sanitizeSlug(slugSource);
  const version = String(
    flags.appVersion ?? desktopCfg.version ?? projectPkg.version ?? "1.0.0"
  );
  const widthExplicit = flags.width !== void 0 || desktopCfg.window.width !== void 0;
  const heightExplicit = flags.height !== void 0 || desktopCfg.window.height !== void 0;
  const minWidthExplicit = flags.minWidth !== void 0 || desktopCfg.window.minWidth !== void 0;
  const minHeightExplicit = flags.minHeight !== void 0 || desktopCfg.window.minHeight !== void 0;
  let width = parsePositiveInt(
    flags.width ?? desktopCfg.window.width ?? DEFAULT_WINDOW_WIDTH,
    "width"
  );
  let height = parsePositiveInt(
    flags.height ?? desktopCfg.window.height ?? DEFAULT_WINDOW_HEIGHT,
    "height"
  );
  let minWidth = parsePositiveInt(
    flags.minWidth ?? desktopCfg.window.minWidth ?? DEFAULT_MIN_WIDTH,
    "minWidth"
  );
  let minHeight = parsePositiveInt(
    flags.minHeight ?? desktopCfg.window.minHeight ?? DEFAULT_MIN_HEIGHT,
    "minHeight"
  );
  if (widthExplicit && minWidthExplicit && minWidth > width) {
    throw new Error(`minWidth (${minWidth}) cannot exceed width (${width})`);
  }
  if (heightExplicit && minHeightExplicit && minHeight > height) {
    throw new Error(`minHeight (${minHeight}) cannot exceed height (${height})`);
  }
  if (!widthExplicit && minWidthExplicit && minWidth > width) {
    width = minWidth;
  }
  if (!heightExplicit && minHeightExplicit && minHeight > height) {
    height = minHeight;
  }
  if (!minWidthExplicit && minWidth > width) {
    minWidth = width;
  }
  if (!minHeightExplicit && minHeight > height) {
    minHeight = height;
  }
  const rawBg = flags.backgroundColor ?? desktopCfg.window.backgroundColor;
  let backgroundColor = null;
  const backgroundExplicit = rawBg !== void 0;
  if (backgroundExplicit) {
    backgroundColor = normalizeHexColor(rawBg);
    if (!backgroundColor) {
      throw new Error(
        `backgroundColor must be a hex color like #0b1220: ${rawBg}`
      );
    }
  }
  const gpu = String(flags.gpu ?? desktopCfg.linux.gpu ?? "auto").toLowerCase();
  if (!VALID_GPU_MODES.has(gpu)) {
    throw new Error(
      `Invalid --gpu "${gpu}". Expected auto, hardware, swiftshader, or disable.`
    );
  }
  const externalLinks = String(
    flags.externalLinks ?? desktopCfg.externalLinks ?? "browser"
  ).toLowerCase();
  if (!VALID_EXTERNAL_LINKS.has(externalLinks)) {
    throw new Error(
      `Invalid --external-links "${externalLinks}". Expected browser, window, or ignore.`
    );
  }
  const portValue = flags.port ?? desktopCfg.port;
  const port = portValue !== void 0 ? parsePositiveInt(portValue, "port") : void 0;
  if (port !== void 0 && port > 65535) {
    throw new Error("port must be between 1 and 65535");
  }
  const allowInsecureHttps = Boolean(
    flags.allowInsecureHttps ?? desktopCfg.allowInsecureHttps ?? false
  );
  if (engine === "tauri") {
    if (allowInsecureHttps) {
      throw new Error(
        "--allow-insecure-https is only supported with the electron engine"
      );
    }
    const electronOnlyCliFlags = [
      [flags.gpu !== void 0, "--gpu"],
      [flags.noSandbox !== void 0, "--no-sandbox"],
      [flags.showMenu !== void 0, "--show-menu"],
      [flags.electronVersion !== void 0, "--electron-version"]
    ];
    for (const [present, flagName] of electronOnlyCliFlags) {
      if (present) {
        throw new Error(
          `${flagName} is only supported with the electron engine`
        );
      }
    }
  }
  const skipBuild = flags.skipBuild ?? (desktopCfg.build === false ? true : false);
  const spa = flags.spa ?? desktopCfg.spa ?? true;
  const outDirRaw = String(
    flags.outDir ?? desktopCfg.outDir ?? "desktop-release"
  );
  const outDir = path4.resolve(cwd, outDirRaw);
  if (outDir === cwd || outDir === path4.parse(outDir).root) {
    throw new Error(
      `outDir must point to a dedicated output folder, not project root or filesystem root: ${outDirRaw}`
    );
  }
  const rawIcon = flags.icon ?? desktopCfg.icon;
  const iconExplicit = Boolean(rawIcon);
  const iconPath = rawIcon ? path4.resolve(cwd, rawIcon) : void 0;
  const titleExplicit = Boolean(flags.title ?? desktopCfg.window.title);
  const title = String(flags.title ?? desktopCfg.window.title ?? name);
  const baseConfig = {
    allowInsecureHttps,
    appId,
    appIdExplicit,
    author: projectPkg.author,
    buildScript,
    command,
    cwd,
    description: typeof projectPkg.description === "string" && projectPkg.description.length > 0 ? projectPkg.description : `${name} desktop application`,
    devScript,
    devUrl,
    electronVersion: resolveElectronVersion({
      cwd,
      explicitVersion: flags.electronVersion ?? desktopCfg.electronVersion,
      projectPkg
    }),
    engine,
    externalLinks,
    fullscreen: Boolean(
      flags.fullscreen ?? desktopCfg.window.fullscreen ?? false
    ),
    hasBuildScript,
    hasDevScript,
    iconExplicit,
    iconPath,
    kiosk: Boolean(flags.kiosk ?? desktopCfg.window.kiosk ?? false),
    linux: {
      category: String(desktopCfg.linux.category ?? "Utility"),
      gpu,
      noSandbox: Boolean(flags.noSandbox ?? desktopCfg.linux.noSandbox ?? false)
    },
    name,
    nameExplicit,
    outDir,
    port,
    showMenu: Boolean(flags.showMenu ?? desktopCfg.window.showMenu ?? false),
    skipBuild,
    slug,
    sourceMode,
    spa: Boolean(spa),
    staticDir: staticDir ? path4.resolve(cwd, staticDir) : void 0,
    staticDirExplicit,
    targets: resolvedTargets,
    title,
    titleExplicit,
    url,
    version,
    window: {
      backgroundColor,
      backgroundExplicit,
      darkBackgroundColor: DEFAULT_DARK_BG,
      height,
      heightExplicit,
      lightBackgroundColor: DEFAULT_LIGHT_BG,
      minHeight,
      minHeightExplicit,
      minWidth,
      minWidthExplicit,
      width,
      widthExplicit
    }
  };
  return applyHtmlMetadata(baseConfig);
}

// src/engines/electron/index.mjs
import { spawn, spawnSync as spawnSync3 } from "node:child_process";
import {
  cpSync,
  existsSync as existsSync5,
  mkdirSync as mkdirSync3,
  mkdtempSync,
  readdirSync as readdirSync2,
  rmSync as rmSync3,
  statSync as statSync2,
  writeFileSync as writeFileSync2
} from "node:fs";
import os3 from "node:os";
import path5 from "node:path";

// src/engines/electron/main-template.mjs
function deterministicPort(appId) {
  let hash = 2166136261;
  for (let i = 0; i < appId.length; i += 1) {
    hash ^= appId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 41e3 + (hash >>> 0) % 18e3;
}
function createElectronMainScript(config) {
  const payload = {
    allowInsecureHttps: Boolean(config.allowInsecureHttps),
    appId: config.appId,
    externalLinks: config.externalLinks || "browser",
    fullscreen: Boolean(config.fullscreen),
    kiosk: Boolean(config.kiosk),
    linux: {
      gpu: config.linux?.gpu || "auto",
      noSandbox: Boolean(config.linux?.noSandbox)
    },
    mode: config.mode,
    preferredPort: config.port ?? deterministicPort(config.appId),
    showMenu: Boolean(config.showMenu),
    spa: config.spa !== false,
    title: config.title,
    url: config.url || null,
    window: {
      backgroundColor: config.window?.backgroundColor || null,
      darkBackgroundColor: config.window?.darkBackgroundColor || "#0b1220",
      height: config.window?.height || 1080,
      heightExplicit: Boolean(config.window?.heightExplicit),
      lightBackgroundColor: config.window?.lightBackgroundColor || "#ffffff",
      minHeight: config.window?.minHeight || 600,
      minHeightExplicit: Boolean(config.window?.minHeightExplicit),
      minWidth: config.window?.minWidth || 800,
      minWidthExplicit: Boolean(config.window?.minWidthExplicit),
      width: config.window?.width || 1920,
      widthExplicit: Boolean(config.window?.widthExplicit)
    }
  };
  return `// Generated by web-desktop-packager
"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { app, BrowserWindow, nativeTheme, screen, shell } = require("electron");

const CONFIG = ${JSON.stringify(payload, null, 2)};

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".htm": "text/html; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".mvt": "application/vnd.mapbox-vector-tile",
  ".otf": "font/otf",
  ".pbf": "application/x-protobuf",
  ".png": "image/png",
  ".svg": "image/svg+xml; charset=utf-8",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8"
};

function hasAccessibleRenderNode() {
  try {
    const entries = fs.readdirSync("/dev/dri");
    for (const entry of entries) {
      if (!entry.startsWith("renderD")) {
        continue;
      }
      try {
        fs.accessSync(
          path.join("/dev/dri", entry),
          fs.constants.R_OK | fs.constants.W_OK
        );
        return true;
      } catch {}
    }
  } catch {}
  return false;
}

function hasBundledSwiftShader() {
  const execDir = path.dirname(process.execPath);
  return (
    fs.existsSync(path.join(execDir, "libvk_swiftshader.so")) ||
    fs.existsSync(path.join(execDir, "swiftshader", "libGLESv2.so")) ||
    fs.existsSync(path.join(execDir, "libGLESv2.so"))
  );
}

if (process.platform === "linux") {
  const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
  if (
    process.env.DESKTOP_NO_SANDBOX === "1" ||
    CONFIG.linux.noSandbox ||
    isRoot
  ) {
    app.commandLine.appendSwitch("no-sandbox");
  }

  let gpuMode = String(
    process.env.DESKTOP_GPU || CONFIG.linux.gpu || "auto"
  ).toLowerCase();

  if (gpuMode === "auto" && !hasAccessibleRenderNode() && hasBundledSwiftShader()) {
    gpuMode = "swiftshader";
  }

  if (gpuMode === "disable") {
    app.disableHardwareAcceleration();
  } else if (gpuMode === "swiftshader") {
    app.commandLine.appendSwitch("ignore-gpu-blocklist");
    app.commandLine.appendSwitch("enable-unsafe-swiftshader");
    app.commandLine.appendSwitch("use-gl", "angle");
    app.commandLine.appendSwitch("use-angle", "swiftshader-webgl");
  }
}

function resolveBackgroundColor() {
  if (CONFIG.window.backgroundColor) {
    return CONFIG.window.backgroundColor;
  }
  return nativeTheme.shouldUseDarkColors
    ? CONFIG.window.darkBackgroundColor || "#0b1220"
    : CONFIG.window.lightBackgroundColor || "#ffffff";
}

function getWindowOptions(forChild = false) {
  const winCfg = CONFIG.window;
  let width = winCfg.width;
  let height = winCfg.height;
  let minWidth = winCfg.minWidth;
  let minHeight = winCfg.minHeight;
  let x;
  let y;

  try {
    const workArea = screen.getPrimaryDisplay().workArea;
    if (workArea && workArea.width > 0 && workArea.height > 0) {
      if (!winCfg.widthExplicit) {
        width = Math.min(width, workArea.width);
      }
      if (!winCfg.heightExplicit) {
        height = Math.min(height, workArea.height);
      }
      if (!winCfg.minWidthExplicit) {
        minWidth = Math.min(minWidth, width, workArea.width);
      } else if (!winCfg.widthExplicit && width < minWidth) {
        width = minWidth;
      }
      if (!winCfg.minHeightExplicit) {
        minHeight = Math.min(minHeight, height, workArea.height);
      } else if (!winCfg.heightExplicit && height < minHeight) {
        height = minHeight;
      }
      if (!forChild && !CONFIG.fullscreen && !CONFIG.kiosk) {
        x = Math.round(workArea.x + Math.max(0, (workArea.width - width) / 2));
        y = Math.round(workArea.y + Math.max(0, (workArea.height - height) / 2));
      }
    }
  } catch {}

  if (!winCfg.minWidthExplicit && minWidth > width) {
    minWidth = width;
  }
  if (!winCfg.minHeightExplicit && minHeight > height) {
    minHeight = height;
  }

  return {
    width,
    height,
    minWidth,
    minHeight,
    ...(x !== undefined && y !== undefined ? { x, y } : { center: true }),
    title: CONFIG.title,
    backgroundColor: resolveBackgroundColor(),
    fullscreen: CONFIG.fullscreen,
    kiosk: CONFIG.kiosk,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  };
}

function resolveStaticFile(staticRoot, requestUrl) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(requestUrl || "/", "http://127.0.0.1").pathname);
  } catch {
    return null;
  }
  if (pathname.includes("\\0")) {
    return null;
  }
  const segments = pathname.split(/[\\\\/]+/).filter(Boolean);
  if (segments.includes("..")) {
    return null;
  }

  let candidate = path.join(staticRoot, ...segments);
  try {
    const stat = fs.statSync(candidate);
    if (stat.isDirectory()) {
      candidate = path.join(candidate, "index.html");
    }
  } catch {
    // Missing file may fall back to SPA index.html below.
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }
  if (CONFIG.spa && !path.extname(pathname)) {
    const fallback = path.join(staticRoot, "index.html");
    if (fs.existsSync(fallback)) {
      return fallback;
    }
  }
  return null;
}

function startStaticServer(staticRoot) {
  const server = http.createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.statusCode = 405;
      res.end("Method Not Allowed");
      return;
    }

    const filePath = resolveStaticFile(staticRoot, req.url || "/");
    if (!filePath) {
      res.statusCode = 404;
      res.end("Not Found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const data = fs.readFileSync(filePath);
    const cacheControl = ext === ".html" ? "no-cache" : "public, max-age=3600";

    const range = req.headers.range;
    if (typeof range === "string" && range.startsWith("bytes=")) {
      const match = /^bytes=(\\d*)-(\\d*)$/.exec(range);
      if (match) {
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1;
        if (start <= end && start < data.length) {
          const chunk = data.subarray(start, end + 1);
          res.writeHead(206, {
            "Accept-Ranges": "bytes",
            "Cache-Control": cacheControl,
            "Content-Length": String(chunk.length),
            "Content-Range": \`bytes \${start}-\${end}/\${data.length}\`,
            "Content-Type": contentType
          });
          res.end(req.method === "HEAD" ? undefined : chunk);
          return;
        }
      }
    }

    res.writeHead(200, {
      "Accept-Ranges": "bytes",
      "Cache-Control": cacheControl,
      "Content-Length": String(data.length),
      "Content-Type": contentType
    });
    res.end(req.method === "HEAD" ? undefined : data);
  });

  const listenOnPort = (port) =>
    new Promise((resolve, reject) => {
      const onError = (err) => {
        server.removeListener("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        const addr = server.address();
        resolve(\`http://127.0.0.1:\${addr.port}/\`);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, "127.0.0.1");
    });

  return listenOnPort(CONFIG.preferredPort)
    .catch((err) => {
      if (err && err.code === "EADDRINUSE") {
        return listenOnPort(0);
      }
      throw err;
    })
    .then((url) => ({ server, url }));
}

let primaryOrigin = null;

function setupWindow(window) {
  if (!CONFIG.showMenu && process.platform !== "darwin") {
    window.removeMenu();
  }

  window.webContents.setWindowOpenHandler(({ url }) => {
    let targetOrigin = null;
    try {
      targetOrigin = new URL(url).origin;
    } catch {
      targetOrigin = null;
    }

    const isSameOrigin =
      url === "about:blank" ||
      (primaryOrigin && targetOrigin === primaryOrigin);

    if (isSameOrigin) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: getWindowOptions(true)
      };
    }

    if (
      CONFIG.externalLinks === "browser" &&
      (url.startsWith("http://") || url.startsWith("https://"))
    ) {
      setImmediate(() => {
        void shell.openExternal(url);
      });
      return { action: "deny" };
    }

    if (CONFIG.externalLinks === "window") {
      return {
        action: "allow",
        overrideBrowserWindowOptions: getWindowOptions(true)
      };
    }

    return { action: "deny" };
  });
}

function createMainWindow(appUrl) {
  const mainWindow = new BrowserWindow(getWindowOptions(false));

  mainWindow.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, validatedURL) => {
      console.error(
        \`DESKTOP_LOAD_FAILED code=\${errorCode} description=\${errorDescription} url=\${validatedURL}\`
      );
    }
  );

  mainWindow.webContents.once("did-finish-load", () => {
    console.log(\`DESKTOP_LOAD_FINISHED url=\${appUrl}\`);
  });

  console.log(\`DESKTOP_LOAD_URL url=\${appUrl}\`);
  void mainWindow.loadURL(appUrl);

  const quitAfterMs = Number(process.env.DESKTOP_QUIT_AFTER_MS || 0);
  if (quitAfterMs > 0) {
    setTimeout(() => app.quit(), quitAfterMs);
  }
}

app.on("browser-window-created", (_event, window) => {
  setupWindow(window);
});

async function start() {
  await app.whenReady();

  let appUrl = process.env.DESKTOP_URL || CONFIG.url;
  if (!appUrl && CONFIG.mode === "static") {
    const staticRoot = path.join(__dirname, "web-dist");
    const { server, url } = await startStaticServer(staticRoot);
    app.once("will-quit", () => {
      server.close();
    });
    appUrl = url;
  }

  if (!appUrl) {
    throw new Error("No target URL or static bundle configured");
  }

  try {
    primaryOrigin = new URL(appUrl).origin;
  } catch {
    primaryOrigin = null;
  }

  if (CONFIG.allowInsecureHttps && primaryOrigin) {
    app.on("certificate-error", (event, _webContents, requestUrl, _error, _certificate, callback) => {
      try {
        if (new URL(requestUrl).origin === primaryOrigin) {
          event.preventDefault();
          callback(true);
          return;
        }
      } catch {}
      callback(false);
    });
  }

  createMainWindow(appUrl);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow(appUrl);
    }
  });
}

start().catch((error) => {
  console.error(error);
  app.exit(1);
});

app.on("window-all-closed", () => {
  if (!app.isPackaged || process.platform !== "darwin") {
    app.quit();
  }
});
`;
}

// src/engines/electron/index.mjs
var IGNORED_ARTIFACT_SUFFIXES = [".blockmap", ".yml", ".yaml"];
function createWorkDir(prefix) {
  return mkdtempSync(path5.join(os3.tmpdir(), prefix));
}
function registerSignalCleanup(onSignal) {
  const handler = () => onSignal();
  process.once("SIGINT", handler);
  process.once("SIGTERM", handler);
  return () => {
    process.off("SIGINT", handler);
    process.off("SIGTERM", handler);
  };
}
function shouldDisableLinuxSandbox({
  config,
  electronBin,
  environment = process.env,
  spawnSyncFn = spawnSync3
}) {
  if (config.linux?.noSandbox || environment.DESKTOP_NO_SANDBOX === "1" || environment.ELECTRON_DISABLE_SANDBOX === "1" || typeof process.getuid === "function" && process.getuid() === 0) {
    return true;
  }
  const sandboxHelper = path5.join(path5.dirname(electronBin), "chrome-sandbox");
  if (!existsSync5(sandboxHelper)) {
    return false;
  }
  try {
    const stat = statSync2(sandboxHelper);
    const hasSuidRoot = stat.uid === 0 && (stat.mode & 2048) !== 0;
    if (hasSuidRoot) {
      return false;
    }
    const probe = spawnSyncFn("unshare", ["-Ur", "true"], { stdio: "ignore" });
    return probe.status !== 0;
  } catch {
    return true;
  }
}
function writeElectronStagingProject({ config, mode, url, workDir }) {
  if (mode === "static") {
    if (!config.staticDir || !existsSync5(path5.join(config.staticDir, "index.html"))) {
      throw new Error(
        `Static directory is missing index.html: ${config.staticDir}`
      );
    }
    const resolvedStatic = path5.resolve(config.staticDir);
    const resolvedCwd = path5.resolve(config.cwd);
    const resolvedOut = path5.resolve(config.outDir);
    const isCwdStatic = resolvedStatic === resolvedCwd;
    cpSync(config.staticDir, path5.join(workDir, "web-dist"), {
      dereference: true,
      filter(src) {
        const resolvedSrc = path5.resolve(src);
        if (resolvedSrc === resolvedOut || resolvedSrc.startsWith(`${resolvedOut}${path5.sep}`)) {
          return false;
        }
        if (isCwdStatic) {
          const rel = path5.relative(resolvedStatic, resolvedSrc);
          const first = rel.split(path5.sep)[0];
          if (first === ".git" || first === "node_modules") {
            return false;
          }
        }
        return true;
      },
      recursive: true
    });
  }
  writeFileSync2(
    path5.join(workDir, "package.json"),
    `${JSON.stringify(
      {
        author: config.author || "Desktop App",
        description: config.description,
        desktopName: config.appId,
        main: "main.cjs",
        name: config.slug,
        private: true,
        version: config.version
      },
      null,
      2
    )}
`
  );
  writeFileSync2(
    path5.join(workDir, "main.cjs"),
    createElectronMainScript({
      ...config,
      mode,
      url
    })
  );
}
function collectDeliverableFiles(targetOutDir, producedPaths) {
  const files = [];
  for (const filePath of producedPaths) {
    if (!existsSync5(filePath)) {
      continue;
    }
    const lower = filePath.toLowerCase();
    if (IGNORED_ARTIFACT_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
      continue;
    }
    files.push(filePath);
  }
  if (files.length > 0) {
    return files;
  }
  if (!existsSync5(targetOutDir)) {
    return [];
  }
  for (const entry of readdirSync2(targetOutDir, { withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const lower = entry.name.toLowerCase();
    if (IGNORED_ARTIFACT_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
      continue;
    }
    files.push(path5.join(targetOutDir, entry.name));
  }
  return files;
}
function findUnpackedDir(targetOutDir) {
  if (!existsSync5(targetOutDir)) {
    return void 0;
  }
  for (const entry of readdirSync2(targetOutDir, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.name.startsWith(".") && !entry.name.startsWith("__")) {
      return path5.join(targetOutDir, entry.name);
    }
  }
  return void 0;
}
function platformAndArchForElectron(eb, target) {
  const platformMap = {
    linux: eb.Platform.LINUX,
    macos: eb.Platform.MAC,
    windows: eb.Platform.WINDOWS
  };
  const archMap = {
    arm64: eb.Arch.arm64,
    universal: eb.Arch.universal,
    x64: eb.Arch.x64
  };
  return {
    arch: archMap[target.arch],
    platform: platformMap[target.os]
  };
}
async function buildElectron(config, deps = {}) {
  const workDir = createWorkDir("wdp-electron-");
  const detachSignals = registerSignalCleanup(() => {
    rmSync3(workDir, { force: true, recursive: true });
    process.exit(130);
  });
  try {
    writeElectronStagingProject({
      config,
      mode: config.sourceMode,
      url: config.url,
      workDir
    });
    const icons = preparePlatformIcons({
      iconExplicit: config.iconExplicit,
      iconPath: config.iconPath,
      workDir
    });
    if (icons.svgRasterizeFailed && config.targets.some((t) => t.os === "windows" || t.os === "macos")) {
      throw new Error(
        `Cannot rasterize SVG icon "${config.iconPath}" on this host for Windows/macOS. Install rsvg-convert / ImageMagick / Inkscape, or provide a .png icon.`
      );
    }
    const eb = deps.electronBuilder || resolveElectronBuilder().electronBuilder;
    mkdirSync3(config.outDir, { recursive: true });
    const artifacts = [];
    const hasMacSigningEnv = Boolean(
      process.env.CSC_LINK || process.env.CSC_NAME
    );
    for (const target of config.targets) {
      assertTargetBuildSupport({
        engine: "electron",
        format: target.format,
        hostPlatform: deps.hostPlatform || process.platform,
        target
      });
      const targetOutDir = path5.join(workDir, "eb-out", target.id);
      const { arch, platform } = platformAndArchForElectron(eb, target);
      const cachedDist = findCachedElectronDist({
        arch: target.arch,
        cwd: config.cwd,
        hostArch: deps.hostArch || process.arch,
        hostPlatform: deps.hostPlatform || process.platform,
        targetPlatform: electronPlatformName(target.os),
        version: config.electronVersion
      });
      const builderConfig = {
        appId: config.appId,
        artifactName: `\${productName}-\${version}-${target.id}.\${ext}`,
        asar: true,
        buildDependenciesFromSource: false,
        directories: { output: targetOutDir },
        ...cachedDist ? { electronDist: cachedDist } : {},
        electronVersion: config.electronVersion,
        files: [
          "main.cjs",
          "package.json",
          ...config.sourceMode === "static" ? ["web-dist/**/*"] : []
        ],
        linux: {
          category: config.linux.category,
          ...config.linux.noSandbox ? { executableArgs: ["--no-sandbox"] } : {},
          syncDesktopName: true,
          ...icons.linux ? { icon: icons.linux } : {}
        },
        mac: {
          ...!hasMacSigningEnv ? { identity: null } : {},
          ...icons.macos ? { icon: icons.macos } : {}
        },
        nodeGypRebuild: false,
        npmRebuild: false,
        productName: config.name,
        win: {
          ...icons.windows ? { icon: icons.windows } : {}
        }
      };
      const produced = await eb.build({
        config: builderConfig,
        projectDir: workDir,
        publish: "never",
        targets: platform.createTarget(target.format, arch)
      });
      if (target.format === "dir") {
        const unpacked = findUnpackedDir(targetOutDir);
        if (!unpacked) {
          throw new Error(
            `Expected unpacked output directory for ${target.id}, none found.`
          );
        }
        const destDir = path5.join(
          config.outDir,
          `${config.name}-${config.version}-${target.id}`
        );
        rmSync3(destDir, { force: true, recursive: true });
        cpSync(unpacked, destDir, { recursive: true, verbatimSymlinks: true });
        artifacts.push(destDir);
      } else {
        const files = collectDeliverableFiles(targetOutDir, produced || []);
        for (const srcFile of files) {
          const destFile = path5.join(config.outDir, path5.basename(srcFile));
          cpSync(srcFile, destFile, { force: true, verbatimSymlinks: true });
          artifacts.push(destFile);
        }
      }
    }
    return artifacts;
  } finally {
    detachSignals();
    rmSync3(workDir, { force: true, recursive: true });
  }
}
async function devElectron(config, {
  devUrl,
  ensureBinary = ensureHostElectronBinary,
  environment = process.env,
  platform = process.platform,
  spawnProcess = spawn,
  spawnSyncFn = spawnSync3
} = {}) {
  const workDir = createWorkDir("wdp-electron-dev-");
  let activeChild = null;
  const detachSignals = registerSignalCleanup(() => {
    if (activeChild && activeChild.exitCode === null) {
      activeChild.kill("SIGTERM");
    } else {
      rmSync3(workDir, { force: true, recursive: true });
      process.exit(130);
    }
  });
  try {
    const mode = devUrl ? "url" : config.sourceMode;
    writeElectronStagingProject({
      config,
      mode,
      url: devUrl || config.url,
      workDir
    });
    const electronBin = await ensureBinary({
      cwd: config.cwd,
      environment,
      platform,
      version: config.electronVersion
    });
    const env = { ...environment };
    delete env.ELECTRON_RUN_AS_NODE;
    const electronArgs = [workDir];
    if (platform === "linux" && shouldDisableLinuxSandbox({
      config,
      electronBin,
      environment: env,
      spawnSyncFn
    })) {
      electronArgs.push("--no-sandbox");
      env.ELECTRON_DISABLE_SANDBOX = "1";
    }
    await new Promise((resolve, reject) => {
      const child = spawnProcess(electronBin, electronArgs, {
        cwd: config.cwd,
        env,
        stdio: "inherit"
      });
      activeChild = child;
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0 || signal === "SIGINT" || signal === "SIGTERM") {
          resolve();
        } else {
          reject(new Error(`Electron exited with ${signal || code}`));
        }
      });
    });
  } finally {
    detachSignals();
    rmSync3(workDir, { force: true, recursive: true });
  }
}

// src/engines/tauri/index.mjs
import { spawn as spawn2, spawnSync as spawnSync4 } from "node:child_process";
import {
  cpSync as cpSync2,
  existsSync as existsSync6,
  mkdirSync as mkdirSync4,
  mkdtempSync as mkdtempSync2,
  readdirSync as readdirSync3,
  readFileSync as readFileSync5,
  rmSync as rmSync4,
  statSync as statSync3,
  writeFileSync as writeFileSync3
} from "node:fs";
import os4 from "node:os";
import path6 from "node:path";

// src/engines/tauri/template.mjs
function sanitizeCrateName(slug) {
  let cleaned = String(slug || "desktop_app").toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!cleaned || /^[0-9]/.test(cleaned)) {
    cleaned = `app_${cleaned || "desktop"}`;
  }
  return cleaned;
}
function hexToRgbaTuple(hex, fallback = [255, 255, 255, 255]) {
  if (typeof hex !== "string") {
    return fallback;
  }
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(clean)) {
    return fallback;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const a = clean.length === 8 ? Number.parseInt(clean.slice(6, 8), 16) : 255;
  return [r, g, b, a];
}
function colorExpr(rgba) {
  return `tauri::webview::Color(${rgba[0]}, ${rgba[1]}, ${rgba[2]}, ${rgba[3]})`;
}
function createCargoToml({ crateName, description, version }) {
  return `[package]
name = ${JSON.stringify(crateName)}
version = ${JSON.stringify(version)}
description = ${JSON.stringify(description)}
edition = "2021"

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "2", features = [] }
`;
}
function createBuildRs() {
  return `fn main() {
    tauri_build::build();
}
`;
}
function createMainRs({
  backgroundColor,
  backgroundExplicit = false,
  darkBackgroundColor = "#0b1220",
  externalLinks = "browser",
  fullscreen = false,
  height = 1080,
  heightExplicit = false,
  kiosk = false,
  lightBackgroundColor = "#ffffff",
  minHeight = 600,
  minHeightExplicit = false,
  minWidth = 800,
  minWidthExplicit = false,
  mode = "static",
  title,
  url,
  width = 1920,
  widthExplicit = false
}) {
  const webviewExpr = mode === "url" ? `tauri::WebviewUrl::External(${JSON.stringify(url)}.parse().expect("valid desktop URL"))` : `tauri::WebviewUrl::App("index.html".into())`;
  const explicitBg = backgroundColor ? hexToRgbaTuple(backgroundColor) : null;
  const lightBg = hexToRgbaTuple(lightBackgroundColor, [255, 255, 255, 255]);
  const darkBg = hexToRgbaTuple(darkBackgroundColor, [11, 18, 32, 255]);
  const initialBgExpr = colorExpr(explicitBg || lightBg);
  const isFullscreen = Boolean(fullscreen || kiosk);
  const decorationsCall = kiosk ? `
                .decorations(false)` : "";
  const fullscreenCall = isFullscreen ? `
                .fullscreen(true)` : "";
  const visibleCall = isFullscreen ? "" : `
                .visible(false)`;
  let newWindowBlock = "";
  if (externalLinks !== "window") {
    let originCheck;
    if (mode === "url" && url) {
      const parsed = new URL(url);
      const portExpr = parsed.port ? `Some(${Number(parsed.port)})` : "None";
      const explicitDefaultPort = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
      originCheck = `let same_origin = target_url.scheme() == ${JSON.stringify(
        parsed.protocol.replace(":", "")
      )} && target_url.host_str() == Some(${JSON.stringify(
        parsed.hostname
      )}) && (target_url.port() == ${portExpr} || target_url.port_or_known_default() == Some(${Number(
        explicitDefaultPort
      )}));`;
    } else {
      originCheck = `let same_origin = (target_url.scheme() == "tauri" && target_url.host_str() == Some("localhost")) || ((target_url.scheme() == "http" || target_url.scheme() == "https") && target_url.host_str() == Some("tauri.localhost"));`;
    }
    const crossOriginAction = externalLinks === "browser" ? `if target_url.scheme() == "http" || target_url.scheme() == "https" {
                    open_external_url(target_url.as_str());
                }
                tauri::webview::NewWindowResponse::Deny` : `tauri::webview::NewWindowResponse::Deny`;
    newWindowBlock = `
                .on_new_window(move |target_url, _features| {
                    ${originCheck}
                    if same_origin || target_url.as_str() == "about:blank" {
                        return tauri::webview::NewWindowResponse::Allow;
                    }
                    ${crossOriginAction}
                })`;
  }
  const openExternalHelper = externalLinks === "browser" ? `fn open_external_url(url: &str) {
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn();
    }
}

` : "";
  const themeBackgroundBlock = backgroundExplicit && explicitBg ? "" : `
            let resolved_bg = match window.theme() {
                Ok(tauri::Theme::Dark) => ${colorExpr(darkBg)},
                _ => ${colorExpr(lightBg)},
            };
            let _ = window.set_background_color(Some(resolved_bg));`;
  const targetOuterWExpr = widthExplicit ? `${Number(width)}.0 + frame_w` : `${Number(width)}.0_f64.min(wa_w)`;
  const targetOuterHExpr = heightExplicit ? `${Number(height)}.0 + frame_h` : `${Number(height)}.0_f64.min(wa_h)`;
  const finalMinWExpr = minWidthExplicit ? `${Number(minWidth)}.0` : `${Number(minWidth)}.0_f64.min(final_inner_w).min((wa_w - frame_w).max(1.0))`;
  const finalMinHExpr = minHeightExplicit ? `${Number(minHeight)}.0` : `${Number(minHeight)}.0_f64.min(final_inner_h).min((wa_h - frame_h).max(1.0))`;
  const resizeAndShowBlock = isFullscreen ? "" : `
            if let Ok(Some(monitor)) = window.primary_monitor() {
                let scale = monitor.scale_factor();
                let wa = monitor.work_area();
                let wa_w = (wa.size.width as f64 / scale).floor().max(1.0);
                let wa_h = (wa.size.height as f64 / scale).floor().max(1.0);
                let wa_x = wa.position.x as f64 / scale;
                let wa_y = wa.position.y as f64 / scale;

                let frame_w = match (window.outer_size(), window.inner_size()) {
                    (Ok(outer), Ok(inner)) if outer.width >= inner.width => {
                        (outer.width - inner.width) as f64 / scale
                    }
                    _ => 0.0,
                };
                let frame_h = match (window.outer_size(), window.inner_size()) {
                    (Ok(outer), Ok(inner)) if outer.height >= inner.height => {
                        (outer.height - inner.height) as f64 / scale
                    }
                    _ => 0.0,
                };

                let target_outer_w = ${targetOuterWExpr};
                let target_outer_h = ${targetOuterHExpr};
                let final_inner_w = (target_outer_w - frame_w).max(1.0);
                let final_inner_h = (target_outer_h - frame_h).max(1.0);
                let final_min_w = ${finalMinWExpr};
                let final_min_h = ${finalMinHExpr};

                let _ = window.set_min_size(Some(tauri::LogicalSize::new(final_min_w, final_min_h)));
                let _ = window.set_size(tauri::LogicalSize::new(final_inner_w, final_inner_h));
                let pos_x = wa_x + ((wa_w - target_outer_w).max(0.0) / 2.0);
                let pos_y = wa_y + ((wa_h - target_outer_h).max(0.0) / 2.0);
                let _ = window.set_position(tauri::LogicalPosition::new(pos_x, pos_y));
            }
            let _ = window.show();`;
  return `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

${openExternalHelper}fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let window = tauri::WebviewWindowBuilder::new(app, "main", ${webviewExpr})
                .title(${JSON.stringify(title)})
                .inner_size(${Number(width)}.0, ${Number(height)}.0)
                .min_inner_size(${Number(minWidth)}.0, ${Number(minHeight)}.0)
                .background_color(${initialBgExpr})${decorationsCall}${fullscreenCall}${visibleCall}${newWindowBlock}
                .center()
                .build()?;${themeBackgroundBlock}${resizeAndShowBlock}
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
`;
}
function createTauriConfig({
  appId,
  bundleTargets,
  devUrl,
  frontendDist,
  icons,
  name,
  version
}) {
  const config = {
    $schema: "https://schema.tauri.app/config/2",
    app: {
      windows: []
    },
    build: {
      ...devUrl ? { devUrl } : {},
      ...frontendDist ? { frontendDist } : {}
    },
    bundle: {
      active: bundleTargets !== "none",
      icon: icons,
      ...Array.isArray(bundleTargets) ? { targets: bundleTargets } : {}
    },
    identifier: appId,
    productName: name,
    version
  };
  return `${JSON.stringify(config, null, 2)}
`;
}

// src/engines/tauri/index.mjs
function registerSignalCleanup2(onSignal) {
  const handler = () => onSignal();
  process.once("SIGINT", handler);
  process.once("SIGTERM", handler);
  return () => {
    process.off("SIGINT", handler);
    process.off("SIGTERM", handler);
  };
}
async function withDirectoryLock(lockDir, fn) {
  const maxAttempts = 600;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      mkdirSync4(lockDir);
      break;
    } catch (error) {
      if (error?.code !== "EEXIST") {
        throw error;
      }
      try {
        const ageMs = Date.now() - statSync3(lockDir).mtimeMs;
        if (ageMs > 30 * 60 * 1e3) {
          rmSync4(lockDir, { force: true, recursive: true });
          continue;
        }
      } catch {
        continue;
      }
      if (attempt === maxAttempts - 1) {
        throw new Error(`Timed out waiting for Tauri build cache lock: ${lockDir}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync4(lockDir, { force: true, recursive: true });
  }
}
function resolveTauriCli(cwd, probeCommand = spawnSync4) {
  const binName = process.platform === "win32" ? "tauri.cmd" : "tauri";
  let current = path6.resolve(cwd);
  while (true) {
    const candidate = path6.join(current, "node_modules", ".bin", binName);
    if (existsSync6(candidate)) {
      return { argsPrefix: [], command: candidate };
    }
    const parent = path6.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  const globalTauri = probeCommand("tauri", ["--version"], {
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: "ignore"
  });
  if (globalTauri.status === 0) {
    return { argsPrefix: [], command: "tauri" };
  }
  const cargoTauri = probeCommand("cargo", ["tauri", "--version"], {
    encoding: "utf8",
    stdio: "ignore"
  });
  if (cargoTauri.status === 0) {
    return { argsPrefix: ["tauri"], command: "cargo" };
  }
  return void 0;
}
function hasCargoToolchain(probeCommand = spawnSync4) {
  const res = probeCommand("cargo", ["--version"], { stdio: "ignore" });
  return res.status === 0;
}
function writeTauriIcons(config, workDir) {
  const iconsDir = path6.join(workDir, "src-tauri", "icons");
  mkdirSync4(iconsDir, { recursive: true });
  const png32Path = path6.join(iconsDir, "32x32.png");
  const png128Path = path6.join(iconsDir, "128x128.png");
  const png256Path = path6.join(iconsDir, "128x128@2x.png");
  const icoPath = path6.join(iconsDir, "icon.ico");
  const icnsPath = path6.join(iconsDir, "icon.icns");
  const defaultPng = generateDefaultPng(512);
  writeFileSync3(png32Path, resizePngBuffer(defaultPng, 32));
  writeFileSync3(png128Path, resizePngBuffer(defaultPng, 128));
  writeFileSync3(png256Path, resizePngBuffer(defaultPng, 256));
  writeFileSync3(icoPath, pngToIcoBuffer(defaultPng));
  writeFileSync3(icnsPath, pngToIcnsBuffer(defaultPng));
  if (config.iconPath) {
    const prepared = preparePlatformIcons({
      iconExplicit: config.iconExplicit,
      iconPath: config.iconPath,
      workDir
    });
    if (prepared.svgRasterizeFailed) {
      throw new Error(
        `Cannot rasterize SVG icon "${config.iconPath}" on this host for Tauri. Install rsvg-convert / ImageMagick / Inkscape, or provide a .png icon.`
      );
    }
    if (prepared.png) {
      const raw = readFileSync5(prepared.png);
      writeFileSync3(png32Path, resizePngBuffer(raw, 32));
      writeFileSync3(png128Path, resizePngBuffer(raw, 128));
      writeFileSync3(png256Path, resizePngBuffer(raw, 256));
    }
    if (prepared.windows) {
      cpSync2(prepared.windows, icoPath);
    }
    if (prepared.macos) {
      cpSync2(prepared.macos, icnsPath);
    }
  }
  return [
    "icons/32x32.png",
    "icons/128x128.png",
    "icons/128x128@2x.png",
    "icons/icon.icns",
    "icons/icon.ico"
  ];
}
function writeTauriWorkspace({ config, devUrl, mode, target, url, workDir }) {
  const tauriDir = path6.join(workDir, "src-tauri");
  const srcDir = path6.join(tauriDir, "src");
  mkdirSync4(srcDir, { recursive: true });
  let frontendDist;
  if (mode === "static") {
    if (!config.staticDir || !existsSync6(path6.join(config.staticDir, "index.html"))) {
      throw new Error(
        `Static directory is missing index.html: ${config.staticDir}`
      );
    }
    const frontendDir = path6.join(workDir, "frontend");
    cpSync2(config.staticDir, frontendDir, {
      dereference: true,
      recursive: true
    });
    frontendDist = "../frontend";
  } else {
    const emptyFrontend = path6.join(workDir, "frontend");
    mkdirSync4(emptyFrontend, { recursive: true });
    writeFileSync3(
      path6.join(emptyFrontend, "index.html"),
      "<!doctype html><title>App</title>"
    );
    frontendDist = "../frontend";
  }
  const icons = writeTauriIcons(config, workDir);
  const crateName = sanitizeCrateName(config.slug);
  writeFileSync3(
    path6.join(tauriDir, "Cargo.toml"),
    createCargoToml({
      crateName,
      description: config.description,
      version: config.version
    })
  );
  writeFileSync3(path6.join(tauriDir, "build.rs"), createBuildRs());
  writeFileSync3(
    path6.join(srcDir, "main.rs"),
    createMainRs({
      backgroundColor: config.window.backgroundColor,
      backgroundExplicit: config.window.backgroundExplicit,
      darkBackgroundColor: config.window.darkBackgroundColor,
      externalLinks: config.externalLinks,
      fullscreen: config.fullscreen,
      height: config.window.height,
      heightExplicit: config.window.heightExplicit,
      kiosk: config.kiosk,
      lightBackgroundColor: config.window.lightBackgroundColor,
      minHeight: config.window.minHeight,
      minHeightExplicit: config.window.minHeightExplicit,
      minWidth: config.window.minWidth,
      minWidthExplicit: config.window.minWidthExplicit,
      mode,
      title: config.title,
      url,
      width: config.window.width,
      widthExplicit: config.window.widthExplicit
    })
  );
  writeFileSync3(
    path6.join(tauriDir, "tauri.conf.json"),
    createTauriConfig({
      appId: config.appId,
      bundleTargets: target && target.format !== "dir" ? [target.format] : "none",
      devUrl,
      frontendDist,
      icons,
      name: config.name,
      version: config.version
    })
  );
  return { crateName, tauriDir };
}
function collectBundleOutputs({ bundleDir, crateName, outDir, target, targetReleaseDir }) {
  const results = [];
  if (target.format === "dir") {
    const binName = target.os === "windows" ? `${crateName}.exe` : crateName;
    const binPath = path6.join(targetReleaseDir, binName);
    if (!existsSync6(binPath)) {
      throw new Error(`Expected Tauri binary not found: ${binPath}`);
    }
    const dest = path6.join(outDir, `${target.id}-${binName}`);
    cpSync2(binPath, dest);
    results.push(dest);
    return results;
  }
  const formatDirMap = {
    app: "macos",
    appimage: "appimage",
    deb: "deb",
    dmg: "dmg",
    msi: "msi",
    nsis: "nsis",
    rpm: "rpm"
  };
  const sub = formatDirMap[target.format];
  const candidateDir = path6.join(bundleDir, sub);
  if (!existsSync6(candidateDir)) {
    throw new Error(`Expected Tauri bundle directory missing: ${candidateDir}`);
  }
  for (const entry of readdirSync3(candidateDir, { withFileTypes: true })) {
    if (entry.name.startsWith("bundle_") || entry.name.startsWith(".")) {
      continue;
    }
    const src = path6.join(candidateDir, entry.name);
    const dest = path6.join(outDir, entry.name);
    rmSync4(dest, { force: true, recursive: true });
    cpSync2(src, dest, { recursive: true });
    results.push(dest);
  }
  return results;
}
async function buildTauri(config, deps = {}) {
  const probe = deps.spawnSync || spawnSync4;
  if (!hasCargoToolchain(probe)) {
    throw new Error(
      "Tauri engine requires Rust & Cargo. Install rustup (https://rustup.rs) and retry."
    );
  }
  const cli = deps.tauriCli || resolveTauriCli(config.cwd, probe);
  if (!cli) {
    throw new Error(
      'Tauri CLI not found. Install "@tauri-apps/cli" in devDependencies or run "cargo install tauri-cli".'
    );
  }
  const workDir = mkdtempSync2(path6.join(os4.tmpdir(), "wdp-tauri-"));
  const targetCacheDir = getTauriTargetDir();
  const lockDir = path6.join(targetCacheDir, ".wdp-build.lock");
  let ownsLock = false;
  const detachSignals = registerSignalCleanup2(() => {
    if (ownsLock) {
      rmSync4(lockDir, { force: true, recursive: true });
    }
    rmSync4(workDir, { force: true, recursive: true });
    process.exit(130);
  });
  try {
    mkdirSync4(config.outDir, { recursive: true });
    mkdirSync4(targetCacheDir, { recursive: true });
    const artifacts = [];
    await withDirectoryLock(lockDir, async () => {
      ownsLock = true;
      try {
        for (const target of config.targets) {
          assertTargetBuildSupport({
            engine: "tauri",
            format: target.format,
            hostPlatform: deps.hostPlatform || process.platform,
            target
          });
          const { crateName, tauriDir } = writeTauriWorkspace({
            config,
            mode: config.sourceMode,
            target,
            url: config.url,
            workDir
          });
          const triple = tauriTripleForTarget(target);
          const targetReleaseDir = path6.join(targetCacheDir, triple, "release");
          const bundleDir = path6.join(targetReleaseDir, "bundle");
          if (target.format !== "dir") {
            rmSync4(bundleDir, { force: true, recursive: true });
          }
          const args = [
            ...cli.argsPrefix,
            "build",
            "--ci",
            "--target",
            triple,
            ...target.format === "dir" ? ["--no-bundle"] : ["--bundles", target.format]
          ];
          try {
            const run = deps.runSync || spawnSync4;
            const res = run(cli.command, args, {
              cwd: tauriDir,
              env: {
                ...process.env,
                CARGO_TARGET_DIR: targetCacheDir
              },
              shell: process.platform === "win32",
              stdio: "inherit"
            });
            if (res.error) {
              throw res.error;
            }
            if (res.status !== 0) {
              throw new Error(`Tauri build failed with exit code ${res.status}`);
            }
            artifacts.push(
              ...collectBundleOutputs({
                bundleDir,
                crateName,
                outDir: config.outDir,
                target,
                targetReleaseDir
              })
            );
          } finally {
            if (target.format !== "dir") {
              rmSync4(bundleDir, { force: true, recursive: true });
            }
          }
        }
      } finally {
        ownsLock = false;
      }
    });
    return artifacts;
  } finally {
    detachSignals();
    rmSync4(workDir, { force: true, recursive: true });
  }
}
async function devTauri(config, { devUrl, spawnProcess = spawn2, spawnSyncFn = spawnSync4 } = {}) {
  if (!hasCargoToolchain(spawnSyncFn)) {
    throw new Error(
      "Tauri engine requires Rust & Cargo. Install rustup (https://rustup.rs) and retry."
    );
  }
  const cli = resolveTauriCli(config.cwd, spawnSyncFn);
  if (!cli) {
    throw new Error(
      'Tauri CLI not found. Install "@tauri-apps/cli" in devDependencies or run "cargo install tauri-cli".'
    );
  }
  const workDir = mkdtempSync2(path6.join(os4.tmpdir(), "wdp-tauri-dev-"));
  let activeChild = null;
  const detachSignals = registerSignalCleanup2(() => {
    if (activeChild && activeChild.exitCode === null) {
      activeChild.kill("SIGTERM");
    } else {
      rmSync4(workDir, { force: true, recursive: true });
      process.exit(130);
    }
  });
  try {
    const mode = devUrl ? "url" : config.sourceMode;
    const { tauriDir } = writeTauriWorkspace({
      config,
      devUrl,
      mode,
      url: devUrl || config.url,
      workDir
    });
    const targetCacheDir = getTauriTargetDir();
    mkdirSync4(targetCacheDir, { recursive: true });
    await new Promise((resolve, reject) => {
      const child = spawnProcess(cli.command, [...cli.argsPrefix, "dev"], {
        cwd: tauriDir,
        env: {
          ...process.env,
          CARGO_TARGET_DIR: targetCacheDir
        },
        shell: process.platform === "win32",
        stdio: "inherit"
      });
      activeChild = child;
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0 || signal === "SIGINT" || signal === "SIGTERM") {
          resolve();
        } else {
          reject(new Error(`Tauri dev exited with ${signal || code}`));
        }
      });
    });
  } finally {
    detachSignals();
    rmSync4(workDir, { force: true, recursive: true });
  }
}

// src/package-manager.mjs
import { existsSync as existsSync7, readFileSync as readFileSync6 } from "node:fs";
import path7 from "node:path";
function detectPackageManager(cwd, environment = process.env) {
  const userAgent = environment.npm_config_user_agent;
  if (typeof userAgent === "string" && userAgent.length > 0) {
    const manager = userAgent.split(/[\s/]/, 1)[0];
    if (manager === "pnpm" || manager === "npm") {
      return manager;
    }
  }
  const packagePath = path7.join(cwd, "package.json");
  if (existsSync7(packagePath)) {
    try {
      const pkg = JSON.parse(readFileSync6(packagePath, "utf8"));
      if (typeof pkg.packageManager === "string") {
        if (pkg.packageManager.startsWith("pnpm@")) {
          return "pnpm";
        }
        if (pkg.packageManager.startsWith("npm@")) {
          return "npm";
        }
      }
    } catch {
    }
  }
  if (existsSync7(path7.join(cwd, "pnpm-lock.yaml"))) {
    return "pnpm";
  }
  return "npm";
}
function resolveScriptCommand(cwd, environment = process.env, platform = process.platform, scriptName) {
  if (environment.npm_lifecycle_event === scriptName) {
    throw new Error(
      `Script "${scriptName}" would recursively invoke itself`
    );
  }
  const manager = detectPackageManager(cwd, environment);
  const command = platform === "win32" ? `${manager}.cmd` : manager;
  return { args: ["run", scriptName], command, manager };
}

// src/packager.mjs
var ANSI_PATTERN = /\u001b\[[0-9;]*[a-zA-Z]/g;
var LOCAL_URL_PATTERN = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d+)(?:\/[^\s]*)?/i;
function executeCommand(command, args, cwd, environment = process.env, platform = process.platform, spawnCommand = spawnSync5) {
  const result = spawnCommand(command, args, {
    cwd,
    env: environment,
    shell: platform === "win32",
    stdio: "inherit"
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with ${result.status}`);
  }
}
function extractLocalServerUrl(text) {
  const clean = text.replace(ANSI_PATTERN, "");
  const match = LOCAL_URL_PATTERN.exec(clean);
  if (!match) {
    return void 0;
  }
  return match[0].replace("://0.0.0.0:", "://127.0.0.1:").replace("://[::1]:", "://127.0.0.1:");
}
async function startDevServer({
  cwd,
  devScript,
  devUrl,
  environment = process.env,
  platform = process.platform,
  spawnProcess = spawn3,
  timeoutMs = 6e4
}) {
  const cmd = resolveScriptCommand(cwd, environment, platform, devScript);
  const childEnv = {
    ...environment,
    BROWSER: "none",
    ...cmd.manager === "pnpm" && environment.pnpm_config_verify_deps_before_run === void 0 ? { pnpm_config_verify_deps_before_run: "false" } : {}
  };
  const child = spawnProcess(cmd.command, cmd.args, {
    cwd,
    detached: platform !== "win32",
    env: childEnv,
    shell: platform === "win32",
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stopping = false;
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  const killTree = (signal) => {
    if (platform !== "win32" && typeof child.pid === "number") {
      try {
        process.kill(-child.pid, signal);
        return;
      } catch {
      }
    }
    if (platform === "win32" && typeof child.pid === "number") {
      try {
        spawnSync5("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
          stdio: "ignore"
        });
        return;
      } catch {
      }
    }
    child.kill(signal);
  };
  const stop = () => {
    stopping = true;
    if (exited || child.exitCode !== null || child.killed) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let finished = false;
      let forceTimer;
      let resolveTimer;
      const done = () => {
        if (finished) {
          return;
        }
        finished = true;
        clearTimeout(forceTimer);
        clearTimeout(resolveTimer);
        child.off("exit", done);
        resolve();
      };
      resolveTimer = setTimeout(done, 3500);
      resolveTimer.unref();
      forceTimer = setTimeout(() => {
        if (!exited && child.exitCode === null) {
          killTree("SIGKILL");
        }
      }, 3e3);
      forceTimer.unref();
      child.once("exit", done);
      killTree("SIGTERM");
      if (exited || child.exitCode !== null) {
        done();
      }
    });
  };
  try {
    const resolvedUrl = await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(
            new Error(
              `Timed out waiting for dev server (${devScript}) to report a URL`
            )
          );
        }
      }, timeoutMs);
      timer.unref();
      const finish = (err, url) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (err) {
          reject(err);
        } else {
          resolve(url);
        }
      };
      const onData = (stream, chunk) => {
        if (stopping) {
          return;
        }
        const text = chunk.toString("utf8");
        stream.write(text);
        if (!devUrl) {
          const detected = extractLocalServerUrl(text);
          if (detected) {
            finish(null, detected);
          }
        }
      };
      child.stdout?.on("data", (chunk) => onData(process.stdout, chunk));
      child.stderr?.on("data", (chunk) => onData(process.stderr, chunk));
      child.once("error", (err) => finish(err));
      child.once("exit", (code) => {
        finish(
          new Error(
            `Dev server "${devScript}" exited prematurely with code ${code ?? "null"}`
          )
        );
      });
      if (devUrl) {
        const poll = async () => {
          while (!settled) {
            try {
              const res = await fetch(devUrl);
              if (res.ok || res.status < 500) {
                finish(null, devUrl);
                return;
              }
            } catch {
            }
            await new Promise((r) => setTimeout(r, 250));
          }
        };
        void poll();
      }
    });
    return { stop, url: resolvedUrl };
  } catch (error) {
    await stop();
    throw error;
  }
}
function runDoctor({
  arch = process.arch,
  cwd,
  environment = process.env,
  platform = process.platform
}) {
  let electronBuilderReady = false;
  try {
    resolveElectronBuilder();
    electronBuilderReady = true;
  } catch {
    electronBuilderReady = false;
  }
  const installedElectron = findInstalledElectronBinary(cwd, platform);
  const cargoReady = hasCargoToolchain();
  const tauriCli = resolveTauriCli(cwd);
  return {
    cacheRoot: getCacheRoot(environment, platform),
    electron: {
      builderReady: electronBuilderReady,
      cacheDir: getElectronCacheDir(environment, platform),
      defaultVersion: DEFAULT_ELECTRON_VERSION,
      projectBinary: installedElectron?.binaryPath || null
    },
    hostTarget: `${hostOsFromPlatform(platform)}-${arch}`,
    nodeVersion: process.versions.node,
    packageManager: detectPackageManager(cwd, environment),
    tauri: {
      cargoReady,
      cli: tauriCli ? `${tauriCli.command} ${tauriCli.argsPrefix.join(" ")}`.trim() : null,
      targetCacheDir: getTauriTargetDir(environment, platform)
    }
  };
}
async function runPackager({
  arch = process.arch,
  argv,
  cwd,
  deps = {},
  environment = process.env,
  platform = process.platform
}) {
  let config = resolveDesktopConfig({
    argv,
    cwd,
    hostArch: arch,
    hostPlatform: platform
  });
  if (config.help || config.versionFlag) {
    return config;
  }
  if (config.command === "doctor") {
    return {
      command: "doctor",
      report: (deps.runDoctor || runDoctor)({
        arch,
        cwd,
        environment,
        platform
      })
    };
  }
  const runCmd = deps.executeCommand || executeCommand;
  if (config.command === "dev") {
    if (config.sourceMode === "url") {
      if (config.engine === "tauri") {
        await (deps.devTauri || devTauri)(config, { devUrl: config.url });
      } else {
        await (deps.devElectron || devElectron)(config, {
          devUrl: config.url,
          environment,
          platform
        });
      }
      return { command: "dev", engine: config.engine, url: config.url };
    }
    if (config.sourceMode === "dev-auto" && config.hasDevScript) {
      const server = await (deps.startDevServer || startDevServer)({
        cwd,
        devScript: config.devScript,
        devUrl: config.devUrl,
        environment,
        platform
      });
      try {
        if (config.engine === "tauri") {
          await (deps.devTauri || devTauri)(config, { devUrl: server.url });
        } else {
          await (deps.devElectron || devElectron)(config, {
            devUrl: server.url,
            environment,
            platform
          });
        }
      } finally {
        await server.stop();
      }
      return { command: "dev", engine: config.engine, url: server.url };
    }
    if (config.staticDir && existsSync8(path8.join(config.staticDir, "index.html"))) {
      const staticConfig = { ...config, sourceMode: "static" };
      if (config.engine === "tauri") {
        await (deps.devTauri || devTauri)(staticConfig);
      } else {
        await (deps.devElectron || devElectron)(staticConfig, {
          environment,
          platform
        });
      }
      return {
        command: "dev",
        engine: config.engine,
        staticDir: config.staticDir
      };
    }
    throw new Error(
      'No dev script, URL, or static index.html found. Pass a URL (e.g. "web-desktop dev http://localhost:5173") or add a "dev" script in package.json.'
    );
  }
  if (config.sourceMode === "static" && !config.skipBuild && config.hasBuildScript) {
    const buildCmd = resolveScriptCommand(
      cwd,
      environment,
      platform,
      config.buildScript
    );
    runCmd(buildCmd.command, buildCmd.args, cwd, environment, platform);
    const postBuildStaticDir = config.staticDirExplicit ? config.staticDir : path8.resolve(cwd, detectDefaultStaticDir(cwd));
    config = applyHtmlMetadata(config, { staticDir: postBuildStaticDir });
  }
  const artifacts = config.engine === "tauri" ? await (deps.buildTauri || buildTauri)(config, deps) : await (deps.buildElectron || buildElectron)(config, deps);
  return {
    artifacts,
    command: "build",
    engine: config.engine,
    outDir: config.outDir,
    targets: config.targets
  };
}

// src/cli.mjs
var packageJson = JSON.parse(
  readFileSync7(new URL("../package.json", import.meta.url), "utf8")
);
var HELP = `Usage: web-desktop-packager [command] [source] [options]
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
    `Tauri Cache:      ${report.tauri.targetCacheDir}`
  ].join("\n");
}
async function main() {
  ensureNodeVersion();
  const result = await runPackager({
    argv: process.argv.slice(2),
    cwd: process.cwd()
  });
  if (result.help) {
    process.stdout.write(HELP);
    return;
  }
  if (result.versionFlag) {
    process.stdout.write(`${packageJson.version}
`);
    return;
  }
  if (result.command === "doctor") {
    process.stdout.write(`${formatDoctorReport(result.report)}
`);
    return;
  }
  if (result.command === "build") {
    const lines = [
      `Built ${result.targets.map((t) => `${t.id} (${t.format})`).join(", ")} with ${result.engine}:`,
      ...result.artifacts.map((artifact) => `  - ${artifact}`)
    ];
    process.stdout.write(`${lines.join("\n")}
`);
  }
}
main().catch((error) => {
  if (process.env.DEBUG) {
    process.stderr.write(`${error.stack || error.message}
`);
  } else {
    process.stderr.write(`[web-desktop-packager] ${error.message}
`);
  }
  process.exitCode = 1;
});
