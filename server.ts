import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  clamp,
  resolvePenaltyOutcome,
  sanitizeProfile,
  type ClientToServerMessage,
  type DivePayload,
  type PlayerProfile,
  type PvPKickHistoryItem,
  type PvPPlayerState,
  type PvPRoomPhase,
  type PvPRoomSnapshot,
  type PvPTurnResolution,
  type ServerToClientMessage,
  type ShotPayload,
} from './shared/multiplayer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_ROUNDS = 5;
const TURN_TIMEOUT_MS = 18_000;
const ANIMATION_HOLD_MS = 2_450;
const ROOM_TTL_MS = 45 * 60 * 1000;

interface ServerPlayer {
  slot: 0 | 1;
  sessionToken: string;
  ws: WebSocket | null;
  profile: PlayerProfile;
  goals: number;
  points: number;
  saves: number;
  cornerGoals: number;
  kicks: PvPPlayerState['kicks'];
  readyForRematch: boolean;
}

interface Room {
  code: string;
  phase: PvPRoomPhase;
  players: [ServerPlayer | null, ServerPlayer | null];
  round: number;
  isSuddenDeath: boolean;
  firstKickerSlot: 0 | 1;
  strikerSlot: 0 | 1;
  keeperSlot: 0 | 1;
  turnId: number;
  pendingShot: ShotPayload | null;
  pendingDive: DivePayload | null;
  turnDeadlineMs: number | null;
  turnTimer: NodeJS.Timeout | null;
  advanceTimer: NodeJS.Timeout | null;
  winnerSlot: 0 | 1 | null;
  lastResolution: PvPTurnResolution | null;
  history: PvPKickHistoryItem[];
  updatedAt: number;
}

interface ClientSession {
  ws: WebSocket;
  roomCode: string | null;
  slot: 0 | 1 | null;
  sessionToken: string | null;
}

const rooms = new Map<string, Room>();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function makeSnapshot(room: Room): PvPRoomSnapshot {
  const serializePlayer = (p: ServerPlayer | null): PvPPlayerState | null => {
    if (!p) return null;
    return {
      slot: p.slot,
      profile: p.profile,
      goals: p.goals,
      points: p.points,
      saves: p.saves,
      cornerGoals: p.cornerGoals,
      kicks: [...p.kicks],
      connected: Boolean(p.ws && p.ws.readyState === WebSocket.OPEN),
      readyForRematch: p.readyForRematch,
    };
  };

  return {
    code: room.code,
    phase: room.phase,
    players: [serializePlayer(room.players[0]), serializePlayer(room.players[1])],
    maxRounds: MAX_ROUNDS,
    round: room.round,
    isSuddenDeath: room.isSuddenDeath,
    strikerSlot: room.strikerSlot,
    keeperSlot: room.keeperSlot,
    shotLocked: room.pendingShot !== null,
    diveLocked: room.pendingDive !== null,
    turnDeadlineMs: room.turnDeadlineMs,
    winnerSlot: room.winnerSlot,
    lastResolution: room.lastResolution,
    history: [...room.history],
  };
}

function send(ws: WebSocket | null, payload: ServerToClientMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore closed socket errors
  }
}

function broadcast(room: Room, payload: ServerToClientMessage): void {
  room.updatedAt = Date.now();
  send(room.players[0]?.ws ?? null, payload);
  send(room.players[1]?.ws ?? null, payload);
}

function clearRoomTimers(room: Room): void {
  if (room.turnTimer) {
    clearTimeout(room.turnTimer);
    room.turnTimer = null;
  }
  if (room.advanceTimer) {
    clearTimeout(room.advanceTimer);
    room.advanceTimer = null;
  }
}

function beginTurn(room: Room): void {
  clearRoomTimers(room);
  room.phase = 'turn_input';
  room.pendingShot = null;
  room.pendingDive = null;
  room.turnDeadlineMs = Date.now() + TURN_TIMEOUT_MS;
  room.turnId += 1;

  room.turnTimer = setTimeout(() => {
    if (room.phase !== 'turn_input') return;
    if (!room.pendingShot) {
      const autoX = (Math.random() < 0.5 ? -1 : 1) * (0.42 + Math.random() * 0.42);
      const autoY = 0.24 + Math.random() * 0.52;
      room.pendingShot = {
        targetX: autoX,
        targetY: autoY,
        curve: 0,
        power: 0.72,
        speedKmh: 102,
      };
    }
    if (!room.pendingDive) {
      room.pendingDive = { x: 0, y: 0.45 };
    }
    resolveCurrentTurn(room);
  }, TURN_TIMEOUT_MS);

  broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
}

