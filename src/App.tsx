import {
  Check,
  Heart,
  Home,
  Play,
  Settings2,
  Shield,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  KIT_COLORS,
  type DivePayload,
  type PlayerProfile,
  type PvPKickResult,
  type PvPRoomSnapshot,
  type PvPTurnResolution,
  type ShotPayload,
} from '../shared/multiplayer';
import { ChannelModal } from './components/ChannelModal';
import { JerseyPreview } from './components/JerseyPreview';
import { OnlineLobbyOverlay } from './components/OnlineLobbyOverlay';
import { PenaltyCanvas } from './components/PenaltyCanvas';
import { ResultOverlay } from './components/ResultOverlay';
import type { PenaltyEngine3D } from './game3d/PenaltyEngine3D';
import { useMultiplayer } from './hooks/useMultiplayer';
import type {
  CareerStats,
  ChannelSettings,
  Difficulty,
  GameMode,
  KickOutcome,
  LiveHudSnapshot,
  MatchEndData,
} from './types/game';
import { soundEngine } from './utils/sound';
import {
  appendMatchHistory,
  loadCareerStats,
  loadChannelSettings,
  saveCareerStats,
  saveChannelSettings,
} from './utils/storage';
import { initTelegramMiniApp } from './utils/telegram';

const INITIAL_HUD: LiveHudSnapshot = {
  state: 'TITLE_MENU',
  mode: 'duel',
  role: 'attack',
  round: 1,
  maxRounds: 5,
  isSuddenDeath: false,
  playerGoals: 0,
  botGoals: 0,
  score: 0,
  streak: 0,
  lives: 3,
  maxLives: 3,
  playerKicks: [],
  botKicks: [],
  awaitingInput: false,
  defendHint: null,
  banner: null,
  lastSpeedKmh: null,
  strikerProfile: { name: 'SHOHRUH', number: 10, kitId: 'emerald' },
  keeperProfile: { name: 'RAQIB', number: 1, kitId: 'amber' },
  leftName: 'SHOHRUH',
  rightName: 'RAQIB',
  turnPrompt: null,
  kickStyle: 'normal',
  isDrawing: false,
};

function mapPvPOutcomeToPip(outcome: PvPKickResult): KickOutcome {
  if (outcome === 'corner_goal') return 'corner_goal';
  if (outcome === 'goal') return 'goal';
  if (outcome === 'saved') return 'saved';
  if (outcome === 'post') return 'post';
  return 'miss';
}

function KickPip({ outcome }: { outcome: KickOutcome | undefined }) {
  if (!outcome) {
    return (
      <span
        className="h-2.5 w-2.5 rounded-full border border-white/30 bg-white/5"
        aria-label="Kutilmoqda"
      />
    );
  }
  const scored = outcome === 'goal' || outcome === 'corner_goal' || outcome === 'opponent_goal';
  const saved = outcome === 'keeper_save';
  if (scored) {
    return (
      <span
        className={`flex h-4 w-4 items-center justify-center rounded-full ${
          outcome === 'corner_goal' ? 'bg-amber-400 text-slate-950' : 'bg-emerald-500 text-slate-950'
        }`}
        aria-label="Gol"
      >
        <Check className="h-2.5 w-2.5 stroke-[3]" />
      </span>
    );
  }
  if (saved) {
    return (
      <span
        className="flex h-4 w-4 items-center justify-center rounded-full bg-sky-400 text-slate-950"
        aria-label="Seyv"
      >
        <Shield className="h-2.5 w-2.5 stroke-[2.6]" />
      </span>
    );
  }
  return (
    <span
      className="flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-white"
      aria-label="O‘tkazib yuborildi"
    >
      <X className="h-2.5 w-2.5 stroke-[3]" />
    </span>
  );
}

