// The few pieces of Node that the headless scripts use, declared here because the project has no Node type package.
declare module 'node:http' {
  export interface Server {
    listen(port: number, host: string, done: () => void): this;
    address(): { port: number } | string | null;
    close(done?: () => void): this;
    closeAllConnections(): void;
    on(event: string, listener: (...args: never[]) => void): this;
    off(event: string, listener: (...args: never[]) => void): this;
  }
  export function createServer(): Server;
}
