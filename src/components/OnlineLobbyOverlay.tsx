import { Check, Copy, Link2, Play, Send, Users, X } from 'lucide-react';
import { useState } from 'react';
import type { PlayerProfile, PvPRoomSnapshot } from '../../shared/multiplayer';
import type { ChannelSettings } from '../types/game';
import {
  buildRoomInviteMessage,
  buildRoomInviteUrl,
  copyShareText,
  shareUrlToTelegram,
} from '../utils/telegram';
import { JerseyPreview } from './JerseyPreview';

interface OnlineLobbyOverlayProps {
  room: PvPRoomSnapshot | null;
  slot: 0 | 1 | null;
  error: string | null;
  connecting: boolean;
  initialRoomCode: string;
  myProfile: PlayerProfile;
  settings: ChannelSettings;
  onCreateRoom: () => void;
  onJoinRoom: (code: string) => void;
  onStartMatch: () => void;
  onLeave: () => void;
  onClearError: () => void;
}

export function OnlineLobbyOverlay({
  room,
  slot,
  error,
  connecting,
  initialRoomCode,
  myProfile,
  settings,
  onCreateRoom,
  onJoinRoom,
  onStartMatch,
  onLeave,
  onClearError,
}: OnlineLobbyOverlayProps) {
  const [joinCode, setJoinCode] = useState(initialRoomCode);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const inviteUrl = room ? buildRoomInviteUrl(room.code) : '';
  const inviteMessage = room
    ? buildRoomInviteMessage(myProfile.name || 'O‘yinchi', room.code, settings)
    : '';

  const handleCopyLink = async () => {
    if (!inviteUrl) return;
    const ok = await copyShareText(`${inviteMessage}\n${inviteUrl}`);
    if (ok) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleCopyCode = async () => {
    if (!room) return;
    const ok = await copyShareText(room.code);
    if (ok) {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (joinCode.trim().length < 4) return;
    onClearError();
    onJoinRoom(joinCode.trim().toUpperCase());
  };

  const p0 = room?.players[0] ?? null;
  const p1 = room?.players[1] ?? null;
  const bothPresent = Boolean(p0 && p1);
  const isHost = slot === 0;

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#060d12]/82 p-4">
      <div className="animate-pop-in w-full max-w-md rounded-2xl border border-white/12 bg-[#0c1720]/96 p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-bold leading-none text-white">
                {room ? `Xona: ${room.code}` : 'Onlayn 1 vs 1 Duel'}
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                {room
                  ? 'Telegram guruhga havolani yuboring'
                  : 'Xona oching yoki do‘stingiz kodini kiriting'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onLeave}
            aria-label="Yopish"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/12 px-3.5 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {!room ? (
          <div className="mt-4 space-y-4">
            <div className="flex items-center gap-3 rounded-xl bg-white/[0.04] p-3">
              <JerseyPreview profile={myProfile} size="sm" />
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-white">
                  {myProfile.name} <span className="font-mono-num text-amber-400">#{myProfile.number}</span>
                </div>
                <div className="text-xs text-slate-400">
                  Sizning libosingiz va raqamingiz
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={connecting}
              onClick={onCreateRoom}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 text-sm font-bold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 active:scale-[0.98]"
            >
              <Users className="h-4 w-4" />
              <span>{connecting ? 'Ulanmoqda...' : 'Yangi xona yaratish'}</span>
            </button>

            <div className="relative flex items-center py-0.5">
              <div className="h-px flex-1 bg-white/10" />
              <span className="px-3 text-[11px] text-slate-500">yoki kod bilan qo‘shiling</span>
              <div className="h-px flex-1 bg-white/10" />
            </div>

            <form onSubmit={handleJoinSubmit} className="flex gap-2">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                placeholder="XONA KODI"
                maxLength={6}
                className="font-mono-num min-h-[46px] flex-1 rounded-xl border border-white/14 bg-white/5 px-4 text-center text-sm font-bold tracking-widest text-white placeholder-slate-500 outline-none focus:border-emerald-400"
              />
              <button
                type="submit"
                disabled={connecting || joinCode.trim().length < 4}
                className="min-h-[46px] rounded-xl bg-emerald-500 px-5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-45 whitespace-nowrap"
              >
                Qo‘shilish
              </button>
            </form>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {/* Head-to-Head Matchup Preview */}
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl bg-white/[0.04] p-4 text-center">
              <div className="flex flex-col items-center">
                {p0 ? (
                  <>
                    <JerseyPreview profile={p0.profile} size="md" />
                    <div className="mt-2 max-w-[110px] truncate text-xs font-bold text-white">
                      {p0.profile.name}
                    </div>
                    <div className="text-[10px] text-emerald-400">
                      {p0.connected ? 'Tayyor' : 'Uzilgan'}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-slate-500">Kutilmoqda...</div>
                )}
              </div>

              <div className="font-display text-2xl font-extrabold text-slate-500">VS</div>

              <div className="flex flex-col items-center">
                {p1 ? (
                  <>
                    <JerseyPreview profile={p1.profile} size="md" />
                    <div className="mt-2 max-w-[110px] truncate text-xs font-bold text-white">
                      {p1.profile.name}
                    </div>
                    <div className="text-[10px] text-emerald-400">
                      {p1.connected ? 'Tayyor' : 'Uzilgan'}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-dashed border-white/20 text-slate-500">
                      <Users className="h-6 w-6" />
                    </div>
                    <div className="mt-2 text-xs font-medium text-slate-400">Kutilmoqda</div>
                    <div className="text-[10px] text-slate-500">Raqib ulansin</div>
                  </>
                )}
              </div>
            </div>

            {/* Room Code & Share Actions */}
            {!bothPresent && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-4 py-2.5">
                  <div>
                    <div className="text-[10px] text-slate-400">Xona kodi</div>
                    <div className="font-mono-num text-xl font-bold tracking-widest text-amber-400">
                      {room.code}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/12 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
                  >
                    {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedCode ? 'Olindi' : 'Nusxa'}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => shareUrlToTelegram(inviteUrl, inviteMessage)}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-bold text-slate-950 transition-colors hover:bg-amber-400 active:scale-[0.98]"
                >
                  <Send className="h-4 w-4" />
                  <span>Telegram guruhga yuborish</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/5 px-4 text-xs font-medium text-slate-100 transition-colors hover:bg-white/10"
                >
                  {copiedLink ? <Check className="h-4 w-4 text-emerald-400" /> : <Link2 className="h-4 w-4" />}
                  <span>{copiedLink ? 'Taklif havolasi nusxalandi!' : 'Taklif havolasini nusxalash'}</span>
                </button>
              </div>
            )}

            {/* Start Button when 2/2 connected */}
            {bothPresent && (
              <div className="space-y-2">
                {isHost ? (
                  <button
                    type="button"
                    onClick={onStartMatch}
                    className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 text-base font-bold text-slate-950 shadow-lg transition-colors hover:bg-emerald-400 active:scale-[0.98]"
                  >
                    <Play className="h-5 w-5 fill-current" />
                    <span>Duelni boshlash!</span>
                  </button>
                ) : (
                  <div className="rounded-xl bg-emerald-500/12 py-3 text-center text-sm font-medium text-emerald-300">
                    {p0?.profile.name} o‘yinni boshlashini kuting...
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