export default function App() {
  const engineRef = useRef<PenaltyEngine3D | null>(null);
  const [settings, setSettings] = useState<ChannelSettings>(() => loadChannelSettings());
  const [stats, setStats] = useState<CareerStats>(() => loadCareerStats());
  const [hud, setHud] = useState<LiveHudSnapshot>(INITIAL_HUD);
  const [matchEnd, setMatchEnd] = useState<MatchEndData | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [showOnlineLobby, setShowOnlineLobby] = useState(false);
  const [inviteRoomCode, setInviteRoomCode] = useState('');
  const [visibleBannerId, setVisibleBannerId] = useState<number | null>(null);
  const [onlineSecondsLeft, setOnlineSecondsLeft] = useState<number | null>(null);

  const onlineSavedMatchRef = useRef<string | null>(null);

  // Sync resolution from authoritative WebSocket server into canvas engine
  const handleOnlineTurnResolved = useCallback(
    (resolution: PvPTurnResolution, snapshot: PvPRoomSnapshot) => {
      const striker = snapshot.players[resolution.strikerSlot]?.profile ?? {
        name: 'HUJUMCHI',
        number: 10,
        kitId: 'emerald',
      };
      const keeper = snapshot.players[resolution.keeperSlot]?.profile ?? {
        name: 'DARVOZABON',
        number: 1,
        kitId: 'amber',
      };
      engineRef.current?.playOnlineResolution(resolution, striker, keeper);
    },
    []
  );

  const mp = useMultiplayer(handleOnlineTurnResolved);

  // Init Telegram Mini App + auto-open online lobby if launched via ?room=CODE link
  useEffect(() => {
    const info = initTelegramMiniApp();
    soundEngine.setEnabled(settings.soundEnabled);
    if (info.firstName) {
      const tgName = info.firstName.toUpperCase().replace(/[^\p{L}\p{N}\s]/gu, '').slice(0, 12);
      if (tgName && settings.playerProfile.name === 'SHOHRUH') {
        const next: ChannelSettings = {
          ...settings,
          playerProfile: { ...settings.playerProfile, name: tgName },
        };
        setSettings(next);
        saveChannelSettings(next);
      }
    }
    if (info.startRoomCode) {
      setInviteRoomCode(info.startRoomCode);
      setShowOnlineLobby(true);
    }
  }, []);

  // Keep canvas engine profiles synced when editing name/kit on title screen
  useEffect(() => {
    engineRef.current?.setProfiles(settings.playerProfile, settings.guestProfile);
  }, [settings.playerProfile, settings.guestProfile]);

  useEffect(() => {
    if (hud.banner) {
      setVisibleBannerId(hud.banner.id);
    }
  }, [hud.banner]);

  // Synchronize online room state to canvas & match-end overlay
  useEffect(() => {
    const room = mp.room;
    if (!room || mp.slot === null) return;

    const mySlot = mp.slot;
    const oppSlot: 0 | 1 = mySlot === 0 ? 1 : 0;
    const me = room.players[mySlot];
    const opp = room.players[oppSlot];

    if (room.phase === 'waiting') {
      setMatchEnd(null);
      setShowOnlineLobby(true);
      setOnlineSecondsLeft(null);
      return;
    }

    if (room.phase === 'turn_input' || room.phase === 'turn_animating') {
      setShowOnlineLobby(false);
      setMatchEnd(null);
      if (me && opp) {
        const strikerProf = room.players[room.strikerSlot]?.profile ?? me.profile;
        const keeperProf = room.players[room.keeperSlot]?.profile ?? opp.profile;
        engineRef.current?.syncOnlineTurn({
          round: room.round,
          isSuddenDeath: room.isSuddenDeath,
          strikerProfile: strikerProf,
          keeperProfile: keeperProf,
          isMyTurnToKick: room.strikerSlot === mySlot,
          shotLocked: room.shotLocked,
          diveLocked: room.diveLocked,
          leftName: me.profile.name,
          rightName: opp.profile.name,
          playerGoals: me.goals,
          botGoals: opp.goals,
          score: me.points,
          playerKicks: me.kicks.map(mapPvPOutcomeToPip),
          botKicks: opp.kicks.map(mapPvPOutcomeToPip),
          turnDeadlineMs: room.turnDeadlineMs,
        });
      }
      return;
    }

    if (room.phase === 'finished' && me && opp) {
      setShowOnlineLobby(false);
      setOnlineSecondsLeft(null);
      const won = room.winnerSlot === mySlot;
      const myAttackSpeeds = room.history
        .filter((h) => h.strikerSlot === mySlot)
        .map((h) => h.speedKmh);
      const avgSpeedKmh =
        myAttackSpeeds.length > 0
          ? Math.round(myAttackSpeeds.reduce((a, b) => a + b, 0) / myAttackSpeeds.length)
          : 0;

      const endData: MatchEndData = {
        mode: 'online',
        difficulty: settings.difficulty,
        leftName: me.profile.name,
        rightName: opp.profile.name,
        playerGoals: me.goals,
        botGoals: opp.goals,
        score: me.points,
        bestStreakInMatch: me.goals,
        won,
        isNewRecord: false,
        kicks: [],
        cornerGoals: me.cornerGoals,
        savesMade: me.saves,
        avgSpeedKmh,
      };
      setMatchEnd(endData);

      const matchKey = `${room.code}_${room.history.length}_${me.goals}_${opp.goals}`;
      if (onlineSavedMatchRef.current !== matchKey) {
        onlineSavedMatchRef.current = matchKey;
        if (won) soundEngine.playVictory();
        else soundEngine.playWhistle(true);
        setStats((prev) => {
          const updated = appendMatchHistory(
            {
              ...prev,
              totalGames: prev.totalGames + 1,
              totalWins: prev.totalWins + (won ? 1 : 0),
              totalGoals: prev.totalGoals + me.goals,
              totalCornerGoals: prev.totalCornerGoals + me.cornerGoals,
              totalSaves: prev.totalSaves + me.saves,
              totalKicks: prev.totalKicks + me.kicks.length,
            },
            {
              id: `${Date.now()}`,
              date: new Date().toLocaleDateString('uz-UZ'),
              mode: 'online',
              difficulty: settings.difficulty,
              playerName: me.profile.name,
              opponentName: opp.profile.name,
              playerGoals: me.goals,
              botGoals: opp.goals,
              points: me.points,
              won,
              streak: me.goals,
            }
          );
          saveCareerStats(updated);
          return updated;
        });
      }
    }
  }, [mp.room, mp.slot, settings.difficulty]);

  // Countdown tick for online turn timer
  useEffect(() => {
    const deadline = mp.room?.phase === 'turn_input' ? mp.room.turnDeadlineMs : null;
    if (!deadline) {
      setOnlineSecondsLeft(null);
      return;
    }
    const tick = () => {
      setOnlineSecondsLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [mp.room?.phase, mp.room?.turnDeadlineMs]);

  const updateSettings = useCallback((next: ChannelSettings) => {
    setSettings(next);
    saveChannelSettings(next);
    soundEngine.setEnabled(next.soundEnabled);
    engineRef.current?.updateDifficulty(next.difficulty);
    engineRef.current?.updateMode(next.mode);
  }, []);

  const updatePlayerProfile = (patch: Partial<PlayerProfile>) => {
    const nextProfile = { ...settings.playerProfile, ...patch };
    updateSettings({ ...settings, playerProfile: nextProfile });
  };

  const updateGuestProfile = (patch: Partial<PlayerProfile>) => {
    const nextGuest = { ...settings.guestProfile, ...patch };
    updateSettings({ ...settings, guestProfile: nextGuest });
  };

  const handleToggleSound = () => {
    const next = { ...settings, soundEnabled: !settings.soundEnabled };
    updateSettings(next);
    if (next.soundEnabled) {
      soundEngine.unlock();
      soundEngine.playClick();
    }
  };

  const handleStartLocalMatch = () => {
    setMatchEnd(null);
    setVisibleBannerId(null);
    setShowOnlineLobby(false);
    engineRef.current?.startMatch({
      mode: settings.mode === 'online' ? 'duel' : settings.mode,
      difficulty: settings.difficulty,
      playerProfile: {
        ...settings.playerProfile,
        name: settings.playerProfile.name.trim().toUpperCase() || 'O‘YINCHI 1',
      },
      guestProfile: {
        ...settings.guestProfile,
        name:
          settings.mode === 'local2p'
            ? settings.guestProfile.name.trim().toUpperCase() || 'O‘YINCHI 2'
            : settings.guestProfile.name.trim().toUpperCase() || 'RAQIB',
      },
      bestDuelPoints: stats.bestDuelPoints,
      bestStreak: stats.bestStreak,
    });
  };

  const handleBackToMenu = () => {
    soundEngine.playClick();
    if (mp.room) {
      mp.leaveRoom();
    }
    setMatchEnd(null);
    setShowOnlineLobby(false);
    setVisibleBannerId(null);
    engineRef.current?.returnToMenu();
  };

  const handleOnlineShotSubmit = useCallback(
    (shot: ShotPayload) => {
      mp.submitShot(shot);
    },
    [mp]
  );

  const handleOnlineDiveSubmit = useCallback(
    (dive: DivePayload) => {
      mp.submitDive(dive);
    },
    [mp]
  );

  const handleMatchEnd = useCallback((data: MatchEndData) => {
    setMatchEnd(data);
    setStats((prev) => {
      const attackKicks = data.kicks.filter((k) => k.role === 'attack');
      const defendKicks = data.kicks.filter((k) => k.role === 'defend');
      const nextBase: CareerStats = {
        ...prev,
        totalGames: prev.totalGames + 1,
        totalWins: prev.totalWins + (data.won === true ? 1 : 0),
        totalKicks: prev.totalKicks + attackKicks.length,
        totalGoals: prev.totalGoals + data.playerGoals,
        totalCornerGoals: prev.totalCornerGoals + data.cornerGoals,
        totalSaves: prev.totalSaves + data.savesMade,
        totalConceded:
          prev.totalConceded + defendKicks.filter((k) => k.outcome === 'opponent_goal').length,
        bestStreak: Math.max(prev.bestStreak, data.bestStreakInMatch),
        bestDuelPoints:
          data.mode === 'duel'
            ? Math.max(prev.bestDuelPoints, data.score)
            : prev.bestDuelPoints,
      };
      const updated = appendMatchHistory(nextBase, {
        id: `${Date.now()}`,
        date: new Date().toLocaleDateString('uz-UZ'),
        mode: data.mode,
        difficulty: data.difficulty,
        playerName: data.leftName,
        opponentName: data.rightName,
        playerGoals: data.playerGoals,
        botGoals: data.botGoals,
        points: data.score,
        won: data.won,
        streak: data.bestStreakInMatch,
      });
      saveCareerStats(updated);
      return updated;
    });
  }, []);

  const bannerToneClass =
    hud.banner?.tone === 'bonus'
      ? 'text-amber-300'
      : hud.banner?.tone === 'goal'
        ? 'text-emerald-300'
        : hud.banner?.tone === 'post'
          ? 'text-slate-100'
          : 'text-rose-300';

  const localModes: { id: Exclude<GameMode, 'online'>; label: string }[] = [
    { id: 'duel', label: 'Botga qarshi' },
    { id: 'local2p', label: '2 kishi' },
    { id: 'streak', label: 'Cheksiz' },
  ];

  const diffOptions: { id: Difficulty; label: string }[] = [
    { id: 'easy', label: 'Oson' },
    { id: 'medium', label: 'O‘rta' },
    { id: 'hard', label: 'Qiyin' },
  ];

  const isWaitingRematch = Boolean(
    mp.room?.phase === 'finished' &&
      mp.slot !== null &&
      mp.room.players[mp.slot]?.readyForRematch
  );

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-[#091318] text-slate-100">
      {/* Full-viewport interactive Stadium Canvas */}
      <PenaltyCanvas
        engineRef={engineRef}
        onHudUpdate={setHud}
        onMatchEnd={handleMatchEnd}
        onOnlineShotSubmit={handleOnlineShotSubmit}
        onOnlineDiveSubmit={handleOnlineDiveSubmit}
        initialOptions={{
          mode: settings.mode === 'online' ? 'duel' : settings.mode,
          difficulty: settings.difficulty,
          playerProfile: settings.playerProfile,
          guestProfile: settings.guestProfile,
          bestDuelPoints: stats.bestDuelPoints,
          bestStreak: stats.bestStreak,
        }}
      />

      {/* Subtle TV Broadcast Lens Vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-10 bg-[radial-gradient(ellipse_at_center,transparent_54%,rgba(3,9,14,0.48)_100%)]"
      />

      {/* Active Play Top Broadcast Scoreboard */}
      {hud.state === 'PLAYING' && !showOnlineLobby && (
        <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between gap-2 px-3 pt-[max(10px,env(safe-area-inset-top))] sm:px-5">
          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleBackToMenu}
              aria-label="Bosh menyu"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-[#0b161e]/82 text-slate-200 transition-colors hover:bg-white/10"
            >
              <Home className="h-4 w-4" />
            </button>
            <span className="hidden text-sm font-semibold tracking-tight text-white/90 sm:inline whitespace-nowrap">
              {settings.channelName || 'Penalti Arena'}
            </span>
          </div>

          <div className="flex flex-col items-center overflow-hidden rounded-lg border border-white/14 bg-[#070d14]/92 shadow-[0_10px_28px_rgba(0,0,0,0.58)]">
            <div className="h-[2px] w-full bg-gradient-to-r from-emerald-400 via-white/75 to-amber-400" />
            <div className="px-3.5 py-1.5 sm:px-4">
              {hud.mode === 'streak' ? (
                <div className="flex items-center gap-3.5">
                  <div className="flex items-center gap-1" aria-label={`Jonlar: ${hud.lives}`}>
                    {Array.from({ length: hud.maxLives }).map((_, i) => (
                      <Heart
                        key={i}
                        className={`h-4 w-4 ${
                          i < hud.lives ? 'fill-rose-500 text-rose-500' : 'text-slate-600'
                        }`}
                      />
                    ))}
                  </div>
                  <div className="h-4 w-px bg-white/15" />
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono-num text-xl font-extrabold leading-none text-emerald-400">
                      {hud.playerGoals}
                    </span>
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      gol
                    </span>
                  </div>
                  <div className="h-4 w-px bg-white/15" />
                  <div className="flex items-baseline gap-1">
                    <span className="font-mono-num text-sm font-bold leading-none text-amber-400">
                      {hud.score}
                    </span>
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      ochko
                    </span>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2.5 sm:gap-3">
                    <span className="max-w-[78px] truncate text-[11px] font-extrabold tracking-wide text-white sm:max-w-[108px]">
                      {hud.leftName}
                    </span>
                    <div className="flex items-center gap-1.5 rounded bg-white/10 px-2.5 py-0.5 font-mono-num text-lg font-extrabold leading-none">
                      <span className="text-emerald-400">{hud.playerGoals}</span>
                      <span className="text-slate-500">-</span>
                      <span className="text-white">{hud.botGoals}</span>
                    </div>
                    <span className="max-w-[78px] truncate text-[11px] font-extrabold tracking-wide text-slate-200 sm:max-w-[108px]">
                      {hud.rightName}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-center gap-2.5">
                    <div className="flex items-center gap-1">
                      {Array.from({ length: hud.maxRounds }).map((_, i) => (
                        <KickPip key={`p-${i}`} outcome={hud.playerKicks[i]} />
                      ))}
                    </div>
                    <span className="font-mono-num text-[10px] font-bold uppercase tracking-wider text-amber-400 whitespace-nowrap">
                      {hud.isSuddenDeath ? 'SD' : `${hud.round}/${hud.maxRounds}`}
                      {onlineSecondsLeft !== null ? ` · ${onlineSecondsLeft}s` : ''}
                    </span>
                    <div className="flex items-center gap-1">
                      {Array.from({ length: hud.maxRounds }).map((_, i) => (
                        <KickPip key={`b-${i}`} outcome={hud.botKicks[i]} />
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleSound}
              aria-label={settings.soundEnabled ? 'Ovozni o‘chirish' : 'Ovozni yoqish'}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-[#0b161e]/82 text-slate-200 transition-colors hover:bg-white/10"
            >
              {settings.soundEnabled ? (
                <Volume2 className="h-4 w-4" />
              ) : (
                <VolumeX className="h-4 w-4 text-slate-400" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowModal(true)}
              aria-label="Statistika va kanal sozlamalari"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-[#0b161e]/82 text-slate-200 transition-colors hover:bg-white/10"
            >
              <Settings2 className="h-4 w-4" />
            </button>
          </div>
        </header>
      )}

      {/* Animated Outcome Flash Banner + Broadcast Commentary */}
      {hud.state === 'PLAYING' && hud.banner && visibleBannerId === hud.banner.id && (
        <div
          key={hud.banner.id}
          onAnimationEnd={() => setVisibleBannerId(null)}
          className="animate-banner-flash pointer-events-none fixed left-1/2 top-[30%] z-20 flex w-[90%] max-w-md flex-col items-center text-center"
        >
          <span
            className={`font-display text-5xl font-extrabold tracking-wide drop-shadow-[0_6px_24px_rgba(0,0,0,0.88)] sm:text-6xl ${bannerToneClass}`}
          >
            {hud.banner.title}
          </span>
          <span className="mt-0.5 rounded-lg bg-slate-950/70 px-3 py-0.5 text-xs font-semibold text-white">
            {hud.banner.subtitle}
          </span>
          {hud.banner.commentary && (
            <span className="mt-1 text-[11px] font-medium text-slate-200 drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
              {hud.banner.commentary}
            </span>
          )}
        </div>
      )}

      {/* Subtle EA FC 26 Bottom Gesture Cue (zero text-button switcher!) */}
      {hud.state === 'PLAYING' && !showOnlineLobby && (hud.turnPrompt || hud.lastSpeedKmh) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[max(14px,env(safe-area-inset-bottom))] z-20 flex flex-col items-center gap-1.5 px-4">
          {hud.turnPrompt && (
            <div
              className={`border-l-2 bg-[#070d14]/88 px-3.5 py-1 text-center text-[11px] font-semibold tracking-wide text-slate-100 shadow-lg transition-opacity duration-200 ${
                hud.kickStyle === 'panenka'
                  ? 'border-sky-400'
                  : hud.kickStyle === 'stutter'
                    ? 'border-amber-400'
                    : 'border-emerald-400'
              } ${hud.isDrawing && hud.kickStyle === 'normal' ? 'opacity-40' : 'opacity-100'}`}
            >
              {hud.turnPrompt}
            </div>
          )}
        </div>
      )}

      {/* Title Menu Overlay with Live Jersey Customizer & Telegram 1v1 CTA */}
      {hud.state === 'TITLE_MENU' && !showOnlineLobby && (
        <div className="absolute inset-0 z-20 flex flex-col justify-between overflow-y-auto bg-gradient-to-b from-[#071118]/80 via-[#071118]/56 to-[#06150e]/85 px-4 py-[max(14px,env(safe-area-inset-top))]">
          {/* Minimal Top Row */}
          <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4">
            <span className="truncate text-sm font-medium text-slate-200/90 whitespace-nowrap">
              {settings.channelHandle
                ? settings.channelHandle.startsWith('@')
                  ? settings.channelHandle
                  : `@${settings.channelHandle}`
                : 'Penalti Arena · Live'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleSound}
                aria-label={settings.soundEnabled ? 'Ovozni o‘chirish' : 'Ovozni yoqish'}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/12 bg-black/35 text-slate-200 hover:bg-white/15"
              >
                {settings.soundEnabled ? (
                  <Volume2 className="h-4 w-4" />
                ) : (
                  <VolumeX className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowModal(true)}
                className="flex h-10 items-center gap-2 rounded-xl border border-white/12 bg-black/35 px-3.5 text-xs font-medium text-slate-100 hover:bg-white/15 whitespace-nowrap"
              >
                <Settings2 className="h-4 w-4" />
                <span>Statistika</span>
              </button>
            </div>
          </div>

          {/* Center Setup Card */}
          <div className="mx-auto my-4 flex w-full max-w-md flex-col items-center">
            <h1 className="font-display text-center text-5xl font-extrabold tracking-tight text-white drop-shadow-[0_4px_20px_rgba(0,0,0,0.65)] sm:text-6xl">
              {settings.channelName || 'Penalti Arena'}
            </h1>
            <p className="mt-1 text-center text-xs text-slate-200/88 sm:text-sm">
              Futbolchingizga ismingizni yozing — tepib ham, qaytarib ham duel o‘ynang.
            </p>

            <div className="mt-4 w-full space-y-3 rounded-2xl border border-white/12 bg-[#0a161f]/86 p-4 shadow-2xl">
              {/* Live Player Jersey Editor */}
              <div className="flex items-center gap-3 rounded-xl bg-white/[0.04] p-3">
                <JerseyPreview profile={settings.playerProfile} size="md" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={settings.playerProfile.name}
                      onChange={(e) =>
                        updatePlayerProfile({
                          name: e.target.value.toUpperCase().slice(0, 12),
                        })
                      }
                      maxLength={12}
                      placeholder="ISMINGIZ"
                      aria-label="Futbolchi ismi"
                      className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-white/14 bg-black/30 px-2.5 text-xs font-bold tracking-wide text-white placeholder-slate-500 outline-none focus:border-amber-400"
                    />
                    <input
                      type="number"
                      min={1}
                      max={99}
                      value={settings.playerProfile.number}
                      onChange={(e) =>
                        updatePlayerProfile({
                          number: Math.min(99, Math.max(1, Number(e.target.value) || 1)),
                        })
                      }
                      aria-label="Futbolchi raqami"
                      className="font-mono-num min-h-[38px] w-14 rounded-lg border border-white/14 bg-black/30 px-2 text-center text-xs font-bold text-amber-400 outline-none focus:border-amber-400"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    {KIT_COLORS.map((kit) => {
                      const active = settings.playerProfile.kitId === kit.id;
                      return (
                        <button
                          key={kit.id}
                          type="button"
                          onClick={() => updatePlayerProfile({ kitId: kit.id })}
                          aria-label={`${kit.label} forma`}
                          className={`h-6 w-6 rounded-full border-2 transition-transform ${
                            active
                              ? 'scale-110 border-amber-400 shadow-sm'
                              : 'border-white/25 hover:scale-105'
                          }`}
                          style={{ backgroundColor: kit.primary }}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Primary CTA: Real Online 1v1 Telegram Group Duel */}
              <button
                type="button"
                onClick={() => {
                  soundEngine.unlock();
                  soundEngine.playClick();
                  setShowOnlineLobby(true);
                }}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 text-sm font-bold text-slate-950 shadow-lg transition-all hover:bg-amber-400 active:scale-[0.98]"
              >
                <Users className="h-4 w-4" />
                <span>Guruhda duel (Onlayn 1 vs 1)</span>
              </button>

              {/* Local / Bot Mode Selector */}
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/5 p-1">
                {localModes.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      soundEngine.playClick();
                      updateSettings({ ...settings, mode: opt.id });
                    }}
                    className={`min-h-[38px] rounded-lg px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      settings.mode === opt.id || (settings.mode === 'online' && opt.id === 'duel')
                        ? 'bg-emerald-500 text-slate-950 shadow-sm'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Player 2 Name Editor for Local 2-Player Pass-and-Play */}
              {settings.mode === 'local2p' ? (
                <div className="flex items-center gap-2 rounded-xl bg-white/[0.04] px-3 py-2">
                  <span className="shrink-0 text-[11px] font-medium text-slate-400">2-o‘yinchi:</span>
                  <input
                    type="text"
                    value={settings.guestProfile.name}
                    onChange={(e) =>
                      updateGuestProfile({
                        name: e.target.value.toUpperCase().slice(0, 12),
                      })
                    }
                    maxLength={12}
                    placeholder="RAQIB ISMI"
                    className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-white/12 bg-black/30 px-2.5 text-xs font-bold text-white outline-none focus:border-emerald-400"
                  />
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={settings.guestProfile.number}
                    onChange={(e) =>
                      updateGuestProfile({
                        number: Math.min(99, Math.max(1, Number(e.target.value) || 9)),
                      })
                    }
                    className="font-mono-num min-h-[34px] w-12 rounded-lg border border-white/12 bg-black/30 px-1 text-center text-xs font-bold text-sky-300 outline-none focus:border-emerald-400"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-1 rounded-xl bg-white/5 p-1">
                  {diffOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        soundEngine.playClick();
                        updateSettings({ ...settings, difficulty: opt.id });
                      }}
                      className={`min-h-[34px] rounded-lg px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                        settings.difficulty === opt.id
                          ? 'bg-white/18 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={handleStartLocalMatch}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-slate-950 transition-all hover:bg-emerald-400 active:scale-[0.98]"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>O‘yinni boshlash</span>
              </button>
            </div>
          </div>

          {/* Quiet Unboxed Career Footer */}
          <div className="mx-auto flex w-full max-w-md flex-wrap items-center justify-center gap-x-3 gap-y-1 pb-[max(4px,env(safe-area-inset-bottom))] text-xs text-slate-200/80 font-mono-num">
            <span>Gollar: {stats.totalGoals}</span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span>Seyvlar: {stats.totalSaves}</span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span>G‘alabalar: {stats.totalWins}</span>
          </div>
        </div>
      )}

      {/* Real-Time Online 1v1 Waiting Lobby & Telegram Group Share */}
      {showOnlineLobby && (
        <OnlineLobbyOverlay
          room={mp.room}
          slot={mp.slot}
          error={mp.error}
          connecting={mp.connecting}
          initialRoomCode={inviteRoomCode}
          myProfile={settings.playerProfile}
          settings={settings}
          onCreateRoom={() =>
            mp.createRoom({
              ...settings.playerProfile,
              name: settings.playerProfile.name.trim().toUpperCase() || 'O‘YINCHI',
            })
          }
          onJoinRoom={(code) =>
            mp.joinRoom(code, {
              ...settings.playerProfile,
              name: settings.playerProfile.name.trim().toUpperCase() || 'RAQIB',
            })
          }
          onStartMatch={() => mp.startOnlineMatch()}
          onLeave={() => {
            mp.leaveRoom();
            setShowOnlineLobby(false);
          }}
          onClearError={() => mp.clearError()}
        />
      )}

      {/* End-of-Match Score & Share Overlay */}
      {matchEnd && !showOnlineLobby && (
        <ResultOverlay
          data={matchEnd}
          settings={settings}
          isOnline={matchEnd.mode === 'online'}
          waitingRematch={isWaitingRematch}
          onPlayAgain={() => {
            if (matchEnd.mode === 'online') {
              mp.requestRematch();
            } else {
              handleStartLocalMatch();
            }
          }}
          onBackToMenu={handleBackToMenu}
        />
      )}

      {/* Career Stats & Telegram Channel Customizer Modal */}
      {showModal && (
        <ChannelModal
          settings={settings}
          stats={stats}
          onSaveSettings={updateSettings}
          onClose={() => setShowModal(false)}
        />
      )}
    </div>
  );
}
