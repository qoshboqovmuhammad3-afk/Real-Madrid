import { Check, Copy, RotateCcw, Send, Trophy } from 'lucide-react';
import { useState } from 'react';
import type { ChannelSettings, MatchEndData } from '../types/game';
import { buildShareMessage, copyShareText, shareResultToTelegram } from '../utils/telegram';

interface ResultOverlayProps {
  data: MatchEndData;
  settings: ChannelSettings;
  isOnline?: boolean;
  waitingRematch?: boolean;
  onPlayAgain: () => void;
  onBackToMenu: () => void;
}

export function ResultOverlay({
  data,
  settings,
  isOnline = false,
  waitingRematch = false,
  onPlayAgain,
  onBackToMenu,
}: ResultOverlayProps) {
  const [copied, setCopied] = useState(false);

  const shareMessage = buildShareMessage(data, settings);

  const handleCopy = async () => {
    const ok = await copyShareText(shareMessage);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const title =
    data.mode === 'streak'
      ? 'Seriya yakunlandi'
      : data.won === true
        ? `${data.leftName} — G‘alaba!`
        : `${data.rightName} — G‘alaba!`;

  const subtitle =
    data.mode === 'streak'
      ? `${data.playerGoals} ta gol urdingiz · eng uzun seriya ${data.bestStreakInMatch}`
      : data.won === true
        ? 'Ajoyib zarbalar va ishonchli seyvlar!'
        : 'Revansh olib, g‘alabani qaytarib oling!';

  const titleColor =
    data.mode === 'streak'
      ? 'text-amber-400'
      : data.won === true
        ? 'text-emerald-400'
        : 'text-rose-400';

  const modeName =
    data.mode === 'online'
      ? 'Onlayn 1 vs 1 duel'
      : data.mode === 'local2p'
        ? '2 kishi (1 telefon)'
        : data.mode === 'duel'
          ? 'Botga qarshi duel'
          : 'Cheksiz seriya';

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#060d12]/80 p-4">
      <div className="animate-pop-in w-full max-w-md rounded-2xl border border-white/12 bg-[#0d1820]/96 p-6 shadow-2xl">
        <div className="flex flex-col items-center text-center">
          <div
            className={`mb-3 flex h-14 w-14 items-center justify-center rounded-2xl ${
              data.won === false ? 'bg-rose-500/15 text-rose-400' : 'bg-amber-500/15 text-amber-400'
            }`}
          >
            <Trophy className="h-7 w-7" />
          </div>

          <h2 className={`font-display text-4xl font-extrabold tracking-tight ${titleColor}`}>
            {title}
          </h2>
          <p className="mt-1 text-sm text-slate-300">{subtitle}</p>
          <p className="mt-1 text-xs text-slate-400">
            {modeName}
            {data.isNewRecord ? ' · Yangi rekord!' : ''}
          </p>
        </div>

        {/* Big Score Line */}
        <div className="my-5 flex items-center justify-center gap-5 border-y border-white/10 py-4">
          {data.mode === 'streak' ? (
            <>
              <div className="text-center">
                <div className="font-mono-num text-3xl font-bold text-white">{data.playerGoals}</div>
                <div className="mt-0.5 text-xs text-slate-400">Gollar</div>
              </div>
              <div className="h-8 w-px bg-white/10" />
              <div className="text-center">
                <div className="font-mono-num text-3xl font-bold text-amber-400">{data.bestStreakInMatch}</div>
                <div className="mt-0.5 text-xs text-slate-400">Eng uzun seriya</div>
              </div>
              <div className="h-8 w-px bg-white/10" />
              <div className="text-center">
                <div className="font-mono-num text-3xl font-bold text-emerald-400">{data.score}</div>
                <div className="mt-0.5 text-xs text-slate-400">Ochko</div>
              </div>
            </>
          ) : (
            <>
              <div className="min-w-0 max-w-[120px] text-center">
                <div className="font-mono-num text-4xl font-bold text-emerald-400">{data.playerGoals}</div>
                <div className="mt-0.5 truncate text-xs text-slate-300">{data.leftName}</div>
              </div>
              <div className="font-display text-2xl font-bold text-slate-500">:</div>
              <div className="min-w-0 max-w-[120px] text-center">
                <div className="font-mono-num text-4xl font-bold text-white">{data.botGoals}</div>
                <div className="mt-0.5 truncate text-xs text-slate-300">{data.rightName}</div>
              </div>
              <div className="ml-1 h-8 w-px bg-white/10" />
              <div className="text-center">
                <div className="font-mono-num text-3xl font-bold text-amber-400">{data.score}</div>
                <div className="mt-0.5 text-xs text-slate-400">Ochko</div>
              </div>
            </>
          )}
        </div>

        <div className="mb-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-slate-300 font-mono-num">
          {data.avgSpeedKmh > 0 && <span>O‘rtacha tezlik: {data.avgSpeedKmh} km/s</span>}
          {data.cornerGoals > 0 && (
            <>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-amber-300">O‘rgimchak uyi: {data.cornerGoals}</span>
            </>
          )}
          {data.savesMade > 0 && (
            <>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-sky-300">Seyvlar: {data.savesMade}</span>
            </>
          )}
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => shareResultToTelegram(shareMessage)}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 active:scale-[0.98]"
          >
            <Send className="h-4 w-4" />
            <span className="whitespace-nowrap">Telegramga ulashish</span>
          </button>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCopy}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/5 px-4 py-2 text-sm font-medium text-slate-100 transition-colors hover:bg-white/10 active:scale-[0.98]"
            >
              {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
              <span className="whitespace-nowrap">{copied ? 'Nusxalandi' : 'Matn nusxasi'}</span>
            </button>

            <button
              type="button"
              disabled={waitingRematch}
              onClick={onPlayAgain}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-60 active:scale-[0.98]"
            >
              <RotateCcw className="h-4 w-4" />
              <span className="whitespace-nowrap">
                {waitingRematch ? 'Kutilmoqda...' : isOnline ? 'Revansh!' : 'Yana o‘ynash'}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={onBackToMenu}
            className="mt-1 min-h-[40px] w-full rounded-lg text-xs font-medium text-slate-400 transition-colors hover:text-white"
          >
            Bosh menyuga qaytish
          </button>
        </div>
      </div>
    </div>
  );
}
