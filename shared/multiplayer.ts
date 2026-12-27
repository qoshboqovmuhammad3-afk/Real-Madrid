export interface KitColorOption {
  id: string;
  label: string;
  primary: string;
  secondary: string;
  shorts: string;
  accent: string;
  text: string;
}

export const KIT_COLORS: KitColorOption[] = [
  {
    id: 'emerald',
    label: 'Yashil',
    primary: '#059669',
    secondary: '#047857',
    shorts: '#0f172a',
    accent: '#a7f3d0',
    text: '#ffffff',
  },
  {
    id: 'blue',
    label: 'Ko‘k',
    primary: '#2563eb',
    secondary: '#1d4ed8',
    shorts: '#0f172a',
    accent: '#bfdbfe',
    text: '#ffffff',
  },
  {
    id: 'crimson',
    label: 'Qizil',
    primary: '#dc2626',
    secondary: '#b91c1c',
    shorts: '#f8fafc',
    accent: '#fecaca',
    text: '#ffffff',
  },
  {
    id: 'amber',
    label: 'Oltin',
    primary: '#f59e0b',
    secondary: '#d97706',
    shorts: '#111827',
    accent: '#fef3c7',
    text: '#0f172a',
  },
  {
    id: 'white',
    label: 'Oq',
    primary: '#f8fafc',
    secondary: '#e2e8f0',
    shorts: '#1e293b',
    accent: '#38bdf8',
    text: '#0f172a',
  },
  {
    id: 'violet',
    label: 'Binafsha',
    primary: '#7c3aed',
    secondary: '#6d28d9',
    shorts: '#0f172a',
    accent: '#ddd6fe',
    text: '#ffffff',
  },
];

export function getKitColor(id: string | undefined): KitColorOption {
  return KIT_COLORS.find((k) => k.id === id) ?? KIT_COLORS[0];
}

export interface PlayerProfile {
  name: string;
  number: number;
  kitId: string;
}

export type PvPKickResult = 'goal' | 'corner_goal' | 'saved' | 'post' | 'miss';

export type KickStyle = 'normal' | 'stutter' | 'panenka';

export interface ShotPayload {
  targetX: number; // -1.25 .. 1.25
  targetY: number; // 0.05 .. 1.22
  curve: number;   // -0.85 .. 0.85
  power: number;   // 0.45 .. 1.0
  speedKmh: number;
  style?: KickStyle;
}

export interface DivePayload {
  x: number; // -0.92 .. 0.92
  y: number; // 0.14 .. 0.85
}

export interface PvPKickHistoryItem {
  turnIndex: number;
  round: number;
  strikerSlot: 0 | 1;
  keeperSlot: 0 | 1;
  outcome: PvPKickResult;
  points: number;
  speedKmh: number;
}

export interface PvPPlayerState {
  slot: 0 | 1;
  profile: PlayerProfile;
  goals: number;
  points: number;
  saves: number;
  cornerGoals: number;
  kicks: PvPKickResult[];
  connected: boolean;
  readyForRematch: boolean;
}

export type PvPRoomPhase = 'waiting' | 'turn_input' | 'turn_animating' | 'finished';

export type PostHitType = 'in_left' | 'in_right' | 'in_bar' | 'out_left' | 'out_right' | 'out_bar';

export interface PvPTurnResolution {
  turnId: number;
  round: number;
  isSuddenDeath: boolean;
  strikerSlot: 0 | 1;
  keeperSlot: 0 | 1;
  shot: ShotPayload;
  dive: DivePayload;
  outcome: PvPKickResult;
  pointsAwarded: number;
  commentary: string;
  postHit?: PostHitType | null;
}

export interface PvPRoomSnapshot {
  code: string;
  phase: PvPRoomPhase;
  players: [PvPPlayerState | null, PvPPlayerState | null];
  maxRounds: number;
  round: number;
  isSuddenDeath: boolean;
  strikerSlot: 0 | 1;
  keeperSlot: 0 | 1;
  shotLocked: boolean;
  diveLocked: boolean;
  turnDeadlineMs: number | null;
  winnerSlot: 0 | 1 | null;
  lastResolution: PvPTurnResolution | null;
  history: PvPKickHistoryItem[];
}

