import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MINIMAL_FIXTURE = path.resolve(__dirname, "../../../fixtures/minimal-docs");

const tempDirs: string[] = [];

function createFixtureCopy(): string {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "md2mcp-cli-"));
  tempDirs.push(workspace);
  mkdirSync(path.join(workspace, "docs/assets"), { recursive: true });
  mkdirSync(path.join(workspace, "docs/internal"), { recursive: true });
  for (const rel of [
    "md2mcp.yml",
    "README.md",
    "docs/architecture.md",
    "docs/setup.md",
    "docs/internal/secret-notes.md",
    "docs/assets/diagram.svg",
  ]) {
    writeFileSync(
      path.join(workspace, rel),
      readFileSync(path.join(MINIMAL_FIXTURE, rel))
    );
  }
  return workspace;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("@md2mcp/cli commands", () => {
  it("runs explicit validate and build commands with JSON and human output", () => {
    const workspace = createFixtureCopy();
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (msg: string) => out.push(msg),
      stderr: (msg: string) => err.push(msg),
    };

    const validateCode = runCli(["validate", "--root", workspace, "--json"], io);
    expect(validateCode).toBe(0);
    expect(err).toHaveLength(0);
    const validateJson = JSON.parse(out.join("\n")) as {
      ok: boolean;
      documents: number;
      buildHash: string;
    };
    expect(validateJson.ok).toBe(true);
    expect(validateJson.documents).toBe(3);
    expect(validateJson.buildHash).toMatch(/^[a-f0-9]{64}$/);

    out.length = 0;
    const buildCode = runCli(
      ["build", "--root", workspace, "--out", "dist/out", "--json"],
      io
    );
    expect(buildCode).toBe(0);
    const buildJson = JSON.parse(out.join("\n")) as {
      ok: boolean;
      artifactsDir: string;
      buildHash: string;
    };
    expect(buildJson.ok).toBe(true);
    expect(buildJson.buildHash).toBe(validateJson.buildHash);
    expect(buildJson.artifactsDir).toContain("dist/out/artifacts");
  });

  it("returns exit code 1 on validation errors and 2 on unknown commands", () => {
    const workspace = createFixtureCopy();
    writeFileSync(path.join(workspace, "docs/broken.md"), "[Bad](./missing.md)\n");

    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (msg: string) => out.push(msg),
      stderr: (msg: string) => err.push(msg),
    };

    const failCode = runCli(["validate", "--root", workspace], io);
    expect(failCode).toBe(1);
    expect(err.join("\n")).toContain("BROKEN_INTERNAL_LINK");

    const badCmdCode = runCli(["unknown-cmd"], io);
    expect(badCmdCode).toBe(2);
  });
});
