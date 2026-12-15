import { chmodSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(rootDir, "dist");
const cliPath = path.join(distDir, "cli.mjs");

rmSync(distDir, { force: true, recursive: true });
mkdirSync(distDir, { recursive: true });

await build({
  bundle: true,
  entryPoints: [path.join(rootDir, "src", "cli.mjs")],
  external: ["electron-builder", "app-builder-lib", "@electron/get"],
  format: "esm",
  legalComments: "inline",
  outfile: cliPath,
  platform: "node",
  target: "node22",
});

chmodSync(cliPath, 0o755);