import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const BOILERPLATE_TITLES = new Set([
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
  "welcome",
]);

function decodeHtmlEntities(text) {
  return text
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function parseAttributes(tagContent) {
  const attrs = {};
  const attrRegex =
    /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of tagContent.matchAll(attrRegex)) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeHtmlEntities(val).trim();
  }
  return attrs;
}

export function normalizeHexColor(value) {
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
    raw,
  );
  if (rgbMatch) {
    const channels = [rgbMatch[1], rgbMatch[2], rgbMatch[3]].map((n) => Number(n));
    if (channels.every((c) => c >= 0 && c <= 255)) {
      return `#${channels.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return null;
}

export function cleanHtmlTitle(rawTitle) {
  if (typeof rawTitle !== "string") {
    return undefined;
  }
  const normalized = decodeHtmlEntities(rawTitle).replace(/\s+/g, " ").trim();
  if (!normalized) {
    return undefined;
  }
  if (
    BOILERPLATE_TITLES.has(normalized.toLowerCase()) ||
    normalized.includes("{{") ||
    normalized.includes("${") ||
    /%[A-Z0-9_]+%/.test(normalized)
  ) {
    return undefined;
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
    return undefined;
  }
  const cleanHref = href.split(/[?#]/, 1)[0].trim();
  if (!cleanHref) {
    return undefined;
  }

  let effectivePath = cleanHref;
  if (
    baseHref &&
    !cleanHref.startsWith("/") &&
    !/^(?:https?:|\/\/)/i.test(baseHref)
  ) {
    const cleanBase = baseHref.split(/[?#]/, 1)[0].trim();
    if (cleanBase.startsWith("/")) {
      effectivePath = path.posix.join(cleanBase, cleanHref);
    } else if (cleanBase) {
      effectivePath = path.posix.join(cleanBase, cleanHref);
    }
  }

  const candidates = [];
  if (effectivePath.startsWith("/")) {
    const trimmed = effectivePath.replace(/^\/+/, "");
    for (const root of assetRoots) {
      if (root) {
        candidates.push(path.join(root, trimmed));
      }
    }
  } else {
    candidates.push(path.resolve(htmlDir, effectivePath));
    for (const root of assetRoots) {
      if (root) {
        candidates.push(path.resolve(root, effectivePath));
      }
    }
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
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

export function findHtmlCandidates({ cwd, staticDir }) {
  const candidates = [];
  if (staticDir) {
    const staticHtml = path.join(staticDir, "index.html");
    if (existsSync(staticHtml)) {
      candidates.push({
        assetRoots: [staticDir, path.join(cwd, "public"), cwd],
        htmlPath: staticHtml,
      });
    }
  }

  for (const rel of ["index.html", "src/index.html", "public/index.html"]) {
    const htmlPath = path.join(cwd, rel);
    if (existsSync(htmlPath)) {
      candidates.push({
        assetRoots: [
          ...(staticDir ? [staticDir] : []),
          path.join(cwd, "public"),
          path.dirname(htmlPath),
          cwd,
        ],
        htmlPath,
      });
    }
  }

  return candidates;
}

export function extractHtmlMetadata({ assetRoots = [], htmlPath }) {
  if (!htmlPath || !existsSync(htmlPath)) {
    return {};
  }
  const htmlDir = path.dirname(htmlPath);
  const rawHtml = readFileSync(htmlPath, "utf8");
  const stripped = rawHtml.replace(/<!--[\s\S]*?-->/g, "");

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(stripped);
  const title = titleMatch ? cleanHtmlTitle(titleMatch[1]) : undefined;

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
    const isIconRel =
      relTokens.includes("icon") ||
      relTokens.includes("apple-touch-icon") ||
      relTokens.includes("apple-touch-icon-precomposed");
    if (!isIconRel || !attrs.href) {
      continue;
    }

    const resolved = resolveLocalAsset(attrs.href, {
      assetRoots: [...assetRoots, htmlDir],
      baseHref,
      htmlDir,
    });
    if (!resolved) {
      continue;
    }
    const ext = path.extname(resolved).toLowerCase();
    const score = scoreIconCandidate({
      ext,
      rel,
      sizeScore: parseIconSizeScore(attrs.sizes),
    });
    if (score >= 0) {
      iconCandidates.push({ path: resolved, score });
    }
  }

  iconCandidates.sort((a, b) => b.score - a.score);
  const iconPath = iconCandidates[0]?.path;

  return {
    ...(darkBackgroundColor ? { darkBackgroundColor } : {}),
    ...(iconPath ? { iconPath } : {}),
    ...(lightBackgroundColor ? { lightBackgroundColor } : {}),
    ...(title ? { title } : {}),
  };
}

export function discoverProjectMetadata({ cwd, staticDir }) {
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