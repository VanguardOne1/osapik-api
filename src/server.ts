import Fastify from "fastify";
import cors from "@fastify/cors";
import type { Session } from "./session.js";
import { isAuthorized } from "./session.js";
import type { Provider } from "./types.js";
import { HttpError } from "./errors.js";
import { createErrorBody, createGateway } from "./gateway.js";

export function buildServer(session: Session, provider: Provider) {
  const app = Fastify();
  const gateway = createGateway(session, provider);

  void app.register(cors, {
    origin: "*",
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Authorization", "Content-Type"]
  });

  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/v1/")) {
      return;
    }

    if (request.method === "OPTIONS") {
      return;
    }

    const authorized = isAuthorized(request.headers.authorization, session);

    if (!authorized) {
      return reply
        .status(401)
        .send(createErrorBody("invalid_api_key", "Invalid or missing API key. Use Authorization: Bearer <key>."));
    }
  });

  app.get("/health", async () => gateway.getHealth());

  app.get("/v1/models", async () => gateway.getModels());

  app.post("/v1/chat/completions", async (request, reply) => {
    if (isStreamRequest(request.body)) {
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive"
      });

      try {
        for await (const payload of gateway.streamChatCompletion(request.body)) {
          reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
      } catch (error) {
        const reason = error instanceof Error ? error : new Error("Unknown streaming error.");
        reply.raw.destroy(reason);
        return reply;
      }

      reply.raw.write("data: [DONE]\n\n");
      reply.raw.end();
      return reply;
    }

    return gateway.createChatCompletion(request.body);
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      reply.status(error.statusCode).send(createErrorBody(error.code, error.message));
      return;
    }

    const message = error instanceof Error ? error.message : "Unknown server error.";
    reply.status(500).send(createErrorBody("internal_server_error", message));
  });

  return app;
}

function isStreamRequest(body: unknown): boolean {
  return typeof body === "object" && body !== null && "stream" in body && body.stream === true;
}
