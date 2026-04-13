import { z } from "zod";
import { HttpError } from "./errors.js";
import {
  createChatCompletionId,
  createModelResponse,
  normalizeMessageContent,
  toChatCompletionChunk,
  toChatCompletionResponse
} from "./openai.js";
import type { Session } from "./session.js";
import type { ChatMessage, OpenAIChatCompletionRequest, Provider } from "./types.js";

export const chatRequestSchema = z.object({
  model: z.string().optional(),
  stream: z.boolean().optional().default(false),
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.union([
          z.string(),
          z.null(),
          z.array(
            z.object({
              type: z.string(),
              text: z.string().optional()
            })
          )
        ])
      })
    )
    .min(1)
});

export function createGateway(session: Session, provider: Provider) {
  return {
    getHealth() {
      return {
        ok: true,
        provider: session.provider,
        model: session.model,
        auth: "bearer",
        version: "v2",
        ...(session.expiresAt !== undefined ? { expiresAt: session.expiresAt } : {})
      };
    },
    getModels() {
      return createModelResponse(session.model, session.createdAt);
    },
    async createChatCompletion(body: unknown) {
      const request = parseChatRequest(session, body);
      const completion = await provider.chat(request);
      return toChatCompletionResponse(completion, createChatCompletionId());
    },
    async *streamChatCompletion(body: unknown) {
      const request = parseChatRequest(session, body, true);
      const completionId = createChatCompletionId();
      const stream = await provider.chatStream(request);
      let includeRole = true;

      for await (const chunk of streamAsAsyncIterable(stream)) {
        yield toChatCompletionChunk(chunk, completionId, includeRole);
        includeRole = false;
      }
    }
  };
}

export function createErrorBody(code: string, message: string) {
  return {
    error: {
      code,
      message,
      type: code
    }
  };
}

function parseChatRequest(
  session: Session,
  body: unknown,
  forceStream = false
) {
  const parsed = chatRequestSchema.safeParse(body satisfies OpenAIChatCompletionRequest | unknown);

  if (!parsed.success) {
    throw new HttpError(
      400,
      "invalid_request_error",
      `Invalid chat completion payload. ${parsed.error.issues
        .map((issue) => issue.message)
        .join(" ")}`
    );
  }

  const model = parsed.data.model ?? session.model;
  if (model !== session.model) {
    throw new HttpError(
      400,
      "model_locked",
      `This osapik session is locked to model "${session.model}".`
    );
  }

  const messages = parsed.data.messages.map<ChatMessage>((message) => ({
    role: message.role,
    content: normalizeMessageContent(message.content)
  }));

  return {
    model,
    messages,
    stream: forceStream || parsed.data.stream
  };
}

async function* streamAsAsyncIterable<T>(stream: ReadableStream<T>): AsyncIterable<T> {
  const reader = stream.getReader();

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}
