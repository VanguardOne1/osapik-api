import WebSocket from "ws";
import { createGateway } from "../gateway.js";
import { HttpError } from "../errors.js";
import type { Session } from "../session.js";
import { hashApiKey } from "../session.js";
import type { Provider } from "../types.js";
import {
  decodeRelayToHostMessage,
  encodeTunnelMessage,
  type HostToRelayMessage,
  type RelayToHostMessage
} from "./protocol.js";

export interface ShareTunnelOptions {
  relayWsUrl: string;
  session: Session;
  provider: Provider;
  connectionTimeoutMs?: number;
}

export interface ShareTunnel {
  close(reason?: string): Promise<void>;
}

export async function connectShareTunnel(options: ShareTunnelOptions): Promise<ShareTunnel> {
  const gateway = createGateway(options.session, options.provider);
  const timeoutMs = options.connectionTimeoutMs ?? 10_000;

  const socket = await openSocket(options.relayWsUrl, timeoutMs);

  await registerSession(socket, options.session, options.provider.name, timeoutMs);

  socket.on("message", (data) => {
    const raw = typeof data === "string" ? data : data.toString("utf8");
    const message = decodeRelayToHostMessage(raw);
    void handleMessage(socket, message, gateway);
  });

  socket.on("error", (error) => {
    console.error("Relay tunnel error:", error.message);
  });

  return {
    async close(reason = "host_stopped") {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(
          encodeTunnelMessage({
            type: "session.close",
            reason
          } satisfies HostToRelayMessage)
        );
      }

      await new Promise<void>((resolve) => {
        socket.once("close", () => resolve());
        socket.close();
      });
    }
  };
}

async function handleMessage(
  socket: WebSocket,
  message: RelayToHostMessage,
  gateway: ReturnType<typeof createGateway>
) {
  switch (message.type) {
    case "models.list": {
      socket.send(
        encodeTunnelMessage({
          type: "models.result",
          requestId: message.requestId,
          body: gateway.getModels()
        } satisfies HostToRelayMessage)
      );
      return;
    }
    case "chat.create": {
      try {
        const body = await gateway.createChatCompletion(message.body);
        socket.send(
          encodeTunnelMessage({
            type: "chat.result",
            requestId: message.requestId,
            body
          } satisfies HostToRelayMessage)
        );
      } catch (error) {
        socket.send(encodeTunnelMessage(toSessionError(error, message.requestId)));
      }
      return;
    }
    case "chat.stream.start": {
      try {
        for await (const chunk of gateway.streamChatCompletion(message.body)) {
          socket.send(
            encodeTunnelMessage({
              type: "chat.stream.chunk",
              requestId: message.requestId,
              body: chunk
            } satisfies HostToRelayMessage)
          );
        }

        socket.send(
          encodeTunnelMessage({
            type: "chat.stream.end",
            requestId: message.requestId
          } satisfies HostToRelayMessage)
        );
      } catch (error) {
        socket.send(encodeTunnelMessage(toSessionError(error, message.requestId)));
      }
      return;
    }
    case "session.close": {
      socket.close();
      return;
    }
  }
}

async function openSocket(url: string, timeoutMs: number): Promise<WebSocket> {
  const socket = new WebSocket(url);

  return await new Promise<WebSocket>((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.terminate();
      reject(
        new HttpError(
          502,
          "relay_unreachable",
          "Unable to reach the osapik relay before the connection timeout."
        )
      );
    }, timeoutMs);

    socket.once("open", () => {
      clearTimeout(timeout);
      resolve(socket);
    });

    socket.once("error", (error) => {
      clearTimeout(timeout);
      reject(
        new HttpError(
          502,
          "relay_unreachable",
          `Unable to connect to the osapik relay. ${error.message}`
        )
      );
    });
  });
}

async function registerSession(
  socket: WebSocket,
  session: Session,
  provider: string,
  timeoutMs: number
) {
  socket.send(
    encodeTunnelMessage({
      type: "session.register",
      tokenHash: hashApiKey(session.key),
      model: session.model,
      provider,
      ...(session.expiresAt !== undefined ? { expiresAt: session.expiresAt } : {})
    } satisfies HostToRelayMessage)
  );

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(
        new HttpError(
          502,
          "relay_registration_timeout",
          "The osapik relay did not acknowledge the share session in time."
        )
      );
    }, timeoutMs);

    const onMessage = (data: WebSocket.RawData) => {
      const raw = typeof data === "string" ? data : data.toString("utf8");
      const message = JSON.parse(raw) as HostToRelayMessage;

      if (message.type === "session.registered") {
        clearTimeout(timeout);
        socket.off("message", onMessage);
        resolve();
      }

      if (message.type === "session.error" && !message.requestId) {
        clearTimeout(timeout);
        socket.off("message", onMessage);
        reject(new HttpError(message.statusCode, message.code, message.message));
      }
    };

    socket.on("message", onMessage);
  });
}

function toSessionError(error: unknown, requestId?: string): HostToRelayMessage {
  if (error instanceof HttpError) {
    return {
      type: "session.error",
      statusCode: error.statusCode,
      code: error.code,
      message: error.message,
      ...(requestId ? { requestId } : {})
    };
  }

  if (error instanceof Error) {
    return {
      type: "session.error",
      statusCode: 500,
      code: "internal_server_error",
      message: error.message,
      ...(requestId ? { requestId } : {})
    };
  }

  return {
    type: "session.error",
    statusCode: 500,
    code: "internal_server_error",
    message: "Unknown tunnel error.",
    ...(requestId ? { requestId } : {})
  };
}
