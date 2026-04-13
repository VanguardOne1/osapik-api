import { Command } from "commander";
import type { FastifyInstance } from "fastify";
import { basename } from "node:path";
import { getLanIpAddress } from "./network.js";
import { OllamaProvider } from "./providers/ollama.js";
import { promptForModel } from "./prompt.js";
import { buildServer } from "./server.js";
import { createSession, type Session } from "./session.js";
import { registerShutdown } from "./shutdown.js";
import { HttpError } from "./errors.js";
import { getRelayRuntimeConfig } from "./relay/config.js";
import { buildRelayServer, type RelayService } from "./relay/server.js";
import { connectShareTunnel, type ShareTunnel } from "./share/tunnel-client.js";
import type { Provider } from "./types.js";
import { VERSION } from "./version.js";

export async function runCli(argv = process.argv): Promise<void> {
  if (argv.includes("--version") || argv.includes("-V")) {
    console.log(VERSION);
    return;
  }

  const program = new Command();

  program
    .name("osapik")
    .description("Temporary API-key gateway for locally hosted AI models.")
    .showHelpAfterError();

  program
    .command("start")
    .description("Start a temporary local/LAN OpenAI-compatible gateway backed by Ollama.")
    .option("--model <model>", "The installed Ollama model to expose")
    .option("--port <port>", "The port to listen on", parsePort, 8010)
    .action(async (options: { model?: string; port: number }) => {
      await startCommand(options.model, options.port);
    });

  program
    .command("share")
    .description("Start a temporary public share backed by the osapik relay.")
    .option("--model <model>", "The installed Ollama model to expose")
    .option("--port <port>", "The local port to listen on", parsePort, 8010)
    .option("--details", "Print endpoint and session details")
    .option("--verbose", "Alias for --details")
    .action(async (options: { model?: string; port: number; details?: boolean; verbose?: boolean }) => {
      await shareCommand(options.model, options.port, options.details === true || options.verbose === true);
    });

  await program.parseAsync(argv);
}

async function startCommand(model: string | undefined, port: number) {
  const runtime = await startLocalRuntime(model, port);

  registerShutdown(async () => {
    console.log("\nStopping osapik and invalidating the API key...");
    await runtime.server.close();
  });

  printLocalSummary(runtime);
}

async function shareCommand(model: string | undefined, port: number, verbose: boolean) {
  const runtime = await startLocalRuntime(model, port);
  const relayConfig = getRelayRuntimeConfig();
  let tunnel: ShareTunnel | undefined;
  let embeddedRelay: RelayService | undefined;

  try {
    const shareRuntime = await connectShareTunnelWithAutoRelay(runtime, relayConfig);
    tunnel = shareRuntime.tunnel;
    embeddedRelay = shareRuntime.embeddedRelay;
  } catch (error) {
    await runtime.server.close();
    handleStartupError(error);
  }

  const stop = async (reason: string) => {
    if (tunnel) {
      await tunnel.close(reason);
      tunnel = undefined;
    }

    if (embeddedRelay) {
      await embeddedRelay.close();
      embeddedRelay = undefined;
    }

    await runtime.server.close();
  };

  registerShutdown(async () => {
    console.log("\nStopping osapik and revoking the public share...");
    await stop("host_stopped");
  });

  printShareSummary(runtime, relayConfig.publicBaseUrl, relayConfig.relayWsUrl, verbose);
}

async function startLocalRuntime(model: string | undefined, port: number) {
  const provider = new OllamaProvider();
  const availableModels = await listOllamaModels(provider);
  const selectedModel = model
    ? validateSelectedModel(model, availableModels)
    : await promptForModel(availableModels);

  const session = createSession({
    provider: provider.name,
    model: selectedModel,
    port
  });

  const server = buildServer(session, provider);
  await listen(server, port);

  const localUrl = `http://127.0.0.1:${port}/v1`;
  const healthUrl = `http://127.0.0.1:${port}/health`;
  const lanIp = getLanIpAddress();
  const lanUrl = lanIp ? `http://${lanIp}:${port}/v1` : "Unavailable";

  void provider.warmModel(selectedModel).catch(() => undefined);

  return {
    provider,
    server,
    session,
    localUrl,
    healthUrl,
    lanUrl
  };
}

async function listen(server: FastifyInstance, port: number) {
  try {
    await server.listen({
      host: "0.0.0.0",
      port
    });
  } catch (error) {
    handleStartupError(error);
  }
}

function printLocalSummary(runtime: RuntimeDetails) {
  console.log("osapik session started");
  console.log(`Version: ${VERSION}`);
  console.log(`Mode: local`);
  console.log(`Provider: ${runtime.provider.name}`);
  console.log(`Model: ${runtime.session.model}`);
  console.log(`Local URL: ${runtime.localUrl}`);
  console.log(`Health URL: ${runtime.healthUrl}`);
  console.log(`LAN URL: ${runtime.lanUrl}`);
  console.log(`API Key: ${runtime.session.key}`);
  console.log("");
  console.log("This key works until this process ends.");
  console.log("CORS is enabled for browser apps.");
  console.log("");
  printLocalShareInstructions(runtime);
  console.log("Press Ctrl+C to stop.");
}

