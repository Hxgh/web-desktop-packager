import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

import { discoverProjectMetadata, normalizeHexColor } from "./html-meta.mjs";
import { discoverIconPath } from "./icons.mjs";
import { parseTargets, resolveFormatForTarget } from "./targets.mjs";

export const DEFAULT_ELECTRON_VERSION = "45.7.0";
export const DEFAULT_WINDOW_WIDTH = 1920;
export const DEFAULT_WINDOW_HEIGHT = 1080;
export const DEFAULT_MIN_WIDTH = 800;
export const DEFAULT_MIN_HEIGHT = 600;
export const DEFAULT_LIGHT_BG = "#ffffff";
export const DEFAULT_DARK_BG = "#0b1220";

export const STATIC_DIR_CANDIDATES = [
  "dist",
  "dist/client",
  "build",
  "build/client",
  "out",
  ".output/public",
];

const VALID_ENGINES = new Set(["electron", "tauri"]);
const VALID_GPU_MODES = new Set(["auto", "hardware", "swiftshader", "disable"]);
const VALID_EXTERNAL_LINKS = new Set(["browser", "window", "ignore"]);
const VALID_MODES = new Set(["auto", "url", "static"]);

function commandAvailable(command, args = []) {
  const result = spawnSync(command, args, {
    stdio: "ignore",
    windowsHide: true,
  });
  return result.status === 0;
}

export function isTauriAvailable(platform = process.platform) {
  const tauriCommand = platform === "win32" ? "tauri.cmd" : "tauri";
  return (
    commandAvailable("cargo", ["--version"]) &&
    (commandAvailable(tauriCommand, ["--version"]) ||
      commandAvailable("cargo", ["tauri", "--version"]))
  );
}

const VALUE_OPTIONS = new Map([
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
  ["--electron-version", "electronVersion"],
]);

const BOOLEAN_FLAGS = new Map([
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
  ["--allow-insecure-https", ["allowInsecureHttps", true]],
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
      value: argument.slice(sep + 1),
    };
  }
  return {
    inline: false,
    name: argument,
    nextIndex: index + 1,
    value: args[index + 1],
  };
}

export function parseCliArgs(argv) {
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
    targets: [],
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("-")) {
      if (flags.positionalSource !== undefined) {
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
    if (
      typeof value !== "string" ||
      value.length === 0 ||
      (!inline && isKnownFlagToken(value))
    ) {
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

  if (command === "doctor" && flags.positionalSource !== undefined) {
    throw new Error(`Unexpected argument for doctor: ${flags.positionalSource}`);
  }

  const sourceFlags = [
    flags.url !== undefined ? "--url" : null,
    flags.staticDir !== undefined ? "--static-dir" : null,
    flags.source !== undefined ? "--source" : null,
    flags.positionalSource !== undefined ? "<source>" : null,
  ].filter(Boolean);
  if (sourceFlags.length > 1) {
    throw new Error(
      `Conflicting source arguments (${sourceFlags.join(", ")}). Provide only one source.`,
    );
  }

  return { command, commandExplicit, flags };
}

export function isHttpUrl(value) {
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

export function formatProductName(packageName) {
  if (!packageName || typeof packageName !== "string") {
    return "Desktop App";
  }
  const base = packageName.startsWith("@")
    ? packageName.slice(packageName.indexOf("/") + 1)
    : packageName;
  const words = base
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1));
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

export function defaultAppId(packageName) {
  const withoutScope = String(packageName || "desktop-app").replace(/^@/, "");
  const segments = withoutScope
    .split(/[/.]+/)
    .map((segment) =>
      segment
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    )
    .filter(Boolean);
  const suffix = segments.join(".") || "app";
  return `com.desktop.${suffix}`;
}

export function appIdFromUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    const hostname = parsed.hostname
      .replace(/^\[|\]$/g, "")
      .toLowerCase()
      .replace(/\.+$/, "");
    const isIpOrLocal =
      hostname === "localhost" ||
      hostname.includes(":") ||
      /^\d+(?:\.\d+){3}$/.test(hostname) ||
      !hostname.includes(".");
    if (isIpOrLocal) {
      return `com.desktop.host-${shortHash(parsed.origin)}`;
    }
    const labels = hostname
      .split(".")
      .reverse()
      .map((label) =>
        label.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, ""),
      )
      .filter(Boolean);
    if (labels.length < 2) {
      return `com.desktop.host-${shortHash(parsed.origin)}`;
    }
    return labels.join(".");
  } catch {
    return "com.desktop.app";
  }
}

