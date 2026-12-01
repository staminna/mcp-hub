#!/usr/bin/env node
import { createCLI, helpArgs } from "./cli/index.js";

const program = createCLI();
program.parse(helpArgs(process.argv));
