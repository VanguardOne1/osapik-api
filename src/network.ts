import os from "node:os";

export function getLanIpAddress(): string | undefined {
  const interfaces = os.networkInterfaces();

  for (const details of Object.values(interfaces)) {
    for (const entry of details ?? []) {
      if (entry.family === "IPv4" && !entry.internal) {
        return entry.address;
      }
    }
  }

  return undefined;
}
