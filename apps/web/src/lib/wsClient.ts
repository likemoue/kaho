import { useEffect, useRef, useState } from "react";
import type { ClientMessage, ServerMessage } from "@kaho/shared";

interface UseRoomSocketOptions {
  wsPath: string;
  enabled: boolean;
  onOpen?: (send: (msg: ClientMessage) => void) => void;
  onMessage: (msg: ServerMessage) => void;
}

export function useRoomSocket({ wsPath, enabled, onOpen, onMessage }: UseRoomSocketOptions) {
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const onOpenRef = useRef(onOpen);
  const onMessageRef = useRef(onMessage);

  onOpenRef.current = onOpen;
  onMessageRef.current = onMessage;

  const send = (msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  };

  useEffect(() => {
    if (!enabled) return;

    let disposed = false;
    let attempt = 0;
    let reconnectTimer: number | undefined;
    let pingTimer: number | undefined;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${window.location.host}${wsPath}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        attempt = 0;
        setConnected(true);
        setReconnecting(false);
        onOpenRef.current?.((m) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
        });

        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send('{"type":"PING"}');
          }
        }, 25_000);
      };

      ws.onmessage = (evt) => {
        if (typeof evt.data !== "string") return;
        try {
          const parsed = JSON.parse(evt.data) as ServerMessage;
          onMessageRef.current(parsed);
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (pingTimer) window.clearInterval(pingTimer);
        setConnected(false);
        if (disposed) return;
        setReconnecting(true);
        const delay = Math.min(5000, 600 * 2 ** Math.min(attempt, 4));
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (pingTimer) window.clearInterval(pingTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [wsPath, enabled]);

  return { connected, reconnecting, send };
}
