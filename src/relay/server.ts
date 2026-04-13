import Fastify from "fastify";
import type { AddressInfo } from "node:net";
import type { FastifyReply } from "fastify";
import WebSocket, { WebSocketServer } from "ws";
import { randomUUID } from "node:crypto";
import { HttpError } from "../errors.js";
import { createErrorBody } from "../gateway.js";
import { hashApiKey } from "../session.js";
import {
  decodeHostToRelayMessage,
  encodeTunnelMessage,
  type HostToRelayMessage,
  type RelayToHostMessage
} from "../share/protocol.js";
import { RelaySessionRegistry, type RelaySessionRecord } from "./session-registry.js";

interface JsonPendingRequest {
  kind: "json";
  resolve: (value: { statusCode: number; body: unknown }) => void;
  reject: (error: unknown) => void;
  timeout: NodeJS.Timeout;
}

interface StreamPendingRequest {
  kind: "stream";
  reply: FastifyReply;
  timeout: NodeJS.Timeout;
}

type PendingRequest = JsonPendingRequest | StreamPendingRequest;

export interface RelayListenOptions {
  host?: string;
  port?: number;
  tunnelPort?: number;
}

export interface RelayServerOptions {
  requestTimeoutMs?: number;
}

export interface RelayService {
  listen(options?: RelayListenOptions): Promise<void>;
  close(): Promise<void>;
  getHttpAddress(): AddressInfo;
  getTunnelAddress(): AddressInfo;
}

export function buildRelayServer(options: RelayServerOptions = {}): RelayService {
  const app = Fastify();
  const sessions = new RelaySessionRegistry();
  const requestTimeoutMs = options.requestTimeoutMs ?? 120_000;
  const pendingRequests = new Map<string, PendingRequest>();
  const tokenBySocket = new WeakMap<WebSocket, string>();
  let tunnelServer: WebSocketServer | undefined;

  app.get("/health", async () => ({
    ok: true,
    service: "osapik-relay",
    version: "v2"
  }));

  app.get("/v1/models", async (request, reply) => {
    try {
      const session = resolveSession(request.headers.authorization, sessions);
      const result = await sendJsonRequest(session, pendingRequests, requestTimeoutMs, {
        type: "models.list",
        requestId: randomUUID()
      });

      reply.status(result.statusCode).send(result.body);
    } catch (error) {
      sendRelayError(reply, error);
    }
  });

  app.post("/v1/chat/completions", async (request, reply) => {
    const body = request.body as { stream?: boolean } | undefined;

    try {
      const session = resolveSession(request.headers.authorization, sessions);

      if (body?.stream === true) {
        const requestId = randomUUID();
        const timeout = setTimeout(() => {
          const pending = pendingRequests.get(requestId);
          if (pending?.kind === "stream") {
            pending.reply.raw.write(
              `data: ${JSON.stringify(createErrorBody("gateway_timeout", "The host did not respond in time."))}\n\n`
            );
            pending.reply.raw.end();
            pendingRequests.delete(requestId);
          }
        }, requestTimeoutMs);

        pendingRequests.set(requestId, {
          kind: "stream",
          reply,
          timeout
        });

        reply.raw.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive"
        });

        session.socket.send(
          encodeTunnelMessage({
            type: "chat.stream.start",
            requestId,
            body: request.body
          })
        );

        return reply;
      }

      const result = await sendJsonRequest(session, pendingRequests, requestTimeoutMs, {
        type: "chat.create",
        requestId: randomUUID(),
        body: request.body
      });

      reply.status(result.statusCode).send(result.body);
    } catch (error) {
      sendRelayError(reply, error);
    }
  });

  const onConnection = (socket: WebSocket) => {
    socket.on("message", (raw: WebSocket.RawData) => {
      const message = decodeHostToRelayMessage(raw.toString());
      void handleTunnelMessage(
        message,
        socket,
        sessions,
        pendingRequests,
        tokenBySocket,
        requestTimeoutMs
      );
    });

    socket.on("close", () => {
      const tokenHash = tokenBySocket.get(socket);
      if (!tokenHash) {
        return;
      }

      sessions.revoke(tokenHash);
    });
  };

  return {
    async listen(listenOptions = {}) {
      const host = listenOptions.host ?? "127.0.0.1";
      const port = listenOptions.port ?? 8787;
      const tunnelPort = listenOptions.tunnelPort ?? port + 1;

      await app.listen({
        host,
        port
      });

      tunnelServer = new WebSocketServer({
        host,
        port: tunnelPort
      });
      tunnelServer.on("connection", onConnection);
      await new Promise<void>((resolve) => {
        tunnelServer!.once("listening", () => resolve());
      });
    },
    async close() {
      await app.close();

      if (tunnelServer) {
        await new Promise<void>((resolve) => {
          tunnelServer!.close(() => resolve());
        });
        tunnelServer = undefined;
      }
    },
    getHttpAddress() {
      return app.server.address() as AddressInfo;
    },
    getTunnelAddress() {
      if (!tunnelServer) {
        throw new Error("Tunnel server is not listening.");
      }

      return tunnelServer.address() as AddressInfo;
    }
  };
}

