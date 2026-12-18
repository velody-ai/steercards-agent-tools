// Subset of the Node ws client used by Live Link.
declare module 'ws' {
  import { EventEmitter } from 'node:events';
  export default class WebSocket extends EventEmitter {
    constructor(url: URL, options: {
      headers: Record<string, string>;
      handshakeTimeout: number;
      closeTimeout: number;
      maxPayload: number;
      perMessageDeflate: boolean;
    });
    static readonly OPEN: number;
    readonly isPaused: boolean;
    readonly readyState: number;
    send(data: string, callback?: (error?: Error) => void): void;
    close(code?: number): void;
    terminate(): void;
    pause(): void;
    resume(): void;
  }
}
