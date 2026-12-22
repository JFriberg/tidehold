// Types of relay.mjs, for the TypeScript that uses it (vite.config.ts and scripts/nettest.ts).
import type { Server } from 'node:http';

/** The protocol version a client has to name when it joins. */
export const PROTOCOL: number;

export interface RelayOptions {
  /** Path the relay answers at. Default '/relay'. */
  path?: string;
  /** Milliseconds between turns. Default 100. */
  tickMs?: number;
  /** Players in one room. Default 10. */
  maxPlayers?: number;
  /** Rooms at one time. Default 32. */
  maxRooms?: number;
  /** How long an empty room is kept, in milliseconds. Default 120000. */
  emptyGraceMs?: number;
  /** How long a connection may wait before it joins, in milliseconds. Default 10000. */
  joinTimeoutMs?: number;
  /** Size of a room's turn log beyond which it takes no new players. Default 16 MiB. */
  maxLogBytes?: number;
  /** Largest message taken from a client, in bytes. */
  maxPayload?: number;
  /** Characters a second one connection may send once its allowance is used up. Default 131072. */
  bytesPerSec?: number;
  /** Characters one connection may send at once. Default 1 MiB. */
  byteBurst?: number;
  /** Milliseconds between keepalive pings; 0 turns them off. */
  pingMs?: number;
  /** Where the relay's own log lines go. Default: nowhere. */
  log?: (line: string) => void;
}

export interface Relay {
  /** Stop all timers, close every connection and stop listening for upgrades. */
  close(): void;
  /** The rooms that exist, by name. */
  rooms: Map<string, unknown>;
}

/** Attach a relay to an HTTP server. Upgrade requests for other paths are left alone. */
export function attachRelay(httpServer: Server, opts?: RelayOptions): Relay;