async function handleTunnelMessage(
  message: HostToRelayMessage,
  socket: WebSocket,
  sessions: RelaySessionRegistry,
  pendingRequests: Map<string, PendingRequest>,
  tokenBySocket: WeakMap<WebSocket, string>,
  requestTimeoutMs: number
) {
  switch (message.type) {
    case "session.register": {
      sessions.register({
        tokenHash: message.tokenHash,
        model: message.model,
        provider: message.provider,
        socket,
        revoked: false,
        ...(message.expiresAt !== undefined ? { expiresAt: message.expiresAt } : {})
      });
      tokenBySocket.set(socket, message.tokenHash);
      socket.send(
        encodeTunnelMessage({
          type: "session.registered",
          ...(message.expiresAt !== undefined ? { expiresAt: message.expiresAt } : {})
        })
      );
      return;
    }
    case "models.result": {
      const pending = pendingRequests.get(message.requestId);
      if (pending?.kind === "json") {
        clearTimeout(pending.timeout);
        pendingRequests.delete(message.requestId);
        pending.resolve({
          statusCode: 200,
          body: message.body
        });
      }
      return;
    }
    case "chat.result": {
      const pending = pendingRequests.get(message.requestId);
      if (pending?.kind === "json") {
        clearTimeout(pending.timeout);
        pendingRequests.delete(message.requestId);
        pending.resolve({
          statusCode: 200,
          body: message.body
        });
      }
      return;
    }
    case "chat.stream.chunk": {
      const pending = pendingRequests.get(message.requestId);
      if (pending?.kind === "stream") {
        clearTimeout(pending.timeout);
        pending.timeout = setTimeout(() => {
          const active = pendingRequests.get(message.requestId);
          if (active?.kind === "stream") {
            active.reply.raw.write(
              `data: ${JSON.stringify(createErrorBody("gateway_timeout", "The host stopped streaming in time."))}\n\n`
            );
            active.reply.raw.end();
            pendingRequests.delete(message.requestId);
          }
        }, requestTimeoutMs);
        pending.reply.raw.write(`data: ${JSON.stringify(message.body)}\n\n`);
      }
      return;
    }
    case "chat.stream.end": {
      const pending = pendingRequests.get(message.requestId);
      if (pending?.kind === "stream") {
        clearTimeout(pending.timeout);
        pending.reply.raw.write("data: [DONE]\n\n");
        pending.reply.raw.end();
        pendingRequests.delete(message.requestId);
      }
      return;
    }
    case "session.error": {
      if (message.requestId) {
        const pending = pendingRequests.get(message.requestId);
        if (pending?.kind === "json") {
          clearTimeout(pending.timeout);
          pendingRequests.delete(message.requestId);
          pending.reject(new HttpError(message.statusCode, message.code, message.message));
          return;
        }

        if (pending?.kind === "stream") {
          clearTimeout(pending.timeout);
          pending.reply.raw.write(`data: ${JSON.stringify(createErrorBody(message.code, message.message))}\n\n`);
          pending.reply.raw.end();
          pendingRequests.delete(message.requestId);
          return;
        }
      }

      socket.close();
      return;
    }
    case "session.close": {
      const tokenHash = tokenBySocket.get(socket);
      if (tokenHash) {
        sessions.revoke(tokenHash);
      }
      socket.close();
      return;
    }
    case "session.registered": {
      return;
    }
  }
}

function resolveSession(
  authorization: string | undefined,
  sessions: RelaySessionRegistry
): RelaySessionRecord {
  const apiKey = parseBearerToken(authorization);
  if (!apiKey) {
    throw new HttpError(
      401,
      "invalid_api_key",
      "Invalid or missing API key. Use Authorization: Bearer <key>."
    );
  }

  const session = sessions.get(hashApiKey(apiKey));
  if (!session || session.revoked) {
    throw new HttpError(401, "invalid_api_key", "Invalid or revoked API key.");
  }

  if (session.expiresAt !== undefined && Date.now() >= session.expiresAt) {
    sessions.remove(session.tokenHash);
    throw new HttpError(410, "session_expired", "This osapik share session has expired.");
  }

  return session;
}

function parseBearerToken(authorization: string | undefined): string | undefined {
  if (!authorization) {
    return undefined;
  }

  const [scheme, token] = authorization.split(" ");
  if (scheme !== "Bearer" || !token) {
    return undefined;
  }

  return token;
}

async function sendJsonRequest(
  session: RelaySessionRecord,
  pendingRequests: Map<string, PendingRequest>,
  requestTimeoutMs: number,
  message: Extract<RelayToHostMessage, { type: "models.list" | "chat.create" }>
) {
  return await new Promise<{ statusCode: number; body: unknown }>((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingRequests.delete(message.requestId);
      reject(new HttpError(504, "gateway_timeout", "The host did not respond in time."));
    }, requestTimeoutMs);

    pendingRequests.set(message.requestId, {
      kind: "json",
      resolve,
      reject,
      timeout
    });

    session.socket.send(encodeTunnelMessage(message));
  });
}

function sendRelayError(reply: FastifyReply, error: unknown) {
  if (error instanceof HttpError) {
    reply.status(error.statusCode).send(createErrorBody(error.code, error.message));
    return;
  }

  if (error instanceof Error) {
    reply.status(500).send(createErrorBody("internal_server_error", error.message));
    return;
  }

  reply.status(500).send(createErrorBody("internal_server_error", "Unknown relay error."));
}