export function displayNameFromUrl(urlString) {
  try {
    const hostname = new URL(urlString).hostname.replace(/^\[|\]$/g, "");
    if (
      hostname === "localhost" ||
      hostname.includes(":") ||
      /^\d+(?:\.\d+){3}$/.test(hostname)
    ) {
      return "Desktop App";
    }
    return hostname || "Desktop App";
  } catch {
    return "Desktop App";
  }
}

export function sanitizeSlug(name) {
  const slug = String(name || "desktop-app")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "desktop-app";
}

function readJsonFile(filePath, label) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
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
  if (raw === undefined || raw === null) {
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
    ...(raw.width !== undefined ? { width: raw.width } : {}),
    ...(raw.height !== undefined ? { height: raw.height } : {}),
    ...(raw.minWidth !== undefined ? { minWidth: raw.minWidth } : {}),
    ...(raw.minHeight !== undefined ? { minHeight: raw.minHeight } : {}),
    ...(raw.title !== undefined ? { title: raw.title } : {}),
    ...(raw.backgroundColor !== undefined
      ? { backgroundColor: raw.backgroundColor }
      : {}),
    ...(raw.fullscreen !== undefined ? { fullscreen: raw.fullscreen } : {}),
    ...(raw.kiosk !== undefined ? { kiosk: raw.kiosk } : {}),
    ...(raw.showMenu !== undefined ? { showMenu: raw.showMenu } : {}),
    ...windowObj,
  };

  const linuxFields = {
    ...(raw.gpu !== undefined ? { gpu: raw.gpu } : {}),
    ...(raw.noSandbox !== undefined ? { noSandbox: raw.noSandbox } : {}),
    ...(raw.category !== undefined ? { category: raw.category } : {}),
    ...linuxObj,
  };

  return {
    ...raw,
    linux: linuxFields,
    window: windowFields,
  };
}

function mergeDesktopLayers(base, override) {
  return {
    ...base,
    ...override,
    linux: { ...base.linux, ...override.linux },
    window: { ...base.window, ...override.window },
  };
}

function resolveElectronVersion({ cwd, explicitVersion, projectPkg }) {
  if (explicitVersion) {
    return String(explicitVersion);
  }
  const installedPkg = path.join(cwd, "node_modules", "electron", "package.json");
  if (existsSync(installedPkg)) {
    try {
      const version = JSON.parse(readFileSync(installedPkg, "utf8")).version;
      if (typeof version === "string" && version.length > 0) {
        return version;
      }
    } catch {
      // Fall through to metadata or default.
    }
  }
  const depVersion =
    projectPkg?.devDependencies?.electron || projectPkg?.dependencies?.electron;
  if (
    typeof depVersion === "string" &&
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(depVersion.trim())
  ) {
    return depVersion.trim();
  }
  return DEFAULT_ELECTRON_VERSION;
}

export function detectDefaultStaticDir(cwd) {
  for (const candidate of STATIC_DIR_CANDIDATES) {
    if (existsSync(path.join(cwd, candidate, "index.html"))) {
      return candidate;
    }
  }
  return "dist";
}

