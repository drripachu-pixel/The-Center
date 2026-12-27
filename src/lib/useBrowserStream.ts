import { direct, linuxHost } from './browsing';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BrowserInputAction,
  BrowserSlotState,
  BrowserWsClientEvent,
  BrowserWsServerEvent,
} from '../shared/types';

type FrameListener = (blob: Blob | null) => void;

export interface BrowserStreamState {
  connected: boolean;
  states: Record<string, BrowserSlotState>;
  subscribe: (accountId: string, mode: 'thumb' | 'full') => void;
  unsubscribe: (accountId: string) => void;
  sendInput: (accountId: string, action: BrowserInputAction) => void;
  upsertState: (state: BrowserSlotState) => void;
  clearFrame: (accountId: string) => void;
  addFrameListener: (accountId: string, listener: FrameListener) => () => void;
  getLatestFrameBlob: (accountId: string) => Blob | null;
}

const textDecoder = new TextDecoder();

export function useBrowserStream(onError?: (msg: string) => void): BrowserStreamState {
  const [connected, setConnected] = useState(false);
  const [states, setStates] = useState<Record<string, BrowserSlotState>>({});

  const socketRef = useRef<WebSocket | null>(null);
  const subsRef = useRef<Map<string, 'thumb' | 'full'>>(new Map());
  const frameBlobsRef = useRef<Map<string, Blob>>(new Map());
  const frameListenersRef = useRef<Map<string, Set<FrameListener>>>(new Map());
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const notifyFrameListeners = useCallback((accountId: string, blob: Blob | null) => {
    const set = frameListenersRef.current.get(accountId);
    if (!set) return;
    for (const cb of set) {
      cb(blob);
    }
  }, []);

  const setBinaryFrame = useCallback(
    (accountId: string, jpegBytes: Uint8Array<ArrayBuffer>) => {
      const blob = new Blob([jpegBytes], { type: 'image/jpeg' });
      frameBlobsRef.current.set(accountId, blob);
      notifyFrameListeners(accountId, blob);
    },
    [notifyFrameListeners]
  );

  const sendRaw = useCallback((event: BrowserWsClientEvent) => {
    const ws = socketRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  }, []);

  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(linuxHost ? `wss://${linuxHost}/ws/browser` : `${protocol}//${window.location.host}/ws/browser`);
      ws.binaryType = 'arraybuffer';
      socketRef.current = ws;

      ws.onopen = () => {
        if (closed) return;
        setConnected(true);
        for (const [accountId, mode] of subsRef.current.entries()) {
          ws.send(
            JSON.stringify({ type: 'subscribe', accountId, mode } satisfies BrowserWsClientEvent)
          );
        }
      };

      ws.onmessage = (evt) => {
        if (evt.data instanceof ArrayBuffer) {
          const buf = new Uint8Array(evt.data);
          if (buf.length < 3) return;
          const idLen = buf[0] ?? 0;
          if (idLen <= 0 || 1 + idLen >= buf.length) return;
          const accountId = textDecoder.decode(buf.subarray(1, 1 + idLen));
          const jpeg = buf.slice(1 + idLen);
          setBinaryFrame(accountId, jpeg);
          return;
        }
        try {
          const msg = JSON.parse(String(evt.data)) as BrowserWsServerEvent;
          if (msg.type === 'browser:states') {
            setStates((prev) => {
              const next = { ...prev };
              for (const s of msg.payload) next[s.accountId] = s;
              return next;
            });
          } else if (msg.type === 'browser:state') {
            if (msg.payload.status==='stopped' || msg.payload.status==='starting') {
              frameBlobsRef.current.delete(msg.payload.accountId);
              notifyFrameListeners(msg.payload.accountId,null);
            }
            setStates((prev) => ({ ...prev, [msg.payload.accountId]: msg.payload }));
          } else if (msg.type === 'browser:error' && msg.error) {
            onErrorRef.current?.(msg.error);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (closed) return;
        frameBlobsRef.current.clear();
        setConnected(false);
        reconnectTimer = window.setTimeout(connect, 1500);
      };
    };

    if (!direct) connect();

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      socketRef.current?.close();
      socketRef.current = null;
      frameBlobsRef.current.clear();
    };
  }, [setBinaryFrame,notifyFrameListeners]);

  const subscribe = useCallback(
    (accountId: string, mode: 'thumb' | 'full') => {
      if (subsRef.current.get(accountId) === mode) return;
      subsRef.current.set(accountId, mode);
      sendRaw({ type: 'subscribe', accountId, mode });
    },
    [sendRaw]
  );

  const unsubscribe = useCallback(
    (accountId: string) => {
      if (!subsRef.current.has(accountId)) return;
      subsRef.current.delete(accountId);
      sendRaw({ type: 'unsubscribe', accountId });
    },
    [sendRaw]
  );

  const sendInput = useCallback(
    (accountId: string, action: BrowserInputAction) => {
      sendRaw({ type: 'input', accountId, action });
    },
    [sendRaw]
  );

  const upsertState = useCallback((state: BrowserSlotState) => {
    setStates((prev) => ({ ...prev, [state.accountId]: state }));
  }, []);

  const clearFrame = useCallback(
    (accountId: string) => {
      frameBlobsRef.current.delete(accountId);
      notifyFrameListeners(accountId, null);
    },
    [notifyFrameListeners]
  );

  const addFrameListener = useCallback((accountId: string, listener: FrameListener) => {
    let set = frameListenersRef.current.get(accountId);
    if (!set) {
      set = new Set();
      frameListenersRef.current.set(accountId, set);
    }
    set.add(listener);
    const current = frameBlobsRef.current.get(accountId) ?? null;
    if (current) listener(current);
    return () => {
      const target = frameListenersRef.current.get(accountId);
      if (!target) return;
      target.delete(listener);
      if (target.size === 0) {
        frameListenersRef.current.delete(accountId);
      }
    };
  }, []);

  const getLatestFrameBlob = useCallback(
    (accountId: string) => frameBlobsRef.current.get(accountId) ?? null,
    []
  );

  return {
    connected,
    states,
    subscribe,
    unsubscribe,
    sendInput,
    upsertState,
    clearFrame,
    addFrameListener,
    getLatestFrameBlob,
  };
}
