import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ClientToServerMessage,
  DivePayload,
  PlayerProfile,
  PvPRoomSnapshot,
  PvPTurnResolution,
  ServerToClientMessage,
  ShotPayload,
} from '../../shared/multiplayer';

const TOKEN_STORAGE_KEY = 'penalti_arena_ws_token_v1';

function getOrCreateToken(): string {
  try {
    const existing = window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (existing) return existing;
    const next =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `p_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(TOKEN_STORAGE_KEY, next);
    return next;
  } catch {
    return `p_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export interface MultiplayerState {
  connected: boolean;
  connecting: boolean;
  slot: 0 | 1 | null;
  room: PvPRoomSnapshot | null;
  error: string | null;
  lastResolution: PvPTurnResolution | null;
}

export function useMultiplayer(onTurnResolved: (resolution: PvPTurnResolution, snapshot: PvPRoomSnapshot) => void) {
  const wsRef = useRef<WebSocket | null>(null);
  const tokenRef = useRef<string>('');
  const pendingSendRef = useRef<ClientToServerMessage[]>([]);
  const pingRef = useRef<number | null>(null);
  const resolvedCbRef = useRef(onTurnResolved);
  const lastRoomCodeRef = useRef<string | null>(null);

  const [state, setState] = useState<MultiplayerState>({
    connected: false,
    connecting: false,
    slot: null,
    room: null,
    error: null,
    lastResolution: null,
  });

  useEffect(() => {
    resolvedCbRef.current = onTurnResolved;
  }, [onTurnResolved]);

  useEffect(() => {
    tokenRef.current = getOrCreateToken();
  }, []);

  const clearPing = () => {
    if (pingRef.current !== null) {
      window.clearInterval(pingRef.current);
      pingRef.current = null;
    }
  };

  const ensureSocket = useCallback((): WebSocket => {
    const current = wsRef.current;
    if (current && (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING)) {
      return current;
    }

    setState((prev) => ({ ...prev, connecting: true, error: null }));

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      setState((prev) => ({ ...prev, connected: true, connecting: false, error: null }));
      const queue = pendingSendRef.current.splice(0);
      for (const msg of queue) {
        ws.send(JSON.stringify(msg));
      }
      clearPing();
      pingRef.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 20_000);
    };

    ws.onmessage = (event) => {
      let msg: ServerToClientMessage;
      try {
        msg = JSON.parse(event.data as string) as ServerToClientMessage;
      } catch {
        return;
      }

      if (msg.type === 'pong') return;

      if (msg.type === 'room:error') {
        setState((prev) => ({ ...prev, error: msg.message }));
        return;
      }

      if (msg.type === 'room:joined') {
        tokenRef.current = msg.sessionToken;
        lastRoomCodeRef.current = msg.snapshot.code;
        setState((prev) => ({
          ...prev,
          slot: msg.slot,
          room: msg.snapshot,
          error: null,
        }));
        return;
      }

      if (msg.type === 'room:state') {
        setState((prev) => ({
          ...prev,
          room: msg.snapshot,
        }));
        return;
      }

      if (msg.type === 'turn:resolved') {
        setState((prev) => ({
          ...prev,
          room: msg.snapshot,
          lastResolution: msg.resolution,
        }));
        resolvedCbRef.current(msg.resolution, msg.snapshot);
      }
    };

    ws.onclose = () => {
      clearPing();
      wsRef.current = null;
      setState((prev) => ({ ...prev, connected: false, connecting: false }));
    };

    ws.onerror = () => {
      setState((prev) => ({
        ...prev,
        connecting: false,
        error: 'Server bilan aloqa uzildi. Qayta urinib ko‘ring.',
      }));
    };

    return ws;
  }, []);

  const sendMessage = useCallback(
    (msg: ClientToServerMessage) => {
      const ws = ensureSocket();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
      } else {
        pendingSendRef.current.push(msg);
      }
    },
    [ensureSocket]
  );

  const createRoom = useCallback(
    (profile: PlayerProfile) => {
      if (!tokenRef.current) tokenRef.current = getOrCreateToken();
      sendMessage({ type: 'room:create', profile, sessionToken: tokenRef.current });
    },
    [sendMessage]
  );

  const joinRoom = useCallback(
    (code: string, profile: PlayerProfile) => {
      if (!tokenRef.current) tokenRef.current = getOrCreateToken();
      sendMessage({
        type: 'room:join',
        code: code.trim().toUpperCase(),
        profile,
        sessionToken: tokenRef.current,
      });
    },
    [sendMessage]
  );

  const updateProfile = useCallback(
    (profile: PlayerProfile) => {
      sendMessage({ type: 'room:update_profile', profile });
    },
    [sendMessage]
  );

  const startOnlineMatch = useCallback(() => {
    sendMessage({ type: 'room:start' });
  }, [sendMessage]);

  const submitShot = useCallback(
    (shot: ShotPayload) => {
      sendMessage({ type: 'turn:submit_shot', shot });
    },
    [sendMessage]
  );

  const submitDive = useCallback(
    (dive: DivePayload) => {
      sendMessage({ type: 'turn:submit_dive', dive });
    },
    [sendMessage]
  );

  const requestRematch = useCallback(() => {
    sendMessage({ type: 'match:rematch' });
  }, [sendMessage]);

  const leaveRoom = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:leave' }));
    }
    lastRoomCodeRef.current = null;
    setState((prev) => ({
      ...prev,
      slot: null,
      room: null,
      error: null,
      lastResolution: null,
    }));
  }, []);

  const clearError = useCallback(() => {
    setState((prev) => ({ ...prev, error: null }));
  }, []);

  useEffect(() => {
    return () => {
      clearPing();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, []);

  return {
    ...state,
    createRoom,
    joinRoom,
    updateProfile,
    startOnlineMatch,
    submitShot,
    submitDive,
    requestRematch,
    leaveRoom,
    clearError,
  };
}
