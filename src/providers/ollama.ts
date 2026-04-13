import type {
  Provider,
  ProviderChatChunk,
  ProviderChatRequest,
  ProviderChatResponse,
  ProviderModel,
  ProviderUsage
} from "../types.js";
import { HttpError } from "../errors.js";

interface FetchLike {
  (input: string | URL | Request, init?: RequestInit): Promise<Response>;
}

interface OllamaListModelsResponse {
  models?: Array<{
    name?: string;
  }>;
}

interface OllamaChatMessage {
  role?: string;
  content?: string;
}

interface OllamaChatResponse {
  model?: string;
  created_at?: string;
  message?: OllamaChatMessage;
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

export interface OllamaProviderOptions {
  baseUrl?: string;
  fetchImpl?: FetchLike;
  healthcheckTimeoutMs?: number;
  chatTimeoutMs?: number;
  keepAlive?: string;
  warmupTimeoutMs?: number;
}

export class OllamaProvider implements Provider {
  readonly name = "ollama";
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly healthcheckTimeoutMs: number;
  private readonly chatTimeoutMs: number;
  private readonly keepAlive: string;
  private readonly warmupTimeoutMs: number;

  constructor(options: OllamaProviderOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl ?? process.env.OLLAMA_HOST);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.healthcheckTimeoutMs = options.healthcheckTimeoutMs ?? 10_000;
    this.chatTimeoutMs = options.chatTimeoutMs ?? getChatTimeoutFromEnv();
    this.keepAlive = options.keepAlive ?? getKeepAliveFromEnv();
    this.warmupTimeoutMs = options.warmupTimeoutMs ?? getWarmupTimeoutFromEnv();
  }

  async listModels(): Promise<ProviderModel[]> {
    const response = await this.fetchJson<OllamaListModelsResponse>("/api/tags", {
      method: "GET"
    }, this.healthcheckTimeoutMs);

    const models = response.models ?? [];
    return models
      .map((model) => model.name)
      .filter((name): name is string => typeof name === "string" && name.length > 0)
      .map((id) => ({ id }));
  }

  async chat(request: ProviderChatRequest): Promise<ProviderChatResponse> {
    const response = await this.fetchJson<OllamaChatResponse>("/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        stream: false,
        keep_alive: this.keepAlive
      })
    }, this.chatTimeoutMs);

    const createdAt = response.created_at ? Date.parse(response.created_at) : Date.now();
    const promptTokens = response.prompt_eval_count;
    const completionTokens = response.eval_count;

    return {
      model: response.model ?? request.model,
      createdAt: Number.isNaN(createdAt) ? Date.now() : createdAt,
      finishReason: response.done_reason ?? "stop",
      message: {
        role: "assistant",
        content: response.message?.content ?? ""
      },
      ...withOptionalUsage(buildUsage(promptTokens, completionTokens))
    };
  }

  async warmModel(model: string): Promise<void> {
    await this.fetchJson("/api/generate", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model,
        prompt: "",
        stream: false,
        keep_alive: this.keepAlive
      })
    }, this.warmupTimeoutMs);
  }

  async chatStream(request: ProviderChatRequest): Promise<ReadableStream<ProviderChatChunk>> {
    const response = await this.fetchImpl(new URL("/api/chat", this.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        stream: true,
        keep_alive: this.keepAlive
      }),
      signal: AbortSignal.timeout(this.chatTimeoutMs)
    }).catch((error: unknown) => {
      throw asConnectionError(error);
    });

    if (!response.ok) {
      throw await toHttpError(response);
    }

    if (!response.body) {
      throw new HttpError(502, "bad_gateway", "Ollama returned an empty streaming response.");
    }

    const decoder = new TextDecoder();

    return new ReadableStream<ProviderChatChunk>({
      start(controller) {
        const reader = response.body!.getReader();
        let buffer = "";

        const pump = async () => {
          while (true) {
            const { done, value } = await reader.read();

            if (done) {
              flushBuffer(buffer, controller, request.model);
              controller.close();
              return;
            }

            buffer += decoder.decode(value, { stream: true });
            const parts = buffer.split(/\r?\n/);
            buffer = parts.pop() ?? "";

            for (const line of parts) {
              const chunk = parseChunk(line, request.model);
              if (chunk) {
                controller.enqueue(chunk);
              }
            }
          }
        };

        void pump().catch((error) => controller.error(error));
      }
    });
  }

  private async fetchJson<T>(
    pathname: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<T> {
    const response = await this.fetchImpl(new URL(pathname, this.baseUrl), {
      ...init,
      signal: AbortSignal.timeout(timeoutMs)
    }).catch((error: unknown) => {
      throw asConnectionError(error);
    });

    if (!response.ok) {
      throw await toHttpError(response);
    }

    return (await response.json()) as T;
  }
}

