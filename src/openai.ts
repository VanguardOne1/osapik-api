import type { ChatMessage, ProviderChatChunk, ProviderChatResponse } from "./types.js";

export interface OpenAIModel {
  id: string;
  object: "model";
  created: number;
  owned_by: string;
}

export interface OpenAIMessage {
  role: ChatMessage["role"];
  content: string;
}

export function createModelResponse(model: string, createdAt: number) {
  const item: OpenAIModel = {
    id: model,
    object: "model",
    created: toUnixSeconds(createdAt),
    owned_by: "osapik"
  };

  return {
    object: "list" as const,
    data: [item]
  };
}

export function createChatCompletionId(): string {
  return `chatcmpl_${Math.random().toString(36).slice(2, 12)}`;
}

export function toChatCompletionResponse(response: ProviderChatResponse, id: string) {
  return {
    id,
    object: "chat.completion" as const,
    created: toUnixSeconds(response.createdAt),
    model: response.model,
    choices: [
      {
        index: 0,
        message: {
          role: response.message.role,
          content: response.message.content
        },
        finish_reason: response.finishReason
      }
    ],
    usage: response.usage
      ? {
          prompt_tokens: response.usage.promptTokens ?? 0,
          completion_tokens: response.usage.completionTokens ?? 0,
          total_tokens:
            response.usage.totalTokens ??
            (response.usage.promptTokens ?? 0) + (response.usage.completionTokens ?? 0)
        }
      : undefined
  };
}

export function toChatCompletionChunk(
  chunk: ProviderChatChunk,
  id: string,
  includeRole: boolean
) {
  return {
    id,
    object: "chat.completion.chunk" as const,
    created: toUnixSeconds(chunk.createdAt),
    model: chunk.model,
    choices: [
      {
        index: 0,
        delta: {
          ...(includeRole ? { role: "assistant" as const } : {}),
          ...(chunk.content ? { content: chunk.content } : {})
        },
        finish_reason: chunk.done ? chunk.finishReason ?? "stop" : null
      }
    ]
  };
}

export function normalizeMessageContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    const textParts = content
      .map((part) => {
        if (
          typeof part === "object" &&
          part !== null &&
          "type" in part &&
          part.type === "text" &&
          "text" in part &&
          typeof part.text === "string"
        ) {
          return part.text;
        }

        return "";
      })
      .filter(Boolean);

    return textParts.join("");
  }

  return "";
}

function toUnixSeconds(value: number): number {
  return Math.floor(value / 1000);
}
