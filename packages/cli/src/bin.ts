#!/usr/bin/env node
import { runCli } from "./cli.js";

const exitCode = runCli(process.argv.slice(2));
process.exit(exitCode);