function buildUsage(
  promptTokens: number | undefined,
  completionTokens: number | undefined
): ProviderUsage | undefined {
  if (promptTokens === undefined && completionTokens === undefined) {
    return undefined;
  }

  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    totalTokens: (promptTokens ?? 0) + (completionTokens ?? 0)
  };
}

function normalizeBaseUrl(baseUrl: string | undefined): string {
  if (!baseUrl || baseUrl.length === 0) {
    return "http://127.0.0.1:11434";
  }

  if (baseUrl.startsWith("http://") || baseUrl.startsWith("https://")) {
    return baseUrl;
  }

  return `http://${baseUrl}`;
}

function parseChunk(line: string, model: string): ProviderChatChunk | undefined {
  if (!line.trim()) {
    return undefined;
  }

  const parsed = JSON.parse(line) as OllamaChatResponse;
  const createdAt = parsed.created_at ? Date.parse(parsed.created_at) : Date.now();

  return {
    model: parsed.model ?? model,
    content: parsed.message?.content ?? "",
    done: parsed.done ?? false,
    createdAt: Number.isNaN(createdAt) ? Date.now() : createdAt,
    ...(parsed.done_reason ? { finishReason: parsed.done_reason } : {}),
    ...withOptionalUsage(buildUsage(parsed.prompt_eval_count, parsed.eval_count))
  };
}

function flushBuffer(
  buffer: string,
  controller: ReadableStreamDefaultController<ProviderChatChunk>,
  model: string
) {
  const chunk = parseChunk(buffer, model);
  if (chunk) {
    controller.enqueue(chunk);
  }
}

function asConnectionError(error: unknown): HttpError {
  const message = error instanceof Error ? error.message : "unknown error";

  if (isAbortLikeError(error)) {
    return new HttpError(
      504,
      "ollama_timeout",
      `Ollama did not respond before the request timeout. The model may be slow on this machine. ${message}`
    );
  }

  return new HttpError(
    502,
    "ollama_unreachable",
    `Unable to reach Ollama at the configured host. ${message}`
  );
}

async function toHttpError(response: Response): Promise<HttpError> {
  const bodyText = await response.text();
  const message = bodyText || response.statusText || "Unexpected Ollama error.";

  return new HttpError(response.status, "ollama_error", message);
}

function withOptionalUsage(usage: ProviderUsage | undefined) {
  return usage ? { usage } : {};
}

function isAbortLikeError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

function getChatTimeoutFromEnv(): number {
  const raw = process.env.OLLAMA_CHAT_TIMEOUT_MS;
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;

  if (Number.isInteger(parsed) && parsed > 0) {
    return parsed;
  }

  return 120_000;
}

function getKeepAliveFromEnv(): string {
  const raw = process.env.OSAPIK_OLLAMA_KEEP_ALIVE?.trim();

  if (raw && raw.length > 0) {
    return raw;
  }

  return "30m";
}

function getWarmupTimeoutFromEnv(): number {
  const raw = process.env.OSAPIK_OLLAMA_WARMUP_TIMEOUT_MS;
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;

  if (Number.isInteger(parsed) && parsed > 0) {
    return parsed;
  }

  return 60_000;
}
