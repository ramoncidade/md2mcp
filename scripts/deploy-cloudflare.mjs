#!/usr/bin/env node
/**
 * Isolated Cloudflare deployment adapter script.
 *
 * Keeps `md2mcp build` 100% provider-agnostic while deploying:
 *   1. Static site (`<outputDir>/site`) -> Cloudflare Pages (optional, independent domain)
 *   2. MCP endpoint (`@md2mcp/cloudflare-worker` + `<outputDir>/artifacts` bound atomically via ASSETS) -> Cloudflare Workers
 *
 * Secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) are read strictly from environment variables.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const WORKER_PKG_DIR = path.join(REPO_ROOT, "packages/cloudflare-worker");
const WORKER_ENTRY = path.join(WORKER_PKG_DIR, "src/index.ts");

function parseArgs(argv) {
  const opts = {
    artifactsDir: path.join(REPO_ROOT, "dist/md2mcp/artifacts"),
    siteDir: path.join(REPO_ROOT, "dist/md2mcp/site"),
    env: "preview",
    workerName: process.env.CLOUDFLARE_WORKER_NAME || "md2mcp-worker",
    pagesProject: process.env.CLOUDFLARE_PAGES_PROJECT || "",
    pagesBranch: process.env.CLOUDFLARE_PAGES_BRANCH || "preview",
    allowedOrigins: process.env.ALLOWED_ORIGINS || "",
    dryRun: false,
    skipPages: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--artifacts") opts.artifactsDir = path.resolve(argv[++i]);
    else if (arg === "--site") opts.siteDir = path.resolve(argv[++i]);
    else if (arg === "--env") opts.env = argv[++i];
    else if (arg === "--worker-name") opts.workerName = argv[++i];
    else if (arg === "--pages-project") opts.pagesProject = argv[++i];
    else if (arg === "--pages-branch") opts.pagesBranch = argv[++i];
    else if (arg === "--allowed-origins") opts.allowedOrigins = argv[++i];
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--skip-pages") opts.skipPages = true;
    else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function runCommand(cmd, args, cwd) {
  const result = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${cmd} ${args.join(" ")}`);
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  const manifestPath = path.join(opts.artifactsDir, "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error(
      `Artifacts manifest not found at ${manifestPath}. Run 'md2mcp build' first.`
    );
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const buildHash = manifest.buildHash;

  const effectiveWorkerName =
    opts.env === "production" ? opts.workerName : `${opts.workerName}-preview`;

  const stagingDir = path.join(REPO_ROOT, ".wrangler/deploy-staging");
  rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(stagingDir, { recursive: true });

  const generatedWranglerConfig = path.join(stagingDir, "wrangler.generated.json");
  writeFileSync(
    generatedWranglerConfig,
    JSON.stringify(
      {
        name: effectiveWorkerName,
        main: WORKER_ENTRY,
        compatibility_date: "2026-12-01",
        compatibility_flags: ["nodejs_compat"],
        assets: {
          directory: opts.artifactsDir,
          binding: "ASSETS",
        },
        vars: {
          ALLOWED_ORIGINS: opts.allowedOrigins,
        },
      },
      null,
      2
    ),
    "utf8"
  );

  console.log(
    `[md2mcp:deploy] Preparing atomic Cloudflare Worker '${effectiveWorkerName}' (env=${opts.env}, buildHash=${buildHash.slice(0, 12)}, dryRun=${opts.dryRun})`
  );

  const wranglerBin = path.join(REPO_ROOT, "node_modules/.bin/wrangler");
  const deployArgs = [
    "deploy",
    "--config",
    generatedWranglerConfig,
    ...(opts.dryRun
      ? ["--dry-run", "--outdir", path.join(stagingDir, "bundle")]
      : []),
  ];
  runCommand(wranglerBin, deployArgs, REPO_ROOT);

  if (!opts.skipPages && opts.pagesProject && existsSync(opts.siteDir)) {
    if (opts.dryRun) {
      console.log(
        `[md2mcp:deploy] Dry-run: skipping Cloudflare Pages upload for project '${opts.pagesProject}' (${opts.siteDir})`
      );
    } else {
      console.log(
        `[md2mcp:deploy] Publishing static site '${opts.siteDir}' to Cloudflare Pages project '${opts.pagesProject}' (branch=${opts.pagesBranch})`
      );
      runCommand(
        wranglerBin,
        [
          "pages",
          "deploy",
          opts.siteDir,
          "--project-name",
          opts.pagesProject,
          "--branch",
          opts.env === "production" ? "main" : opts.pagesBranch,
        ],
        REPO_ROOT
      );
    }
  }

  console.log(
    `[md2mcp:deploy] Completed successfully for buildHash=${buildHash}`
  );
}

main();
