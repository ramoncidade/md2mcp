import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Validator, type Schema } from "@cfworker/json-schema";
import { parseDocument } from "yaml";
import type { Md2McpDiagnostic } from "../diagnostics.js";
import { resolveContainedPath, toPosixRelativePath } from "../security/paths.js";
import {
  DEFAULT_SECURITY_EXCLUDES,
  RawConfigSchema,
  type ResolvedMd2McpConfig,
} from "./schema.js";

const DEFAULT_CONFIG_FILENAMES = [
  "md2mcp.yml",
  "md2mcp.yaml",
  "md2mcp.json",
] as const;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_SCHEMA_PATH = path.resolve(
  __dirname,
  "../../../../schemas/md2mcp.config.schema.json"
);

let cachedJsonSchemaValidator: Validator | undefined;

function getJsonSchemaValidator(): Validator {
  if (!cachedJsonSchemaValidator) {
    const raw = readFileSync(REPO_SCHEMA_PATH, "utf8");
    const schema = JSON.parse(raw) as Schema;
    cachedJsonSchemaValidator = new Validator(schema, "2020-12", false);
  }
  return cachedJsonSchemaValidator;
}

export function validateConfigAgainstJsonSchema(
  input: unknown,
  file?: string
): Md2McpDiagnostic[] {
  const validator = getJsonSchemaValidator();
  const result = validator.validate(input);
  if (result.valid) {
    return [];
  }

  return result.errors.map((err) => ({
    severity: "error" as const,
    code: "CONFIG_SCHEMA_ERROR" as const,
    message: `${err.instanceLocation || "/"}: ${err.error}`,
    ...(file ? { file } : {}),
  }));
}

export interface LoadConfigResult {
  readonly config: ResolvedMd2McpConfig | null;
  readonly diagnostics: readonly Md2McpDiagnostic[];
}