function printShareSummary(
  runtime: RuntimeDetails,
  publicBaseUrl: string,
  relayWsUrl: string,
  verbose: boolean
) {
  console.log(`API Key: ${runtime.session.key}`);
  console.log(`For URLs and session info, run: ${buildDetailsCommand(runtime)}`);
  console.log("Keep this terminal open while the key is in use.");
  console.log("Press Ctrl+C to stop.");

  if (verbose) {
    console.log("");
    console.log("Verbose details:");
    console.log(`Version: ${VERSION}`);
    console.log(`Mode: public-share`);
    console.log(`Provider: ${runtime.provider.name}`);
    console.log(`Model: ${runtime.session.model}`);
    console.log(`Local URL: ${runtime.localUrl}`);
    console.log(`Health URL: ${runtime.healthUrl}`);
    console.log(`Public Base URL: ${publicBaseUrl}`);
    console.log(`Relay Tunnel URL: ${relayWsUrl}`);
    console.log("");
    printPublicShareInstructions(runtime, publicBaseUrl);
  }
}

function printLocalShareInstructions(runtime: RuntimeDetails) {
  console.log("Share this with someone on your same Wi-Fi / LAN:");
  console.log(`Base URL: ${runtime.lanUrl}`);
  console.log(`API Key: ${runtime.session.key}`);
}

function printPublicShareInstructions(runtime: RuntimeDetails, publicBaseUrl: string) {
  console.log("Fastest test on this same PC:");
  console.log(`Local URL: ${runtime.localUrl}`);
  console.log(`API Key: ${runtime.session.key}`);
  console.log("");
  console.log("Share this with someone else:");
  console.log(`Base URL: ${publicBaseUrl}`);
  console.log(`API Key: ${runtime.session.key}`);
  console.log("Tell them to paste the Base URL and API Key into the software they want to use.");
  console.log("Keep this terminal open while they use it.");
}

function buildDetailsCommand(runtime: RuntimeDetails): string {
  const args = [
    "share",
    "--model",
    quoteCliArg(runtime.session.model),
    "--port",
    String(runtime.session.port),
    "--details"
  ];

  if (isScriptRuntime()) {
    return ["node", "dist/index.js", ...args].join(" ");
  }

  return [quoteCliArg(basename(process.execPath)), ...args].join(" ");
}

async function listOllamaModels(provider: OllamaProvider): Promise<string[]> {
  try {
    const models = await provider.listModels();
    return models.map((entry) => entry.id);
  } catch (error) {
    handleStartupError(error);
  }
}

function validateSelectedModel(model: string, availableModels: string[]): string {
  if (availableModels.includes(model)) {
    return model;
  }

  handleStartupError(
    new HttpError(
      400,
      "model_not_found",
      `Model "${model}" was not found in Ollama. Try "ollama list" to see installed models.`
    )
  );
}

async function connectShareTunnelWithAutoRelay(
  runtime: RuntimeDetails,
  relayConfig: ReturnType<typeof getRelayRuntimeConfig>
): Promise<{
  tunnel: ShareTunnel;
  embeddedRelay?: RelayService;
}> {
  try {
    return {
      tunnel: await connectShareTunnel({
        relayWsUrl: relayConfig.relayWsUrl,
        session: runtime.session,
        provider: runtime.provider
      })
    };
  } catch (error) {
    if (!(await shouldAutoStartLocalRelay(relayConfig))) {
      throw error;
    }

    const embeddedRelay = buildRelayServer({
      requestTimeoutMs: relayConfig.requestTimeoutMs
    });

    try {
      await embeddedRelay.listen({
        host: relayConfig.host,
        port: relayConfig.port,
        tunnelPort: relayConfig.tunnelPort
      });

      return {
        embeddedRelay,
        tunnel: await connectShareTunnel({
          relayWsUrl: relayConfig.relayWsUrl,
          session: runtime.session,
          provider: runtime.provider
        })
      };
    } catch (startupError) {
      await embeddedRelay.close().catch(() => undefined);
      throw startupError;
    }
  }
}

async function shouldAutoStartLocalRelay(
  relayConfig: ReturnType<typeof getRelayRuntimeConfig>
): Promise<boolean> {
  if (!isLoopbackUrl(relayConfig.relayWsUrl) || !isLoopbackUrl(relayConfig.publicBaseUrl)) {
    return false;
  }

  try {
    const response = await fetch(relayConfig.healthUrl);
    return !response.ok;
  } catch {
    return true;
  }
}

function isLoopbackUrl(value: string): boolean {
  try {
    const { hostname } = new URL(value);
    return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
  } catch {
    return false;
  }
}

function parsePort(value: string): number {
  const parsed = Number.parseInt(value, 10);

  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error("Port must be a whole number between 1 and 65535.");
  }

  return parsed;
}

function isScriptRuntime(): boolean {
  const scriptArg = process.argv[1];
  return typeof scriptArg === "string" && /(?:^|[\\/])dist[\\/]index\.js$/i.test(scriptArg);
}

function quoteCliArg(value: string): string {
  return /\s/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

function handleStartupError(error: unknown): never {
  if (error instanceof HttpError) {
    console.error(error.message);
    process.exit(1);
  }

  if (error instanceof Error) {
    if ("code" in error && error.code === "EADDRINUSE") {
      console.error(
        "The selected port is already in use. Start osapik on another port with --port <number>."
      );
      process.exit(1);
    }

    console.error(error.message);
    process.exit(1);
  }

  console.error("Unknown startup error.");
  process.exit(1);
}

interface RuntimeDetails {
  provider: Provider;
  server: FastifyInstance;
  session: Session;
  localUrl: string;
  healthUrl: string;
  lanUrl: string;
}
