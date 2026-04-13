import { getRelayRuntimeConfig } from "./config.js";
import { buildRelayServer } from "./server.js";

const config = getRelayRuntimeConfig();

const app = buildRelayServer({
  requestTimeoutMs: config.requestTimeoutMs
});

app
  .listen({
    host: config.host,
    port: config.port,
    tunnelPort: config.tunnelPort
  })
  .then(() => {
    console.log(`osapik relay running at ${config.publicBaseUrl.replace(/\/v1$/, "")}`);
    console.log(`Tunnel endpoint: ${config.relayWsUrl}`);
  })
  .catch((error) => {
    console.error("Failed to start osapik relay:", error);
    process.exit(1);
  });