export type ClientToServerMessage =
  | { type: 'room:create'; profile: PlayerProfile; sessionToken: string }
  | { type: 'room:join'; code: string; profile: PlayerProfile; sessionToken: string }
  | { type: 'room:update_profile'; profile: PlayerProfile }
  | { type: 'room:start' }
  | { type: 'turn:submit_shot'; shot: ShotPayload }
  | { type: 'turn:submit_dive'; dive: DivePayload }
  | { type: 'match:rematch' }
  | { type: 'room:leave' }
  | { type: 'ping' };

export type ServerToClientMessage =
  | { type: 'room:joined'; slot: 0 | 1; sessionToken: string; snapshot: PvPRoomSnapshot }
  | { type: 'room:state'; snapshot: PvPRoomSnapshot }
  | { type: 'turn:resolved'; resolution: PvPTurnResolution; snapshot: PvPRoomSnapshot }
  | { type: 'room:error'; message: string }
  | { type: 'pong' };

export function sanitizeProfile(raw: Partial<PlayerProfile> | undefined, fallbackName = 'O‘YINCHI'): PlayerProfile {
  const cleaned = String(raw?.name ?? '')
    .replace(/[^\p{L}\p{N}\s'‘’-]/gu, '')
    .trim()
    .slice(0, 14)
    .toUpperCase();
  const numRaw = Number(raw?.number);
  const number = Number.isFinite(numRaw) ? Math.min(99, Math.max(1, Math.round(numRaw))) : 10;
  const kitId = KIT_COLORS.some((k) => k.id === raw?.kitId) ? String(raw?.kitId) : 'emerald';
  return {
    name: cleaned || fallbackName,
    number,
    kitId,
  };
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function isTopCorner(nx: number, ny: number): 'left' | 'right' | null {
  if (ny >= 0.65 && ny <= 0.99) {
    if (nx <= -0.66 && nx >= -0.995) return 'left';
    if (nx >= 0.66 && nx <= 0.995) return 'right';
  }
  return null;
}

/**
 * Physically classifies whether a ball grazes the inner face (deflects IN for a goal)
 * or the outer/front face (ricochets OUT) of a goalpost or crossbar.
 */
export function classifyGoalPostHit(
  tx: number,
  ty: number,
  curve = 0
): PostHitType | null {
  const hitLeftPost = Math.abs(tx + 1) < 0.072 && ty <= 1.06;
  const hitRightPost = Math.abs(tx - 1) < 0.072 && ty <= 1.06;
  const hitCrossbar = Math.abs(ty - 1) < 0.08 && Math.abs(tx) <= 1.055;

  if (hitCrossbar) {
    // Underside of crossbar (ty closer to inside of goal) slams downward past goal line!
    const underOffset = 1 - ty;
    return underOffset >= -0.008 ? 'in_bar' : 'out_bar';
  }
  if (hitLeftPost) {
    // Inside edge of left post or inward right-curling spin glances into the net
    const inwardOffset = tx + 1 + curve * 0.025;
    return inwardOffset >= -0.006 ? 'in_left' : 'out_left';
  }
  if (hitRightPost) {
    // Inside edge of right post or inward left-curling spin glances into the net
    const inwardOffset = 1 - tx - curve * 0.025;
    return inwardOffset >= -0.006 ? 'in_right' : 'out_right';
  }
  return null;
}

export function resolvePenaltyOutcome(
  shot: ShotPayload,
  dive: DivePayload
): { outcome: PvPKickResult; points: number; commentary: string; postHit: PostHitType | null } {
  const tx = shot.targetX;
  const ty = shot.targetY;
  const style: KickStyle = shot.style === 'panenka' || shot.style === 'stutter' ? shot.style : 'normal';
  const postHit = classifyGoalPostHit(tx, ty, shot.curve);
  const outWide = !postHit && (Math.abs(tx) > 1.045 || ty > 1.055);

  if (postHit && postHit.startsWith('out_')) {
    return {
      outcome: 'post',
      points: 0,
      commentary:
        postHit === 'out_bar'
          ? 'To‘sin! To‘p tepa temirga tegib maydonga qaytdi.'
          : 'Ustun! To‘p tashqi tomonga tegib chiqib ketdi.',
      postHit,
    };
  }

  if (outWide) {
    return {
      outcome: 'miss',
      points: 0,
      commentary: 'Noaniq zarba — to‘p darvozadan chetlab ketdi.',
      postHit: null,
    };
  }

  // Keeper reach envelope — strict low vs high separation + fair counter-play for Panenka & Stutter feints
  const corner = isTopCorner(tx, ty);
  const powerBonus = shot.power > 0.86 ? 0.04 : 0;
  const isSideDive = Math.abs(dive.x) > 0.25;

  if (style === 'panenka' && !postHit) {
    // Fair mind-game: calm center keeper catches it easily (+200 hero save!), diving keeper gets chipped (+150)!
    if (Math.abs(dive.x) <= 0.34) {
      return {
        outcome: 'saved',
        points: 200,
        commentary: 'Panenkani sezib qoldi! Darvozabon xotirjam ushlab oldi.',
        postHit: null,
      };
    }
    return {
      outcome: 'goal',
      points: 150,
      commentary: 'Panenka! Darvozabon uchib ketdi, to‘p ohista markazga tushdi.',
      postHit: null,
    };
  }

  const diveIsLow = isSideDive && dive.y < 0.5;
  const diveIsHigh = isSideDive && dive.y >= 0.5;

  const beatsLowDive = diveIsLow && ty > 0.46;
  const beatsHighDive = diveIsHigh && ty < 0.48;

  // Stutter feint slightly reduces shot speed, giving a calm keeper who reads the side a fair extra chance
  const stutterSaveBonus = style === 'stutter' ? 0.045 : 0;
  const postGoalHard = postHit?.startsWith('in_') ? 0.065 : 0;
  const reachX = 0.26 + stutterSaveBonus - (corner ? 0.05 : 0) - powerBonus * 0.5 - postGoalHard;
  const reachY = (isSideDive ? 0.2 : 0.28) + stutterSaveBonus * 0.6 - (corner ? 0.04 : 0) - powerBonus * 0.5 - postGoalHard * 0.5;

  const dx = Math.abs(dive.x - tx);
  const dy = Math.abs(dive.y - ty);

  if (!postHit && !beatsLowDive && !beatsHighDive && dx <= reachX && dy <= reachY) {
    return {
      outcome: 'saved',
      points: style === 'stutter' ? 180 : 150,
      commentary:
        style === 'stutter'
          ? 'Chalg‘ishga berilmadi! Darvozabon ajoyib seyf qildi.'
          : 'Dahshatli seyf! Darvozabon o‘z jamoasini qutqardi.',
      postHit: null,
    };
  }

  // Ball clipped the inner edge of the post/crossbar and deflected INTO the goal!
  if (postHit && postHit.startsWith('in_')) {
    return {
      outcome: corner ? 'corner_goal' : 'goal',
      points: postHit === 'in_bar' ? 220 : corner ? 260 : 180,
      commentary:
        postHit === 'in_bar'
          ? 'To‘sindan ichkariga! Haqiqiy FIFA gol!'
          : 'Ustundan ichkariga kirib gol! Fantastik aniqlik!',
      postHit,
    };
  }

  if (corner) {
    return {
      outcome: 'corner_goal',
      points: 250,
      commentary: 'O‘rgimchak uyi! Darvozabon yetib bo‘lmas burchakka uchdi.',
      postHit: null,
    };
  }

  return {
    outcome: 'goal',
    points: style === 'stutter' ? 120 : 100,
    commentary:
      style === 'stutter'
        ? 'Chalg‘itib gol urdi! Darvozabon qimirlay olmadi.'
        : 'Ajoyib gol! To‘p darvoza to‘rini silkitdi.',
    postHit: null,
  };
}
