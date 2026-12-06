import {
  buildArtifacts,
  formatDiagnostic,
  validateProject,
  type Md2McpDiagnostic,
} from "@md2mcp/core";

export interface CliIo {
  readonly stdout: (message: string) => void;
  readonly stderr: (message: string) => void;
}

const DEFAULT_IO: CliIo = {
  stdout: (msg) => process.stdout.write(`${msg}\n`),
  stderr: (msg) => process.stderr.write(`${msg}\n`),
};

const USAGE_TEXT = [
  "md2mcp — Publish Git-versioned Markdown as static docs and MCP artifacts",
  "",
  "Usage:",
  "  md2mcp validate [--root <dir>] [--config <path>] [--json]",
  "  md2mcp build    [--root <dir>] [--config <path>] [--out <dir>] [--json]",
  "",
  "Options:",
  "  --root <dir>     Workspace root directory (default: current directory)",
  "  --config <path>  Relative path to md2mcp.yml / md2mcp.json inside workspace",
  "  --out <dir>      Relative output directory override inside workspace",
  "  --json           Emit structured JSON output",
  "  -h, --help       Show this help text",
].join("\n");

interface ParsedArgs {
  readonly command?: string;
  readonly root: string;
  readonly config?: string;
  readonly out?: string;
  readonly json: boolean;
  readonly help: boolean;
  readonly error?: string;
}

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  let command: string | undefined;
  let root = process.cwd();
  let config: string | undefined;
  let out: string | undefined;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "-h" || arg === "--help") {
      help = true;
      continue;
    }
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--root") {
      const value = argv[++i];
      if (!value) {
        return { root, json, help, error: "Missing value for --root" };
      }
      root = value;
      continue;
    }
    if (arg === "--config") {
      const value = argv[++i];
      if (!value) {
        return { root, json, help, error: "Missing value for --config" };
      }
      config = value;
      continue;
    }
    if (arg === "--out") {
      const value = argv[++i];
      if (!value) {
        return { root, json, help, error: "Missing value for --out" };
      }
      out = value;
      continue;
    }
    if (arg.startsWith("-")) {
      return { root, json, help, error: `Unknown option: ${arg}` };
    }
    if (!command) {
      command = arg;
    } else {
      return { root, json, help, error: `Unexpected positional argument: ${arg}` };
    }
  }

  return {
    ...(command ? { command } : {}),
    root,
    ...(config ? { config } : {}),
    ...(out ? { out } : {}),
    json,
    help,
  };
}

function emitDiagnostics(
  diagnostics: readonly Md2McpDiagnostic[],
  io: CliIo
): void {
  for (const diag of diagnostics) {
    const formatted = formatDiagnostic(diag);
    if (diag.severity === "error") {
      io.stderr(formatted);
    } else {
      io.stdout(formatted);
    }
  }
}

export function runCli(
  argv: readonly string[],
  io: CliIo = DEFAULT_IO
): number {
  const parsed = parseCliArgs(argv);

  if (parsed.help || !parsed.command) {
    io.stdout(USAGE_TEXT);
    return parsed.error ? 2 : 0;
  }

  if (parsed.error) {
    io.stderr(`Error: ${parsed.error}`);
    io.stderr(USAGE_TEXT);
    return 2;
  }

  if (parsed.command !== "validate" && parsed.command !== "build") {
    io.stderr(`Unknown command: '${parsed.command}'. Expected 'validate' or 'build'.`);
    return 2;
  }

  const pipelineOptions = {
    workspaceRoot: parsed.root,
    ...(parsed.config ? { configPath: parsed.config } : {}),
    ...(parsed.out ? { outputDir: parsed.out } : {}),
  };

  if (parsed.command === "validate") {
    const result = validateProject(pipelineOptions);
    if (parsed.json) {
      io.stdout(
        JSON.stringify(
          {
            command: "validate",
            ok: result.ok,
            buildHash: result.manifest?.buildHash ?? null,
            documents: result.manifest?.stats.totalDocuments ?? 0,
            assets: result.manifest?.stats.totalAssets ?? 0,
            diagnostics: result.diagnostics,
          },
          null,
          2
        )
      );
    } else {
      emitDiagnostics(result.diagnostics, io);
      if (result.ok && result.manifest) {
        io.stdout(
          `Validation succeeded: ${result.manifest.stats.totalDocuments} documents, ${result.manifest.stats.totalAssets} assets (buildHash: ${result.manifest.buildHash.slice(0, 12)})`
        );
      }
    }
    return result.ok ? 0 : 1;
  }

  const result = buildArtifacts(pipelineOptions);
  if (parsed.json) {
    io.stdout(
      JSON.stringify(
        {
          command: "build",
          ok: result.ok,
          artifactsDir: result.artifactsDir ?? null,
          buildHash: result.manifest?.buildHash ?? null,
          documents: result.manifest?.stats.totalDocuments ?? 0,
          assets: result.manifest?.stats.totalAssets ?? 0,
          diagnostics: result.diagnostics,
        },
        null,
        2
      )
    );
  } else {
    emitDiagnostics(result.diagnostics, io);
    if (result.ok && result.manifest && result.artifactsDir) {
      io.stdout(
        `Build succeeded: ${result.manifest.stats.totalDocuments} documents, ${result.manifest.stats.totalAssets} assets -> ${result.artifactsDir} (buildHash: ${result.manifest.buildHash.slice(0, 12)})`
      );
    }
  }
  return result.ok ? 0 : 1;
}