export function loadConfig(
  workspaceRoot: string,
  explicitConfigPath?: string
): LoadConfigResult {
  const diagnostics: Md2McpDiagnostic[] = [];
  const realWorkspaceRoot = realpathSync(path.resolve(workspaceRoot));

  let resolvedConfigFile: string | undefined;
  let relativeConfigFile: string | undefined;

  if (explicitConfigPath) {
    const contained = resolveContainedPath(realWorkspaceRoot, explicitConfigPath);
    if (!contained.ok) {
      diagnostics.push({
        severity: "error",
        code: "PATH_TRAVERSAL",
        message: `Configuration path '${explicitConfigPath}' escapes workspace root`,
        file: explicitConfigPath,
      });
      return { config: null, diagnostics };
    }
    if (!existsSync(contained.resolved)) {
      diagnostics.push({
        severity: "error",
        code: "CONFIG_NOT_FOUND",
        message: `Configuration file not found: ${contained.relativePosix}`,
        file: contained.relativePosix,
      });
      return { config: null, diagnostics };
    }
    resolvedConfigFile = contained.resolved;
    relativeConfigFile = contained.relativePosix;
  } else {
    for (const candidate of DEFAULT_CONFIG_FILENAMES) {
      const fullPath = path.join(realWorkspaceRoot, candidate);
      if (existsSync(fullPath)) {
        resolvedConfigFile = fullPath;
        relativeConfigFile = candidate;
        break;
      }
    }
  }

  let rawData: unknown = {};

  if (resolvedConfigFile && relativeConfigFile) {
    const text = readFileSync(resolvedConfigFile, "utf8");
    if (relativeConfigFile.endsWith(".json")) {
      try {
        rawData = JSON.parse(text);
      } catch (err) {
        diagnostics.push({
          severity: "error",
          code: "CONFIG_PARSE_ERROR",
          message: `Invalid JSON configuration: ${err instanceof Error ? err.message : "parse error"}`,
          file: relativeConfigFile,
        });
        return { config: null, diagnostics };
      }
    } else {
      const doc = parseDocument(text, {
        schema: "core",
        strict: true,
        uniqueKeys: true,
      });

      if (doc.errors.length > 0) {
        for (const err of doc.errors) {
          const linePos = err.linePos?.[0];
          diagnostics.push({
            severity: "error",
            code: "CONFIG_PARSE_ERROR",
            message: err.message,
            file: relativeConfigFile,
            ...(linePos ? { line: linePos.line, column: linePos.col } : {}),
          });
        }
        return { config: null, diagnostics };
      }

      rawData = doc.toJS() ?? {};
    }
  }

  if (typeof rawData !== "object" || rawData === null || Array.isArray(rawData)) {
    diagnostics.push({
      severity: "error",
      code: "CONFIG_SCHEMA_ERROR",
      message: "Configuration root must be a mapping/object",
      ...(relativeConfigFile ? { file: relativeConfigFile } : {}),
    });
    return { config: null, diagnostics };
  }

  const jsonSchemaDiagnostics = validateConfigAgainstJsonSchema(
    rawData,
    relativeConfigFile
  );
  if (jsonSchemaDiagnostics.length > 0) {
    return { config: null, diagnostics: jsonSchemaDiagnostics };
  }

  const parsed = RawConfigSchema.safeParse(rawData);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      diagnostics.push({
        severity: "error",
        code: "CONFIG_SCHEMA_ERROR",
        message: `${issue.path.join(".") || "config"}: ${issue.message}`,
        ...(relativeConfigFile ? { file: relativeConfigFile } : {}),
      });
    }
    return { config: null, diagnostics };
  }

  const data = parsed.data;
  const sourceContainment = resolveContainedPath(
    realWorkspaceRoot,
    data.source.root
  );
  if (!sourceContainment.ok) {
    diagnostics.push({
      severity: "error",
      code: "PATH_TRAVERSAL",
      message: `source.root '${data.source.root}' must stay inside workspace root`,
      ...(relativeConfigFile ? { file: relativeConfigFile } : {}),
    });
    return { config: null, diagnostics };
  }

  const outputContainment = resolveContainedPath(
    realWorkspaceRoot,
    data.output.dir
  );
  if (!outputContainment.ok) {
    diagnostics.push({
      severity: "error",
      code: "PATH_TRAVERSAL",
      message: `output.dir '${data.output.dir}' must stay inside workspace root`,
      ...(relativeConfigFile ? { file: relativeConfigFile } : {}),
    });
    return { config: null, diagnostics };
  }

  const outputRelFromSource = toPosixRelativePath(
    path.relative(sourceContainment.resolved, outputContainment.resolved)
  );
  const autoOutputExclude =
    outputRelFromSource && !outputRelFromSource.startsWith("..")
      ? [`${outputRelFromSource}/**`]
      : [];

  const effectiveExclude = Array.from(
    new Set([
      ...DEFAULT_SECURITY_EXCLUDES,
      ...autoOutputExclude,
      ...data.source.exclude,
    ])
  );

  const fallbackProjectName = path.basename(realWorkspaceRoot) || "md2mcp-docs";

  const config: ResolvedMd2McpConfig = {
    version: data.version,
    workspaceRoot: realWorkspaceRoot,
    ...(relativeConfigFile ? { configPath: relativeConfigFile } : {}),
    project: {
      name: data.project.name ?? fallbackProjectName,
      description: data.project.description ?? "",
      defaultLang: data.project.defaultLang,
      version: data.project.version,
    },
    source: {
      root: sourceContainment.relativePosix || ".",
      absoluteRoot: sourceContainment.resolved,
      include: data.source.include,
      exclude: data.source.exclude,
      effectiveExclude,
      allowSymlinksWithinRoot: data.source.allowSymlinksWithinRoot,
      defaultVisibility: data.source.defaultVisibility,
      allowedAssetExtensions: data.source.allowedAssetExtensions.map((ext) =>
        ext.toLowerCase()
      ),
    },
    output: {
      dir: outputContainment.relativePosix || "dist/md2mcp",
      absoluteDir: outputContainment.resolved,
    },
    site: {
      basePath: data.site.basePath,
      ...(data.site.mcpEndpointUrl
        ? { mcpEndpointUrl: data.site.mcpEndpointUrl }
        : {}),
      ...(data.site.repositoryUrl
        ? { repositoryUrl: data.site.repositoryUrl }
        : {}),
    },
    mcp: {
      serverName: data.mcp.serverName,
      uriPrefix: data.mcp.uriPrefix,
    },
    limits: {
      maxDocumentBytes: data.limits.maxDocumentBytes,
      maxAssetBytes: data.limits.maxAssetBytes,
      maxDocuments: data.limits.maxDocuments,
    },
    validation: {
      failOnBrokenLinks: data.validation.failOnBrokenLinks,
      failOnEmptyDocuments: data.validation.failOnEmptyDocuments,
    },
  };

  return { config, diagnostics };
}
