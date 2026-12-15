export type RoomClientType = "tv" | "remote";

export interface ServerWsMessage<T = unknown> {
  type: string;
  payload: T;
}

export interface RoomSocketOptions {
  clientType: RoomClientType;
  onMessage: (message: ServerWsMessage) => void;
  onStatusChange?: (connected: boolean) => void;
}

export function buildRoomWsUrl(clientType: RoomClientType): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws/room?client=${encodeURIComponent(clientType)}`;
}

export class RoomSocketClient {
  private readonly clientType: RoomClientType;
  private readonly onMessage: (message: ServerWsMessage) => void;
  private readonly onStatusChange?: (connected: boolean) => void;

  private ws: WebSocket | null = null;
  private closedByUser = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;

  constructor(options: RoomSocketOptions) {
    this.clientType = options.clientType;
    this.onMessage = options.onMessage;
    this.onStatusChange = options.onStatusChange;
  }

  connect(): void {
    this.closedByUser = false;
    this.clearTimers();

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const url = buildRoomWsUrl(this.clientType);
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectAttempts = 0;
      this.onStatusChange?.(true);
      this.startPing();
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      try {
        const parsed = JSON.parse(String(event.data)) as ServerWsMessage;
        if (parsed && typeof parsed.type === "string") {
          this.onMessage(parsed);
        }
      } catch {
        // Ignore malformed frames
      }
    };

    socket.onerror = () => {
      // onclose handles reconnect
    };

    socket.onclose = () => {
      if (this.ws === socket) {
        this.ws = null;
      }
      this.stopPing();
      this.onStatusChange?.(false);
      if (!this.closedByUser) {
        this.scheduleReconnect();
      }
    };
  }

  send(type: string, payload: Record<string, unknown> = {}): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify({ type, payload }));
    return true;
  }

  close(): void {
    this.closedByUser = true;
    this.clearTimers();
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.close();
    }
    this.onStatusChange?.(false);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      this.send("ping", {});
    }, 25000);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) {
      return;
    }
    const baseDelay = Math.min(10000, 500 * Math.pow(2, this.reconnectAttempts));
    const jitter = Math.floor(Math.random() * 250);
    this.reconnectAttempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser) {
        this.connect();
      }
    }, baseDelay + jitter);
  }

  private clearTimers(): void {
    this.stopPing();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