export function applyHtmlMetadata(config, { staticDir } = {}) {
  const targetStaticDir = staticDir ?? config.staticDir;
  const meta = discoverProjectMetadata({
    cwd: config.cwd,
    staticDir: config.sourceMode === "url" ? undefined : targetStaticDir,
  });

  const next = {
    ...config,
    window: { ...config.window },
  };
  if (staticDir) {
    next.staticDir = staticDir;
  }

  if (!next.titleExplicit && !next.nameExplicit && meta.title) {
    next.title = meta.title;
  }

  if (!next.iconExplicit) {
    const fileIcon = discoverIconPath(next.cwd, targetStaticDir);
    const metaExt = meta.iconPath ? path.extname(meta.iconPath).toLowerCase() : "";
    const fileExt = fileIcon ? path.extname(fileIcon).toLowerCase() : "";
    if (
      fileIcon &&
      (!meta.iconPath ||
        ((metaExt === ".ico" || metaExt === ".icns") &&
          (fileExt === ".png" || fileExt === ".svg")))
    ) {
      next.iconPath = fileIcon;
    } else {
      next.iconPath = meta.iconPath || fileIcon;
    }
  }

  if (!next.window.backgroundExplicit) {
    next.window.lightBackgroundColor =
      meta.lightBackgroundColor || DEFAULT_LIGHT_BG;
    next.window.darkBackgroundColor =
      meta.darkBackgroundColor || DEFAULT_DARK_BG;
  }

  return next;
}

