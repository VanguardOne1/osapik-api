import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const rootDir = process.cwd();
const packageJsonPath = join(rootDir, "package.json");
const outputPath = join(rootDir, "src", "version.ts");

const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
const version = typeof packageJson.version === "string" ? packageJson.version : "0.0.0";
const nextContent = `export const VERSION = "${version}";\n`;

writeFileSync(outputPath, nextContent, "utf8");
