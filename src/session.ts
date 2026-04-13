import { createHash, randomBytes } from "node:crypto";

export interface SessionConfig {
  provider: string;
  model: string;
  port: number;
  createdAt?: number;
  expiresAt?: number;
}

export interface Session {
  key: string;
  provider: string;
  model: string;
  port: number;
  createdAt: number;
  expiresAt?: number;
}

export function createSession(config: SessionConfig): Session {
  return {
    key: `osapik_${randomBytes(24).toString("hex")}`,
    provider: config.provider,
    model: config.model,
    port: config.port,
    createdAt: config.createdAt ?? Date.now(),
    ...(config.expiresAt !== undefined ? { expiresAt: config.expiresAt } : {})
  };
}

export function isAuthorized(headerValue: string | undefined, session: Session): boolean {
  if (!headerValue) {
    return false;
  }

  const [scheme, token] = headerValue.split(" ");
  return scheme === "Bearer" && token === session.key;
}

export function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}