export function resolveDesktopConfig({
  argv = [],
  cwd,
  hostArch = process.arch,
  hostPlatform = process.platform,
}) {
  const { command, flags } = parseCliArgs(argv);
  if (flags.help || flags.versionFlag || command === "doctor") {
    return {
      command,
      help: Boolean(flags.help),
      versionFlag: Boolean(flags.versionFlag),
    };
  }

  const pkgPath = path.join(cwd, "package.json");
  const projectPkg = existsSync(pkgPath)
    ? readJsonFile(pkgPath, "package.json")
    : {};

  let desktopCfg = normalizeDesktopLayer(
    projectPkg.desktop,
    'package.json "desktop"',
  );

  if (flags.configPath) {
    const resolvedCfgPath = path.resolve(cwd, flags.configPath);
    if (!existsSync(resolvedCfgPath)) {
      throw new Error(`Config file not found: ${resolvedCfgPath}`);
    }
    const externalCfg = normalizeDesktopLayer(
      readJsonFile(resolvedCfgPath, "config file"),
      "config file",
    );
    desktopCfg = mergeDesktopLayers(desktopCfg, externalCfg);
  }

  const requestedEngine = flags.engine ?? desktopCfg.engine;
  const engine = String(
    requestedEngine ?? (isTauriAvailable(hostPlatform) ? "tauri" : "electron"),
  ).toLowerCase();
  if (!VALID_ENGINES.has(engine)) {
    throw new Error(`Invalid engine "${engine}". Expected "electron" or "tauri".`);
  }

  const rawTargets = flags.targets ?? desktopCfg.targets ?? desktopCfg.target;
  const targets = parseTargets(rawTargets, hostPlatform, hostArch);
  const requestedFormat = flags.format ?? desktopCfg.format;
  const resolvedTargets = targets.map((target) => ({
    ...target,
    format: resolveFormatForTarget(target, requestedFormat, engine),
  }));

  const buildScript = String(
    flags.buildScript ?? desktopCfg.buildScript ?? "build",
  );
  const devScript = String(flags.devScript ?? desktopCfg.devScript ?? "dev");
  const hasBuildScript = Boolean(projectPkg.scripts?.[buildScript]);
  const hasDevScript = Boolean(projectPkg.scripts?.[devScript]);

  const devUrl = flags.devUrl ?? desktopCfg.devUrl;
  if (devUrl && !isHttpUrl(devUrl)) {
    throw new Error(`devUrl must be an http:// or https:// URL: ${devUrl}`);
  }

  const cliMode = flags.mode ? String(flags.mode).toLowerCase() : undefined;
  const cfgMode = desktopCfg.mode ? String(desktopCfg.mode).toLowerCase() : undefined;
  if (cliMode && !VALID_MODES.has(cliMode)) {
    throw new Error(`Invalid mode "${cliMode}". Expected auto, url, or static.`);
  }
  if (cfgMode && !VALID_MODES.has(cfgMode)) {
    throw new Error(`Invalid mode "${cfgMode}". Expected auto, url, or static.`);
  }

  const cliSource =
    flags.url ?? flags.staticDir ?? flags.source ?? flags.positionalSource;
  if (flags.forceStatic) {
    if (flags.url || cliMode === "url" || (cliSource && isHttpUrl(cliSource))) {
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
    const hasCliSource = cliSource !== undefined || Boolean(flags.forceStatic);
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
    } else if (desktopSource !== undefined) {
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
    const rawSource =
      cliSource ??
      (flags.forceStatic ? detectDefaultStaticDir(cwd) : undefined) ??
      desktopSource;

    if (flags.url) {
      sourceMode = "url";
      url = flags.url;
    } else if (flags.staticDir || flags.forceStatic) {
      sourceMode = "static";
      const rawDir = flags.staticDir || flags.positionalSource;
      staticDirExplicit = Boolean(rawDir);
      staticDir = rawDir || detectDefaultStaticDir(cwd);
    } else if (rawSource !== undefined) {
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
      const hasStaticOutput = existsSync(path.join(cwd, detected, "index.html"));
      if (!hasBuildScript && !hasStaticOutput) {
        throw new Error(
          'Could not infer source. Pass a URL or static directory (e.g. "web-desktop https://example.com" or "web-desktop --static-dir ./dist"), or configure "desktop" in package.json.',
        );
      }
      sourceMode = "static";
      staticDir = detected;
    }

    const requestedMode =
      cliMode ??
      (cliSource !== undefined || flags.forceStatic ? "auto" : cfgMode ?? "auto");
    if (requestedMode === "url" && sourceMode !== "url") {
      throw new Error('Mode "url" requires an http:// or https:// URL via --url or --source');
    }
    if (requestedMode === "static" && sourceMode === "url") {
      throw new Error('Mode "static" cannot be used with an HTTP URL source');
    }
  }

  const nameExplicit = Boolean(
    flags.name ?? desktopCfg.name ?? desktopCfg.productName,
  );
  const rawName =
    flags.name ??
    desktopCfg.name ??
    desktopCfg.productName ??
    (projectPkg.name ? formatProductName(projectPkg.name) : undefined) ??
    (url ? displayNameFromUrl(url) : "Desktop App");
  if (typeof rawName !== "string" || rawName.trim().length === 0) {
    throw new Error("Application name must not be empty");
  }
  const name = rawName.trim();

  const appIdExplicit = Boolean(flags.appId ?? desktopCfg.appId);
  const appId =
    flags.appId ??
    desktopCfg.appId ??
    (projectPkg.name
      ? defaultAppId(projectPkg.name)
      : url
        ? appIdFromUrl(url)
        : defaultAppId(name));
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(appId)) {
    throw new Error(`Invalid appId "${appId}"`);
  }

  const slugSource =
    projectPkg.name ||
    (url ? new URL(url).hostname : undefined) ||
    name;
  const slug = sanitizeSlug(slugSource);

  const version = String(
    flags.appVersion ?? desktopCfg.version ?? projectPkg.version ?? "1.0.0",
  );

  const widthExplicit =
    flags.width !== undefined || desktopCfg.window.width !== undefined;
  const heightExplicit =
    flags.height !== undefined || desktopCfg.window.height !== undefined;
  const minWidthExplicit =
    flags.minWidth !== undefined || desktopCfg.window.minWidth !== undefined;
  const minHeightExplicit =
    flags.minHeight !== undefined || desktopCfg.window.minHeight !== undefined;

  let width = parsePositiveInt(
    flags.width ?? desktopCfg.window.width ?? DEFAULT_WINDOW_WIDTH,
    "width",
  );
  let height = parsePositiveInt(
    flags.height ?? desktopCfg.window.height ?? DEFAULT_WINDOW_HEIGHT,
    "height",
  );
  let minWidth = parsePositiveInt(
    flags.minWidth ?? desktopCfg.window.minWidth ?? DEFAULT_MIN_WIDTH,
    "minWidth",
  );
  let minHeight = parsePositiveInt(
    flags.minHeight ?? desktopCfg.window.minHeight ?? DEFAULT_MIN_HEIGHT,
    "minHeight",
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
  const backgroundExplicit = rawBg !== undefined;
  if (backgroundExplicit) {
    backgroundColor = normalizeHexColor(rawBg);
    if (!backgroundColor) {
      throw new Error(
        `backgroundColor must be a hex color like #0b1220: ${rawBg}`,
      );
    }
  }

  const gpu = String(flags.gpu ?? desktopCfg.linux.gpu ?? "auto").toLowerCase();
  if (!VALID_GPU_MODES.has(gpu)) {
    throw new Error(
      `Invalid --gpu "${gpu}". Expected auto, hardware, swiftshader, or disable.`,
    );
  }

  const externalLinks = String(
    flags.externalLinks ?? desktopCfg.externalLinks ?? "browser",
  ).toLowerCase();
  if (!VALID_EXTERNAL_LINKS.has(externalLinks)) {
    throw new Error(
      `Invalid --external-links "${externalLinks}". Expected browser, window, or ignore.`,
    );
  }

  const portValue = flags.port ?? desktopCfg.port;
  const port =
    portValue !== undefined ? parsePositiveInt(portValue, "port") : undefined;
  if (port !== undefined && port > 65535) {
    throw new Error("port must be between 1 and 65535");
  }

  const allowInsecureHttps = Boolean(
    flags.allowInsecureHttps ?? desktopCfg.allowInsecureHttps ?? false,
  );
  if (engine === "tauri") {
    if (allowInsecureHttps) {
      throw new Error(
        "--allow-insecure-https is only supported with the electron engine",
      );
    }
    const electronOnlyCliFlags = [
      [flags.gpu !== undefined, "--gpu"],
      [flags.noSandbox !== undefined, "--no-sandbox"],
      [flags.showMenu !== undefined, "--show-menu"],
      [flags.electronVersion !== undefined, "--electron-version"],
    ];
    for (const [present, flagName] of electronOnlyCliFlags) {
      if (present) {
        throw new Error(
          `${flagName} is only supported with the electron engine`,
        );
      }
    }
  }

  const skipBuild =
    flags.skipBuild ?? (desktopCfg.build === false ? true : false);
  const spa = flags.spa ?? desktopCfg.spa ?? true;

  const outDirRaw = String(
    flags.outDir ?? desktopCfg.outDir ?? "desktop-release",
  );
  const outDir = path.resolve(cwd, outDirRaw);
  if (outDir === cwd || outDir === path.parse(outDir).root) {
    throw new Error(
      `outDir must point to a dedicated output folder, not project root or filesystem root: ${outDirRaw}`,
    );
  }

  const rawIcon = flags.icon ?? desktopCfg.icon;
  const iconExplicit = Boolean(rawIcon);
  const iconPath = rawIcon ? path.resolve(cwd, rawIcon) : undefined;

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
    description:
      typeof projectPkg.description === "string" &&
      projectPkg.description.length > 0
        ? projectPkg.description
        : `${name} desktop application`,
    devScript,
    devUrl,
    electronVersion: resolveElectronVersion({
      cwd,
      explicitVersion: flags.electronVersion ?? desktopCfg.electronVersion,
      projectPkg,
    }),
    engine,
    externalLinks,
    fullscreen: Boolean(
      flags.fullscreen ?? desktopCfg.window.fullscreen ?? false,
    ),
    hasBuildScript,
    hasDevScript,
    iconExplicit,
    iconPath,
    kiosk: Boolean(flags.kiosk ?? desktopCfg.window.kiosk ?? false),
    linux: {
      category: String(desktopCfg.linux.category ?? "Utility"),
      gpu,
      noSandbox: Boolean(flags.noSandbox ?? desktopCfg.linux.noSandbox ?? false),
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
    staticDir: staticDir ? path.resolve(cwd, staticDir) : undefined,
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
      widthExplicit,
    },
  };

  return applyHtmlMetadata(baseConfig);
}