function resetScoresForMatch(room: Room, firstKicker: 0 | 1): void {
  clearRoomTimers(room);
  room.round = 1;
  room.isSuddenDeath = false;
  room.firstKickerSlot = firstKicker;
  room.strikerSlot = firstKicker;
  room.keeperSlot = firstKicker === 0 ? 1 : 0;
  room.winnerSlot = null;
  room.lastResolution = null;
  room.history = [];
  for (const p of room.players) {
    if (p) {
      p.goals = 0;
      p.points = 0;
      p.saves = 0;
      p.cornerGoals = 0;
      p.kicks = [];
      p.readyForRematch = false;
    }
  }
}

function shouldFinishEarly(room: Room): boolean {
  const p0 = room.players[0];
  const p1 = room.players[1];
  if (!p0 || !p1) return false;
  const left0 = MAX_ROUNDS - p0.kicks.length;
  const left1 = MAX_ROUNDS - p1.kicks.length;
  if (p0.goals > p1.goals + left1) return true;
  if (p1.goals > p0.goals + left0) return true;
  return false;
}

function advanceAfterAnimation(room: Room): void {
  const p0 = room.players[0];
  const p1 = room.players[1];
  if (!p0 || !p1) return;

  const bothEqualKicks = p0.kicks.length === p1.kicks.length;

  // Check if current pair of kicks completed
  if (bothEqualKicks) {
    if (!room.isSuddenDeath) {
      if (p0.kicks.length >= MAX_ROUNDS) {
        if (p0.goals !== p1.goals) {
          room.phase = 'finished';
          room.winnerSlot = p0.goals > p1.goals ? 0 : 1;
          room.turnDeadlineMs = null;
          broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
          return;
        }
        room.isSuddenDeath = true;
      } else if (shouldFinishEarly(room)) {
        room.phase = 'finished';
        room.winnerSlot = p0.goals > p1.goals ? 0 : 1;
        room.turnDeadlineMs = null;
        broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
        return;
      }
    } else if (p0.goals !== p1.goals) {
      room.phase = 'finished';
      room.winnerSlot = p0.goals > p1.goals ? 0 : 1;
      room.turnDeadlineMs = null;
      broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
      return;
    }

    room.round += 1;
    // Start next round with first kicker
    room.strikerSlot = room.firstKickerSlot;
    room.keeperSlot = room.firstKickerSlot === 0 ? 1 : 0;
  } else {
    // Check early decision even mid-round (e.g. if impossible to catch up)
    if (!room.isSuddenDeath && shouldFinishEarly(room)) {
      room.phase = 'finished';
      room.winnerSlot = p0.goals > p1.goals ? 0 : 1;
      room.turnDeadlineMs = null;
      broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
      return;
    }
    // Swap striker and keeper for second half of round
    const nextStriker: 0 | 1 = room.keeperSlot;
    const nextKeeper: 0 | 1 = room.strikerSlot;
    room.strikerSlot = nextStriker;
    room.keeperSlot = nextKeeper;
  }

  beginTurn(room);
}

function resolveCurrentTurn(room: Room): void {
  if (!room.pendingShot || !room.pendingDive) return;
  if (room.phase !== 'turn_input') return;

  clearRoomTimers(room);
  room.phase = 'turn_animating';
  room.turnDeadlineMs = null;

  const shot = room.pendingShot;
  const dive = room.pendingDive;
  const result = resolvePenaltyOutcome(shot, dive);

  const striker = room.players[room.strikerSlot];
  const keeper = room.players[room.keeperSlot];

  if (striker) {
    striker.kicks.push(result.outcome);
    if (result.outcome === 'goal' || result.outcome === 'corner_goal') {
      striker.goals += 1;
      striker.points += result.points;
      if (result.outcome === 'corner_goal') {
        striker.cornerGoals += 1;
      }
    }
  }
  if (keeper && result.outcome === 'saved') {
    keeper.saves += 1;
    keeper.points += result.points;
  }

  const resolution: PvPTurnResolution = {
    turnId: room.turnId,
    round: room.round,
    isSuddenDeath: room.isSuddenDeath,
    strikerSlot: room.strikerSlot,
    keeperSlot: room.keeperSlot,
    shot,
    dive,
    outcome: result.outcome,
    pointsAwarded: result.points,
    commentary: result.commentary,
    postHit: result.postHit,
  };

  room.lastResolution = resolution;
  room.history.push({
    turnIndex: room.turnId,
    round: room.round,
    strikerSlot: room.strikerSlot,
    keeperSlot: room.keeperSlot,
    outcome: result.outcome,
    points: result.points,
    speedKmh: shot.speedKmh,
  });

  broadcast(room, {
    type: 'turn:resolved',
    resolution,
    snapshot: makeSnapshot(room),
  });

  room.advanceTimer = setTimeout(() => {
    advanceAfterAnimation(room);
  }, ANIMATION_HOLD_MS);
}

