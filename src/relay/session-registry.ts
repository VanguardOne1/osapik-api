import type WebSocket from "ws";

export interface RelaySessionRecord {
  tokenHash: string;
  model: string;
  provider: string;
  expiresAt?: number;
  socket: WebSocket;
  revoked: boolean;
}

export class RelaySessionRegistry {
  private readonly sessions = new Map<string, RelaySessionRecord>();

  register(record: RelaySessionRecord) {
    this.sessions.set(record.tokenHash, record);
  }

  get(tokenHash: string): RelaySessionRecord | undefined {
    return this.sessions.get(tokenHash);
  }

  revoke(tokenHash: string) {
    const session = this.sessions.get(tokenHash);
    if (session) {
      session.revoked = true;
      this.sessions.set(tokenHash, session);
    }
  }

  remove(tokenHash: string) {
    this.sessions.delete(tokenHash);
  }
}
