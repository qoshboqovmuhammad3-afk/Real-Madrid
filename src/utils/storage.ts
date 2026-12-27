import type { CareerStats, ChannelSettings, MatchSummaryRecord } from '../types/game';

const STATS_KEY = 'penalti_arena_stats_v2';
const SETTINGS_KEY = 'penalti_arena_settings_v2';

export const DEFAULT_STATS: CareerStats = {
  totalGames: 0,
  totalWins: 0,
  totalKicks: 0,
  totalGoals: 0,
  totalCornerGoals: 0,
  totalSaves: 0,
  totalConceded: 0,
  bestStreak: 0,
  bestDuelPoints: 0,
  history: [],
};

export const DEFAULT_SETTINGS: ChannelSettings = {
  channelName: 'Penalti Arena',
  channelHandle: '',
  soundEnabled: true,
  difficulty: 'medium',
  mode: 'duel',
  playerProfile: {
    name: 'SHOHRUH',
    number: 10,
    kitId: 'emerald',
  },
  guestProfile: {
    name: 'RAQIB',
    number: 9,
    kitId: 'crimson',
  },
};

export function loadCareerStats(): CareerStats {
  try {
    const raw = window.localStorage.getItem(STATS_KEY);
    if (!raw) return { ...DEFAULT_STATS };
    const parsed = JSON.parse(raw) as Partial<CareerStats>;
    return {
      ...DEFAULT_STATS,
      ...parsed,
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 12) : [],
    };
  } catch {
    return { ...DEFAULT_STATS };
  }
}

export function saveCareerStats(stats: CareerStats): void {
  try {
    window.localStorage.setItem(
      STATS_KEY,
      JSON.stringify({
        ...stats,
        history: stats.history.slice(0, 12),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function appendMatchHistory(
  stats: CareerStats,
  entry: MatchSummaryRecord
): CareerStats {
  return {
    ...stats,
    history: [entry, ...stats.history].slice(0, 12),
  };
}

export function loadChannelSettings(): ChannelSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<ChannelSettings>;
    const validMode =
      parsed.mode === 'duel' || parsed.mode === 'local2p' || parsed.mode === 'streak' || parsed.mode === 'online'
        ? parsed.mode
        : DEFAULT_SETTINGS.mode;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      mode: validMode,
      playerProfile: {
        ...DEFAULT_SETTINGS.playerProfile,
        ...(parsed.playerProfile ?? {}),
      },
      guestProfile: {
        ...DEFAULT_SETTINGS.guestProfile,
        ...(parsed.guestProfile ?? {}),
      },
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveChannelSettings(settings: ChannelSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}
