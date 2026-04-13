export type RelayToHostMessage =
  | {
      type: "models.list";
      requestId: string;
    }
  | {
      type: "chat.create";
      requestId: string;
      body: unknown;
    }
  | {
      type: "chat.stream.start";
      requestId: string;
      body: unknown;
    }
  | {
      type: "session.close";
      reason: string;
    };

export type HostToRelayMessage =
  | {
      type: "session.register";
      tokenHash: string;
      model: string;
      provider: string;
      expiresAt?: number;
    }
  | {
      type: "session.registered";
      expiresAt?: number;
    }
  | {
      type: "models.result";
      requestId: string;
      body: unknown;
    }
  | {
      type: "chat.result";
      requestId: string;
      body: unknown;
    }
  | {
      type: "chat.stream.chunk";
      requestId: string;
      body: unknown;
    }
  | {
      type: "chat.stream.end";
      requestId: string;
    }
  | {
      type: "session.error";
      requestId?: string;
      statusCode: number;
      code: string;
      message: string;
    }
  | {
      type: "session.close";
      reason: string;
    };

export function encodeTunnelMessage(message: RelayToHostMessage | HostToRelayMessage): string {
  return JSON.stringify(message);
}

export function decodeRelayToHostMessage(raw: string): RelayToHostMessage {
  return JSON.parse(raw) as RelayToHostMessage;
}

export function decodeHostToRelayMessage(raw: string): HostToRelayMessage {
  return JSON.parse(raw) as HostToRelayMessage;
}
