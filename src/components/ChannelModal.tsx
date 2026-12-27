import { X } from 'lucide-react';
import { useState } from 'react';
import type { CareerStats, ChannelSettings } from '../types/game';

interface ChannelModalProps {
  settings: ChannelSettings;
  stats: CareerStats;
  onSaveSettings: (next: ChannelSettings) => void;
  onClose: () => void;
}

export function ChannelModal({
  settings,
  stats,
  onSaveSettings,
  onClose,
}: ChannelModalProps) {
  const [name, setName] = useState(settings.channelName);
  const [handle, setHandle] = useState(settings.channelHandle);
  const [tab, setTab] = useState<'stats' | 'channel'>('stats');

  const accuracy =
    stats.totalKicks > 0 ? Math.round((stats.totalGoals / stats.totalKicks) * 100) : 0;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSettings({
      ...settings,
      channelName: name.trim() || 'Penalti Arena',
      channelHandle: handle.trim(),
    });
    onClose();
  };

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#060d12]/82 p-4">
      <div className="animate-pop-in w-full max-w-md rounded-2xl border border-white/12 bg-[#0d1820]/96 p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-1 rounded-lg bg-white/5 p-1">
            <button
              type="button"
              onClick={() => setTab('stats')}
              className={`min-h-[36px] rounded-md px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === 'stats'
                  ? 'bg-white/15 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Statistika
            </button>
            <button
              type="button"
              onClick={() => setTab('channel')}
              className={`min-h-[36px] rounded-md px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                tab === 'channel'
                  ? 'bg-white/15 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Telegram kanal
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Yopish"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {tab === 'stats' ? (
          <div className="pt-4">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl bg-white/[0.04] p-3">
                <div className="font-mono-num text-2xl font-bold text-white">{stats.totalGoals}</div>
                <div className="mt-0.5 text-[11px] text-slate-400">Jami gollar</div>
              </div>
              <div className="rounded-xl bg-white/[0.04] p-3">
                <div className="font-mono-num text-2xl font-bold text-emerald-400">{accuracy}%</div>
                <div className="mt-0.5 text-[11px] text-slate-400">Aniqlik</div>
              </div>
              <div className="rounded-xl bg-white/[0.04] p-3">
                <div className="font-mono-num text-2xl font-bold text-sky-400">{stats.totalSaves}</div>
                <div className="mt-0.5 text-[11px] text-slate-400">Seyvlar</div>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-slate-400 font-mono-num">
              <span>O‘yinlar: {stats.totalGames}</span>
              <span aria-hidden="true">·</span>
              <span>G‘alabalar: {stats.totalWins}</span>
              <span aria-hidden="true">·</span>
              <span>O‘rgimchak uyi: {stats.totalCornerGoals}</span>
              <span aria-hidden="true">·</span>
              <span>Rekord seriya: {stats.bestStreak}</span>
            </div>

            <div className="mt-5">
              <h3 className="text-xs font-semibold text-slate-300">So‘nggi o‘yinlar</h3>
              {stats.history.length === 0 ? (
                <p className="mt-3 py-6 text-center text-xs text-slate-500">
                  Hali natijalar yo‘q. Birinchi o‘yinni boshlang!
                </p>
              ) : (
                <div className="mt-2 max-h-48 divide-y divide-white/[0.07] overflow-y-auto">
                  {stats.history.map((item) => {
                    const modeLabel =
                      item.mode === 'online'
                        ? 'Onlayn'
                        : item.mode === 'local2p'
                          ? '2 kishi'
                          : item.mode === 'duel'
                            ? 'Duel'
                            : 'Cheksiz';
                    const outcomeText =
                      item.won === true
                        ? 'G‘alaba'
                        : item.won === false
                          ? 'Mag‘lubiyat'
                          : `Seriya ${item.streak}`;
                    const outcomeTone =
                      item.won === true
                        ? 'text-emerald-400'
                        : item.won === false
                          ? 'text-rose-400'
                          : 'text-amber-400';

                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 py-2.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2 text-slate-300">
                          <span className="shrink-0 font-medium text-white">{modeLabel}</span>
                          <span aria-hidden="true" className="text-slate-600">·</span>
                          <span className="truncate font-mono-num">
                            {item.mode === 'streak'
                              ? `${item.playerGoals} gol`
                              : `${item.playerName} ${item.playerGoals}:${item.botGoals} ${item.opponentName}`}
                          </span>
                        </div>
                        <span className={`shrink-0 font-medium ${outcomeTone}`}>{outcomeText}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-4 pt-4">
            <p className="text-xs leading-relaxed text-slate-300">
              Telegram kanalingiz nomi va username’ini kiriting — ular guruhga yuboriladigan duel
              taklifida va natijalar xabarida ko‘rinadi.
            </p>
            <div>
              <label htmlFor="channel-name" className="mb-1.5 block text-xs font-medium text-slate-300">
                Kanal nomi
              </label>
              <input
                id="channel-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={36}
                placeholder="Masalan: Futbol Olami"
                className="min-h-[44px] w-full rounded-xl border border-white/12 bg-white/5 px-3.5 text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-amber-400/70"
              />
            </div>
            <div>
              <label htmlFor="channel-handle" className="mb-1.5 block text-xs font-medium text-slate-300">
                Telegram username
              </label>
              <input
                id="channel-handle"
                type="text"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                maxLength={36}
                placeholder="@futbol_kanalim"
                className="min-h-[44px] w-full rounded-xl border border-white/12 bg-white/5 px-3.5 text-sm text-white placeholder-slate-500 outline-none transition-colors focus:border-amber-400/70"
              />
            </div>
            <button
              type="submit"
              className="min-h-[46px] w-full rounded-xl bg-emerald-500 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 active:scale-[0.98]"
            >
              Saqlash
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
