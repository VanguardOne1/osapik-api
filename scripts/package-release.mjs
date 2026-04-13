import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, extname } from "node:path";

const rootDir = process.cwd();
const releaseDir = join(rootDir, "release");
const packageJson = JSON.parse(readFileSync(join(rootDir, "package.json"), "utf8"));
const version = typeof packageJson.version === "string" ? packageJson.version : "0.0.0";
const arch = process.arch;
const platform = getPlatformLabel(process.platform);
const sourceName = process.platform === "win32" ? "osapik.exe" : "osapik";
const sourcePath = join(releaseDir, sourceName);

if (!existsSync(sourcePath)) {
  throw new Error(`Missing SEA binary at ${sourcePath}. Run node scripts/build-sea.mjs first.`);
}

const targetName = buildTargetName(version, platform, arch, extname(sourceName));
const targetPath = join(releaseDir, targetName);

if (sourcePath !== targetPath) {
  try {
    renameSync(sourcePath, targetPath);
  } catch {
    copyFileSync(sourcePath, targetPath);
  }
}

const binary = readFileSync(targetPath);
const checksum = createHash("sha256").update(binary).digest("hex");
writeFileSync(join(releaseDir, `${targetName}.sha256`), `${checksum}  ${targetName}\n`, "utf8");

if (process.platform === "win32") {
  writeFileSync(join(releaseDir, "Open Osapik.cmd"), buildWindowsLauncher(targetName), "utf8");
}

console.log(`Prepared release asset ${targetName}`);

function getPlatformLabel(value) {
  if (value === "win32") {
    return "windows";
  }

  if (value === "darwin") {
    return "macos";
  }

  return "linux";
}

function buildTargetName(version, platform, arch, extension) {
  const suffix = extension || "";
  return `osapik-v${version}-${platform}-${arch}${suffix}`;
}

function buildWindowsLauncher(targetName) {
  return [
    "@echo off",
    "setlocal",
    "title osapik",
    "cd /d \"%~dp0\"",
    "",
    `if not exist "%~dp0${targetName}" (`,
    `  echo Missing ${targetName}.`,
    "  pause",
    "  exit /b 1",
    ")",
    "",
    `"%~dp0${targetName}" share`,
    "if errorlevel 1 (",
    "  echo.",
    "  echo osapik stopped because of an error.",
    "  pause",
    "  exit /b 1",
    ")",
    ""
  ].join("\r\n");
}
