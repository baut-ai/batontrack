#!/usr/bin/env node
// Writes the showcase page (ui/showcase.js) to a file: `npm run showcase`.
// Usage: node write-showcase.mjs [<file>]      default: showcase-dist/design.html
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { renderShowcase } from "../ui/showcase.js";

const file = resolve(process.argv[2] || "showcase-dist/design.html");
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, renderShowcase());
console.log("showcase written to " + file);
