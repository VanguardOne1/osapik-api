export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ProviderModel {
  id: string;
}

export interface ProviderChatRequest {
  model: string;
  messages: ChatMessage[];
  stream: boolean;
}

export interface ProviderUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface ProviderChatResponse {
  model: string;
  message: ChatMessage;
  finishReason: string;
  createdAt: number;
  usage?: ProviderUsage;
}

export interface ProviderChatChunk {
  model: string;
  content: string;
  done: boolean;
  createdAt: number;
  finishReason?: string;
  usage?: ProviderUsage;
}

export interface Provider {
  readonly name: string;
  listModels(): Promise<ProviderModel[]>;
  chat(request: ProviderChatRequest): Promise<ProviderChatResponse>;
  chatStream(request: ProviderChatRequest): Promise<ReadableStream<ProviderChatChunk>>;
}

export interface OpenAIChatCompletionRequest {
  model?: string;
  stream?: boolean;
  messages: Array<{
    role: ChatRole;
    content: string | null | Array<{ type: string; text?: string }>;
  }>;
}
