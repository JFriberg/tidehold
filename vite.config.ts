import type { Server } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
// The relay that lets several players share a hold. Plain JavaScript on Node's own modules: see server/relay.mjs.
import { attachRelay } from './server/relay.mjs';

/**
 * Playing together needs a relay, and the relay is part of the same server that serves the game:
 * `npm run dev` and `npm run host` both answer WebSocket connections at /relay. Nothing else to start.
 */
function relay(): Plugin {
  const attach = (http: unknown): void => {
    if (!http) return;
    const live = attachRelay(http as Server, { log: (line: string) => console.log(line) });
    // The dev server makes itself anew when its settings change: the old relay goes with the old server.
    (http as Server).on('close', () => live.close());
  };
  return {
    name: 'tidehold-relay',
    configureServer(server) {
      attach(server.httpServer);
    },
    configurePreviewServer(server) {
      attach(server.httpServer);
    },
  };
}

export default defineConfig({
  // Every address in the built page is relative to the page itself, so one build runs at the root of a site and in
  // any folder of one (https://example.org/tidehold/). The relay is asked for the same way: see relayAddress().
  base: './',
  plugins: [relay()],
  server: { port: 5183, strictPort: true, host: 'localhost' },
  preview: { port: 5183, strictPort: true, host: 'localhost' },
  // three.js and the Rapier physics engine (with its WebAssembly inlined) ship as one file of about 5 MB.
  build: { target: 'es2022', chunkSizeWarningLimit: 6000 },
});
