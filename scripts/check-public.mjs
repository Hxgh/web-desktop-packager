import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";

const binaryExtensions = new Set([".png", ".ico", ".icns"]);
const localFiles =
  /^(?:\.env(?:\..*)?|.*\.(?:pem|key|p12|pfx|sqlite3?|db|log)|.*(?:token|credentials|secret).*)$/i;
const localDirectories =
  /(?:^|\/)(?:\.git|node_modules|dist|desktop-release|coverage)(?:\/|$)/i;
const email =
  /[\w.+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63})(?![\w.-])/gi;

const secretPatterns = [
  ["私钥", /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/g],
  [
    "GitHub 凭据",
    /\b(?:gh[pousr]_[a-z0-9]{30,}|github_pat_[a-z0-9_]{30,})\b/gi,
  ],
  ["npm 凭据", /\bnpm_[a-z0-9]{30,}\b/gi],
  [
    "代理认证信息",
    /\b(?:https?|socks5h?):\/\/[a-z0-9%._~-]+:[a-z0-9%._~-]+@([a-z0-9.-]+)/gi,
  ],
  [
    "本机用户目录",
    /(?:\/(?:Users|home)\/|[a-z]:\\Users\\)[a-z0-9_.-]+/gi,
  ],
  [
    "内网 IP",
    /(?<![0-9.])(?:10|172\.(?:1[6-9]|2\d|3[01])|192\.168)(?:\.\d{1,3}){3}(?![0-9.])/g,
  ],
];

const args = process.argv.slice(2);
const scanTree = args.length === 2 && args[0] === "--tree";
if (args.length && !scanTree) {
  console.error("Usage: node scripts/check-public.mjs [--tree <directory>]");
  process.exit(2);
}

const root = scanTree
  ? resolve(args[1])
  : execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
    }).trim();

function listTree(directory = "") {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(
    (entry) => {
      const relativePath = directory
        ? `${directory}/${entry.name}`
        : entry.name;
      if (localDirectories.test(relativePath) || !entry.isDirectory()) {
        return [relativePath];
      }
      return listTree(relativePath);
    },
  );
}

function reservedDomain(domain) {
  return /^(?:localhost|127\.0\.0\.1|users\.noreply\.github\.com|(?:[\w-]+\.)*example\.(?:com|net|org)|(?:[\w-]+\.)*(?:test|invalid|example))$/i.test(
    domain,
  );
}

function reportMatches(source, report, filePath = "") {
  const isLockfile = /(?:^|\/)pnpm-lock\.yaml$/.test(filePath);
  const effectiveSource = isLockfile
    ? source.replace(/^(\s*deprecated:).*$/gm, "$1")
    : source;
  for (const match of effectiveSource.matchAll(email)) {
    if (
      !reservedDomain(match[1]) &&
      !/^\d+x\d+@[123]x\.png$/i.test(match[0])
    ) {
      report("非占位邮箱", match.index);
    }
  }
  for (const [kind, pattern] of secretPatterns) {
    if (kind === "内网 IP" && isLockfile) {
      continue;
    }
    for (const match of effectiveSource.matchAll(pattern)) {
      if (kind === "代理认证信息" && reservedDomain(match[1])) {
        continue;
      }
      report(kind, match.index);
    }
  }
}

const paths = scanTree
  ? listTree()
  : execFileSync(
      "git",
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { cwd: root, encoding: "utf8" },
    )
      .split("\0")
      .filter(Boolean);

let findings = 0;
for (const relativePath of new Set(paths)) {
  const location = join(root, relativePath);
  const stat = lstatSync(location, { throwIfNoEntry: false });
  if (!stat) {
    continue;
  }
  if (relativePath === "CLAUDE.md" && stat.isSymbolicLink()) {
    continue;
  }

  let sensitiveName = false;
  reportMatches(relativePath, () => {
    sensitiveName = true;
  });
  const baseName = basename(relativePath);
  if (
    sensitiveName ||
    localDirectories.test(relativePath) ||
    localFiles.test(baseName) ||
    !stat.isFile()
  ) {
    console.error("发布范围含本机数据路径、个人信息或非普通文件（已隐藏路径）。");
    findings += 1;
    continue;
  }

  if (binaryExtensions.has(extname(relativePath))) {
    continue;
  }
  const bytes = readFileSync(location);
  if (bytes.includes(0)) {
    console.error(`${relativePath} 含未审核的二进制内容。`);
    findings += 1;
    continue;
  }
  const source = bytes.toString("utf8");
  reportMatches(
    source,
    (kind, offset) => {
      const line = source.slice(0, offset).split("\n").length;
      console.error(`${relativePath}:${line} ${kind}（已隐藏匹配内容）`);
      findings += 1;
    },
    relativePath,
  );
}

if (findings > 0) {
  console.error(`隐私检查发现 ${findings} 个匹配，请人工核对。`);
  process.exitCode = 1;
} else {
  console.log(`隐私检查通过（${new Set(paths).size} 个路径）。`);
}