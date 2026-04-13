export interface RelayRuntimeConfig {
  host: string;
  port: number;
  tunnelPort: number;
  requestTimeoutMs: number;
  publicBaseUrl: string;
  relayWsUrl: string;
  healthUrl: string;
}

export function getRelayRuntimeConfig(env = process.env): RelayRuntimeConfig {
  const host = env.OSAPIK_RELAY_HOST ?? "127.0.0.1";
  const port = parsePositiveInteger(env.OSAPIK_RELAY_PORT, 8787);
  const tunnelPort = parsePositiveInteger(env.OSAPIK_RELAY_TUNNEL_PORT, 8788);
  const requestTimeoutMs = parsePositiveInteger(env.OSAPIK_RELAY_REQUEST_TIMEOUT_MS, 120_000);
  const reachableHost = host === "0.0.0.0" ? "127.0.0.1" : host;

  const publicBaseUrl = env.OSAPIK_PUBLIC_BASE_URL ?? `http://${reachableHost}:${port}/v1`;
  const relayWsUrl = env.OSAPIK_RELAY_WS_URL ?? `ws://${reachableHost}:${tunnelPort}`;
  const healthUrl = toHealthUrl(publicBaseUrl);

  return {
    host,
    port,
    tunnelPort,
    requestTimeoutMs,
    publicBaseUrl,
    relayWsUrl,
    healthUrl
  };
}

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function toHealthUrl(publicBaseUrl: string): string {
  try {
    const url = new URL(publicBaseUrl);
    url.pathname = "/health";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return "http://127.0.0.1:8787/health";
  }
}
