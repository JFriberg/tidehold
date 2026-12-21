import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5183, strictPort: true, host: 'localhost' },
  preview: { port: 5183, strictPort: true, host: 'localhost' },
  // three.js and the Rapier physics engine (with its WebAssembly inlined) ship as one file of about 5 MB.
  build: { target: 'es2022', chunkSizeWarningLimit: 6000 },
});