function detachSessionFromRoom(session: ClientSession): void {
  if (!session.roomCode || session.slot === null) return;
  const room = rooms.get(session.roomCode);
  if (room) {
    const player = room.players[session.slot];
    if (player && player.ws === session.ws) {
      player.ws = null;
      broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
    }
  }
  session.roomCode = null;
  session.slot = null;
}

function handleMessage(session: ClientSession, raw: string): void {
  let msg: ClientToServerMessage;
  try {
    msg = JSON.parse(raw) as ClientToServerMessage;
  } catch {
    return;
  }

  if (msg.type === 'ping') {
    send(session.ws, { type: 'pong' });
    return;
  }

  if (msg.type === 'room:create') {
    detachSessionFromRoom(session);
    const code = generateRoomCode();
    const token = msg.sessionToken?.trim() || crypto.randomUUID();
    const profile = sanitizeProfile(msg.profile, '1-O‘YINCHI');
    const host: ServerPlayer = {
      slot: 0,
      sessionToken: token,
      ws: session.ws,
      profile,
      goals: 0,
      points: 0,
      saves: 0,
      cornerGoals: 0,
      kicks: [],
      readyForRematch: false,
    };
    const room: Room = {
      code,
      phase: 'waiting',
      players: [host, null],
      round: 1,
      isSuddenDeath: false,
      firstKickerSlot: 0,
      strikerSlot: 0,
      keeperSlot: 1,
      turnId: 0,
      pendingShot: null,
      pendingDive: null,
      turnDeadlineMs: null,
      turnTimer: null,
      advanceTimer: null,
      winnerSlot: null,
      lastResolution: null,
      history: [],
      updatedAt: Date.now(),
    };
    rooms.set(code, room);
    session.roomCode = code;
    session.slot = 0;
    session.sessionToken = token;

    send(session.ws, {
      type: 'room:joined',
      slot: 0,
      sessionToken: token,
      snapshot: makeSnapshot(room),
    });
    return;
  }

  if (msg.type === 'room:join') {
    const code = String(msg.code || '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) {
      send(session.ws, { type: 'room:error', message: 'Bunday xona topilmadi. Kodni tekshiring.' });
      return;
    }

    const token = msg.sessionToken?.trim() || crypto.randomUUID();
    const profile = sanitizeProfile(msg.profile, '2-O‘YINCHI');

    // Reconnect existing player by sessionToken
    for (const slot of [0, 1] as const) {
      const existing = room.players[slot];
      if (existing && existing.sessionToken === token) {
        detachSessionFromRoom(session);
        existing.ws = session.ws;
        if (room.phase === 'waiting') {
          existing.profile = profile;
        }
        session.roomCode = code;
        session.slot = slot;
        session.sessionToken = token;
        send(session.ws, {
          type: 'room:joined',
          slot,
          sessionToken: token,
          snapshot: makeSnapshot(room),
        });
        broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
        return;
      }
    }

    // Join as new player 2 (or take empty slot)
    const openSlot: 0 | 1 | null = room.players[0] === null ? 0 : room.players[1] === null ? 1 : null;
    if (openSlot === null) {
      send(session.ws, { type: 'room:error', message: 'Bu xona allaqachon to‘lgan (2/2).' });
      return;
    }

    detachSessionFromRoom(session);
    const guest: ServerPlayer = {
      slot: openSlot,
      sessionToken: token,
      ws: session.ws,
      profile,
      goals: 0,
      points: 0,
      saves: 0,
      cornerGoals: 0,
      kicks: [],
      readyForRematch: false,
    };
    room.players[openSlot] = guest;
    session.roomCode = code;
    session.slot = openSlot;
    session.sessionToken = token;

    send(session.ws, {
      type: 'room:joined',
      slot: openSlot,
      sessionToken: token,
      snapshot: makeSnapshot(room),
    });
    broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
    return;
  }

  if (msg.type === 'room:leave') {
    detachSessionFromRoom(session);
    return;
  }

  if (!session.roomCode || session.slot === null) return;
  const room = rooms.get(session.roomCode);
  if (!room) return;
  const me = room.players[session.slot];
  if (!me) return;

  if (msg.type === 'room:update_profile') {
    if (room.phase !== 'waiting' && room.phase !== 'finished') return;
    me.profile = sanitizeProfile(msg.profile, me.profile.name);
    broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
    return;
  }

  if (msg.type === 'room:start') {
    if (session.slot !== 0) return;
    if (!room.players[0] || !room.players[1]) {
      send(session.ws, { type: 'room:error', message: 'Ikkinchi o‘yinchi qo‘shilishini kuting.' });
      return;
    }
    if (room.phase !== 'waiting') return;
    resetScoresForMatch(room, 0);
    beginTurn(room);
    return;
  }

  if (msg.type === 'turn:submit_shot') {
    if (room.phase !== 'turn_input') return;
    if (session.slot !== room.strikerSlot) return;
    if (room.pendingShot) return;

    const rawShot = msg.shot;
    const style = rawShot.style === 'stutter' || rawShot.style === 'panenka' ? rawShot.style : 'normal';
    const power = clamp(Number(rawShot.power) || 0.75, 0.45, 1.0);
    const curve = clamp(Number(rawShot.curve) || 0, -0.82, 0.82);
    room.pendingShot = {
      targetX: style === 'panenka' ? clamp(Number(rawShot.targetX) || 0, -0.22, 0.22) : clamp(Number(rawShot.targetX) || 0, -1.25, 1.25),
      targetY: style === 'panenka' ? clamp(Number(rawShot.targetY) || 0.64, 0.52, 0.8) : clamp(Number(rawShot.targetY) || 0.5, 0.05, 1.22),
      curve: style === 'panenka' ? 0 : curve,
      power: style === 'panenka' ? 0.48 : power,
      speedKmh:
        style === 'panenka'
          ? Math.round(50 + power * 18)
          : Math.round(74 + power * (style === 'stutter' ? 44 : 52) + Math.abs(curve) * 6),
      style,
    };

    if (room.pendingDive) {
      resolveCurrentTurn(room);
    } else {
      broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
    }
    return;
  }

  if (msg.type === 'turn:submit_dive') {
    if (room.phase !== 'turn_input') return;
    if (session.slot !== room.keeperSlot) return;
    if (room.pendingDive) return;

    room.pendingDive = {
      x: clamp(Number(msg.dive.x) || 0, -0.92, 0.92),
      y: clamp(Number(msg.dive.y) || 0.45, 0.14, 0.88),
    };

    if (room.pendingShot) {
      resolveCurrentTurn(room);
    } else {
      broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
    }
    return;
  }

  if (msg.type === 'match:rematch') {
    if (room.phase !== 'finished') return;
    me.readyForRematch = true;
    const p0 = room.players[0];
    const p1 = room.players[1];
    if (p0?.readyForRematch && p1?.readyForRematch) {
      const nextFirst: 0 | 1 = room.firstKickerSlot === 0 ? 1 : 0;
      resetScoresForMatch(room, nextFirst);
      beginTurn(room);
    } else {
      broadcast(room, { type: 'room:state', snapshot: makeSnapshot(room) });
    }
  }
}

// Cleanup stale rooms periodically
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    const anyConnected =
      (room.players[0]?.ws?.readyState === WebSocket.OPEN) ||
      (room.players[1]?.ws?.readyState === WebSocket.OPEN);
    if (!anyConnected && now - room.updatedAt > ROOM_TTL_MS) {
      clearRoomTimers(room);
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000).unref();

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const code = String(req.params.code || '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ ok: false, message: 'Xona topilmadi' });
      return;
    }
    res.json({
      ok: true,
      code: room.code,
      phase: room.phase,
      hostName: room.players[0]?.profile.name ?? null,
      playerCount: (room.players[0] ? 1 : 0) + (room.players[1] ? 1 : 0),
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const session: ClientSession = {
      ws,
      roomCode: null,
      slot: null,
      sessionToken: null,
    };

    ws.on('message', (data) => {
      handleMessage(session, data.toString());
    });

    ws.on('close', () => {
      detachSessionFromRoom(session);
    });

    ws.on('error', () => {
      detachSessionFromRoom(session);
    });
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Penalti Arena server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
