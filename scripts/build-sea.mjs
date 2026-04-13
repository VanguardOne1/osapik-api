import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const platform = process.platform;
const outDir = join(process.cwd(), "release");
mkdirSync(outDir, { recursive: true });

const sourceBinary = process.execPath;
const targetBinaryName =
  platform === "win32" ? "osapik.exe" : "osapik";
const targetBinary = join(outDir, targetBinaryName);
const blobPath = join(process.cwd(), "dist", "osapik.blob");

if (!existsSync(blobPath)) {
  throw new Error("Missing SEA blob. Run `npm run build` and `npm run sea:prep` first.");
}

copyFileSync(sourceBinary, targetBinary);

if (platform === "darwin") {
  spawn("codesign", ["--remove-signature", targetBinary], false);
}

const args = [
  targetBinary,
  "NODE_SEA_BLOB",
  blobPath,
  "--sentinel-fuse",
  "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"
];

if (platform === "darwin") {
  args.push("--macho-segment-name", "NODE_SEA");
}

spawn(process.execPath, [getPostjectCliPath(), ...args]);

console.log(`Built SEA binary at ${targetBinary}`);

function spawn(command, args) {
  const result = spawnSync(command, args, {
    stdio: "inherit"
  });

  if (result.status !== 0) {
    throw new Error(`Command failed: ${command} ${args.join(" ")}`);
  }
}

function getPostjectCliPath() {
  return join(
    process.cwd(),
    "node_modules",
    "postject",
    "dist",
    "cli.js"
  );
}
