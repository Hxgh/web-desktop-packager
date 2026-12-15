import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { discoverIconPath } from "./icons.mjs";
import { parseTargets, resolveFormatForTarget } from "./targets.mjs";

export const DEFAULT_ELECTRON_VERSION = "45.7.0";

const STATIC_DIR_CANDIDATES = ["dist", "build", "out"];
const VALID_ENGINES = new Set(["electron", "tauri"]);
const VALID_GPU_MODES = new Set(["auto", "swiftshader", "disable"]);
const VALID_EXTERNAL_LINKS = new Set(["browser", "window", "ignore"]);
const VALID_MODES = new Set(["auto", "url", "static"]);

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

function readOptionValue(args, index) {
  const argument = args[index];
  const sep = argument.indexOf("=");
  if (sep >= 0) {
    return {
      name: argument.slice(0, sep),
      nextIndex: index,
      value: argument.slice(sep + 1),
    };
  }
  return {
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

    const { name, nextIndex, value } = readOptionValue(args, index);
    const property = VALUE_OPTIONS.get(name);
    if (!property) {
      throw new Error(`Unknown option: ${name}`);
    }
    if (typeof value !== "string" || value.length === 0) {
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
  if (typeof depVersion === "string" && /^\d+\.\d+\.\d+/.test(depVersion)) {
    return depVersion;
  }
  return DEFAULT_ELECTRON_VERSION;
}

function detectDefaultStaticDir(cwd) {
  for (const candidate of STATIC_DIR_CANDIDATES) {
    if (existsSync(path.join(cwd, candidate, "index.html"))) {
      return candidate;
    }
  }
  return "dist";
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
  const projectPkg = existsSync(pkgPath) ? readJsonFile(pkgPath, "package.json") : {};

  let desktopCfg =
    projectPkg.desktop && typeof projectPkg.desktop === "object"
      ? { ...projectPkg.desktop }
      : {};

  if (flags.configPath) {
    const resolvedCfgPath = path.resolve(cwd, flags.configPath);
    if (!existsSync(resolvedCfgPath)) {
      throw new Error(`Config file not found: ${resolvedCfgPath}`);
    }
    const externalCfg = readJsonFile(resolvedCfgPath, "config file");
    desktopCfg = { ...desktopCfg, ...externalCfg };
  }

  const engine = String(flags.engine ?? desktopCfg.engine ?? "electron").toLowerCase();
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

  const name =
    flags.name ??
    desktopCfg.name ??
    desktopCfg.productName ??
    formatProductName(projectPkg.name);
  if (typeof name !== "string" || name.trim().length === 0) {
    throw new Error("Application name must not be empty");
  }

  const appId = flags.appId ?? desktopCfg.appId ?? defaultAppId(projectPkg.name || name);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(appId)) {
    throw new Error(`Invalid appId "${appId}"`);
  }

  const version = String(
    flags.appVersion ?? desktopCfg.version ?? projectPkg.version ?? "1.0.0",
  );

  const requestedMode = String(flags.mode ?? desktopCfg.mode ?? "auto").toLowerCase();
  if (!VALID_MODES.has(requestedMode)) {
    throw new Error(`Invalid mode "${requestedMode}". Expected auto, url, or static.`);
  }

  const rawSource =
    flags.url ??
    flags.staticDir ??
    flags.source ??
    flags.positionalSource ??
    (flags.forceStatic ? detectDefaultStaticDir(cwd) : undefined) ??
    desktopCfg.source ??
    desktopCfg.url ??
    desktopCfg.staticDir;

  let sourceMode;
  let url;
  let staticDir;

  if (flags.url) {
    if (!isHttpUrl(flags.url)) {
      throw new Error(`--url must be an http:// or https:// URL: ${flags.url}`);
    }
    sourceMode = "url";
    url = flags.url;
  } else if (flags.staticDir || flags.forceStatic) {
    sourceMode = "static";
    staticDir = flags.staticDir || detectDefaultStaticDir(cwd);
  } else if (rawSource !== undefined) {
    if (isHttpUrl(rawSource)) {
      sourceMode = "url";
      url = rawSource;
    } else {
      sourceMode = "static";
      staticDir = String(rawSource);
    }
  } else if (command === "dev") {
    sourceMode = "dev-auto";
    staticDir = detectDefaultStaticDir(cwd);
  } else {
    const detected = detectDefaultStaticDir(cwd);
    const hasBuildScript = Boolean(projectPkg.scripts?.[flags.buildScript ?? desktopCfg.buildScript ?? "build"]);
    const hasStaticOutput = existsSync(path.join(cwd, detected, "index.html"));
    if (!hasBuildScript && !hasStaticOutput) {
      throw new Error(
        'Could not infer source. Pass a URL or static directory (e.g. "web-desktop https://example.com" or "web-desktop --static-dir ./dist"), or configure "desktop.source" in package.json.',
      );
    }
    sourceMode = "static";
    staticDir = detected;
  }

  if (requestedMode === "url" && sourceMode !== "url") {
    throw new Error('Mode "url" requires an http:// or https:// URL via --url or --source');
  }
  if (requestedMode === "static" && sourceMode === "url") {
    throw new Error('Mode "static" cannot be used with an HTTP URL source');
  }

  const windowCfg =
    desktopCfg.window && typeof desktopCfg.window === "object"
      ? desktopCfg.window
      : {};
  const width = parsePositiveInt(flags.width ?? windowCfg.width ?? 1280, "width");
  const height = parsePositiveInt(flags.height ?? windowCfg.height ?? 800, "height");
  const minWidth =
    flags.minWidth !== undefined || windowCfg.minWidth !== undefined
      ? parsePositiveInt(flags.minWidth ?? windowCfg.minWidth, "minWidth")
      : undefined;
  const minHeight =
    flags.minHeight !== undefined || windowCfg.minHeight !== undefined
      ? parsePositiveInt(flags.minHeight ?? windowCfg.minHeight, "minHeight")
      : undefined;

  const backgroundColor =
    flags.backgroundColor ?? windowCfg.backgroundColor ?? "#ffffff";
  if (!/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(backgroundColor)) {
    throw new Error(`backgroundColor must be a hex color like #0b1220: ${backgroundColor}`);
  }

  const linuxCfg =
    desktopCfg.linux && typeof desktopCfg.linux === "object" ? desktopCfg.linux : {};
  const gpu = String(flags.gpu ?? linuxCfg.gpu ?? "auto").toLowerCase();
  if (!VALID_GPU_MODES.has(gpu)) {
    throw new Error(`Invalid --gpu "${gpu}". Expected auto, swiftshader, or disable.`);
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
  const port = portValue !== undefined ? parsePositiveInt(portValue, "port") : undefined;
  if (port !== undefined && port > 65535) {
    throw new Error("port must be between 1 and 65535");
  }

  const buildScript = String(flags.buildScript ?? desktopCfg.buildScript ?? "build");
  const devScript = String(flags.devScript ?? desktopCfg.devScript ?? "dev");
  const skipBuild =
    flags.skipBuild ?? (desktopCfg.build === false ? true : false);
  const spa = flags.spa ?? desktopCfg.spa ?? true;

  const outDirRaw = String(flags.outDir ?? desktopCfg.outDir ?? "desktop-release");
  const outDir = path.resolve(cwd, outDirRaw);
  if (outDir === cwd || outDir === path.parse(outDir).root) {
    throw new Error(
      `outDir must point to a dedicated output folder, not project root or filesystem root: ${outDirRaw}`,
    );
  }

  const rawIcon = flags.icon ?? desktopCfg.icon;
  const iconPath = rawIcon ? path.resolve(cwd, rawIcon) : discoverIconPath(cwd);

  const devUrl = flags.devUrl ?? desktopCfg.devUrl;
  if (devUrl && !isHttpUrl(devUrl)) {
    throw new Error(`devUrl must be an http:// or https:// URL: ${devUrl}`);
  }

  return {
    allowInsecureHttps: Boolean(
      flags.allowInsecureHttps ?? desktopCfg.allowInsecureHttps ?? false,
    ),
    appId,
    author: projectPkg.author,
    buildScript,
    command,
    cwd,
    description:
      typeof projectPkg.description === "string" && projectPkg.description.length > 0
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
    fullscreen: Boolean(flags.fullscreen ?? windowCfg.fullscreen ?? false),
    hasBuildScript: Boolean(projectPkg.scripts?.[buildScript]),
    hasDevScript: Boolean(projectPkg.scripts?.[devScript]),
    iconPath,
    kiosk: Boolean(flags.kiosk ?? windowCfg.kiosk ?? false),
    linux: {
      category: String(linuxCfg.category ?? "Utility"),
      gpu,
      noSandbox: Boolean(flags.noSandbox ?? linuxCfg.noSandbox ?? false),
    },
    name: name.trim(),
    outDir,
    port,
    showMenu: Boolean(flags.showMenu ?? windowCfg.showMenu ?? false),
    skipBuild,
    slug: sanitizeSlug(projectPkg.name || name),
    sourceMode,
    spa: Boolean(spa),
    staticDir: staticDir ? path.resolve(cwd, staticDir) : undefined,
    targets: resolvedTargets,
    title: String(flags.title ?? windowCfg.title ?? name.trim()),
    url,
    version,
    window: {
      backgroundColor,
      height,
      minHeight,
      minWidth,
      width,
    },
  };
}