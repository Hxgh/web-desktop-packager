import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export function detectPackageManager(cwd, environment = process.env) {
  const userAgent = environment.npm_config_user_agent;
  if (typeof userAgent === "string" && userAgent.length > 0) {
    const manager = userAgent.split(/[\s/]/, 1)[0];
    if (manager === "pnpm" || manager === "npm") {
      return manager;
    }
  }

  const packagePath = path.join(cwd, "package.json");
  if (existsSync(packagePath)) {
    try {
      const pkg = JSON.parse(readFileSync(packagePath, "utf8"));
      if (typeof pkg.packageManager === "string") {
        if (pkg.packageManager.startsWith("pnpm@")) {
          return "pnpm";
        }
        if (pkg.packageManager.startsWith("npm@")) {
          return "npm";
        }
      }
    } catch {
      // Ignore malformed package.json here; config parsing validates it later.
    }
  }

  if (existsSync(path.join(cwd, "pnpm-lock.yaml"))) {
    return "pnpm";
  }
  return "npm";
}

export function resolveScriptCommand(
  cwd,
  environment = process.env,
  platform = process.platform,
  scriptName,
) {
  if (environment.npm_lifecycle_event === scriptName) {
    throw new Error(
      `Script "${scriptName}" would recursively invoke itself`,
    );
  }
  const manager = detectPackageManager(cwd, environment);
  const command = platform === "win32" ? `${manager}.cmd` : manager;
  return { args: ["run", scriptName], command, manager };
}