import type { KickStyle, PlayerProfile } from '../../shared/multiplayer';

export type GameMode = 'duel' | 'local2p' | 'streak' | 'online';

export type Difficulty = 'easy' | 'medium' | 'hard';

export type GameState = 'TITLE_MENU' | 'PLAYING' | 'GAME_OVER';

export type TurnRole = 'attack' | 'defend';

export type KickOutcome =
  | 'goal'
  | 'corner_goal'
  | 'saved'
  | 'post'
  | 'miss'
  | 'keeper_save'
  | 'opponent_goal';

export interface KickRecord {
  id: number;
  role: TurnRole;
  actorName: string;
  outcome: KickOutcome;
  points: number;
  speedKmh: number;
  curve: number;
  targetX: number;
  targetY: number;
}

export interface MatchSummaryRecord {
  id: string;
  date: string;
  mode: GameMode;
  difficulty: Difficulty;
  playerName: string;
  opponentName: string;
  playerGoals: number;
  botGoals: number;
  points: number;
  won: boolean | null;
  streak: number;
}

export interface CareerStats {
  totalGames: number;
  totalWins: number;
  totalKicks: number;
  totalGoals: number;
  totalCornerGoals: number;
  totalSaves: number;
  totalConceded: number;
  bestStreak: number;
  bestDuelPoints: number;
  history: MatchSummaryRecord[];
}

export interface ChannelSettings {
  channelName: string;
  channelHandle: string;
  soundEnabled: boolean;
  difficulty: Difficulty;
  mode: GameMode;
  playerProfile: PlayerProfile;
  guestProfile: PlayerProfile;
}

export interface OutcomeBanner {
  id: number;
  title: string;
  subtitle: string;
  commentary?: string;
  tone: 'goal' | 'bonus' | 'save' | 'miss' | 'post';
}

export interface LiveHudSnapshot {
  state: GameState;
  mode: GameMode;
  role: TurnRole;
  round: number;
  maxRounds: number;
  isSuddenDeath: boolean;
  playerGoals: number;
  botGoals: number;
  score: number;
  streak: number;
  lives: number;
  maxLives: number;
  playerKicks: KickOutcome[];
  botKicks: KickOutcome[];
  awaitingInput: boolean;
  defendHint: string | null;
  banner: OutcomeBanner | null;
  lastSpeedKmh: number | null;
  strikerProfile: PlayerProfile;
  keeperProfile: PlayerProfile;
  leftName: string;
  rightName: string;
  turnPrompt: string | null;
  kickStyle: KickStyle;
  isDrawing: boolean;
}

export interface MatchEndData {
  mode: GameMode;
  difficulty: Difficulty;
  leftName: string;
  rightName: string;
  playerGoals: number;
  botGoals: number;
  score: number;
  bestStreakInMatch: number;
  won: boolean | null;
  isNewRecord: boolean;
  kicks: KickRecord[];
  cornerGoals: number;
  savesMade: number;
  avgSpeedKmh: number;
}
