import type { ChannelSettings, MatchEndData } from '../types/game';

interface TelegramWebApp {
  ready?: () => void;
  expand?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  initDataUnsafe?: {
    start_param?: string;
    user?: {
      first_name?: string;
      username?: string;
    };
  };
  HapticFeedback?: {
    impactOccurred?: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
    notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
  };
  openTelegramLink?: (url: string) => void;
}

function getTelegramWebApp(): TelegramWebApp | null {
  if (typeof window === 'undefined') return null;
  const tg = (window as unknown as { Telegram?: { WebApp?: TelegramWebApp } }).Telegram;
  return tg?.WebApp ?? null;
}

export function initTelegramMiniApp(): {
  firstName: string | null;
  startRoomCode: string | null;
  isInsideTelegram: boolean;
} {
  const webApp = getTelegramWebApp();
  let startRoomCode: string | null = null;

  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const qRoom = params.get('room');
    if (qRoom && /^[A-Z0-9]{4,8}$/i.test(qRoom.trim())) {
      startRoomCode = qRoom.trim().toUpperCase();
    }
  }

  if (!webApp) {
    return { firstName: null, startRoomCode, isInsideTelegram: false };
  }

  try {
    webApp.ready?.();
    webApp.expand?.();
    webApp.setHeaderColor?.('#071118');
    webApp.setBackgroundColor?.('#071118');
    const sp = webApp.initDataUnsafe?.start_param;
    if (!startRoomCode && sp && /^room_[A-Z0-9]{4,8}$/i.test(sp)) {
      startRoomCode = sp.replace(/^room_/i, '').toUpperCase();
    }
  } catch {
    // Graceful no-op outside supported Telegram clients
  }

  return {
    firstName: webApp.initDataUnsafe?.user?.first_name ?? null,
    startRoomCode,
    isInsideTelegram: Boolean(webApp.ready),
  };
}

export function triggerHaptic(type: 'kick' | 'goal' | 'save' | 'post' | 'tap'): void {
  const webApp = getTelegramWebApp();
  const h = webApp?.HapticFeedback;
  if (!h) return;
  try {
    if (type === 'goal') h.notificationOccurred?.('success');
    else if (type === 'save') h.notificationOccurred?.('warning');
    else if (type === 'post') h.impactOccurred?.('rigid');
    else if (type === 'kick') h.impactOccurred?.('heavy');
    else h.impactOccurred?.('light');
  } catch {
    // Ignore unsupported haptic calls
  }
}

export function buildRoomInviteUrl(code: string): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set('room', code.toUpperCase());
  return url.toString();
}

export function buildRoomInviteMessage(
  hostName: string,
  code: string,
  settings: ChannelSettings
): string {
  const channelTag = settings.channelHandle.trim()
    ? settings.channelHandle.trim().startsWith('@')
      ? settings.channelHandle.trim()
      : `@${settings.channelHandle.trim()}`
    : '';
  const lines = [
    `⚽ ${settings.channelName || 'Penalti Arena'} — 1 vs 1 DUEL!`,
    `${hostName} sizni penalti dueliga chaqiryapti!`,
    `Xona kodi: ${code}`,
    `Havolaga bosing, futbolchingizga ismingizni yozing va maydonga tushing!`,
  ];
  if (channelTag) lines.push(channelTag);
  return lines.join('\n');
}

export function buildShareMessage(data: MatchEndData, settings: ChannelSettings): string {
  const channelTag = settings.channelHandle.trim()
    ? settings.channelHandle.trim().startsWith('@')
      ? settings.channelHandle.trim()
      : `@${settings.channelHandle.trim()}`
    : '';

  const headline =
    data.mode === 'streak'
      ? `Cheksiz seriya: ${data.playerGoals} ta gol (seriya ${data.bestStreakInMatch})`
      : `${data.leftName} ${data.playerGoals}:${data.botGoals} ${data.rightName}`;

  const resultLine =
    data.won === true
      ? `${data.leftName} g‘alaba qozondi!`
      : data.won === false
        ? `${data.rightName} g‘alaba qozondi!`
        : `${data.score} ochko to‘plandi!`;

  const parts = [
    `⚽ ${settings.channelName || 'Penalti Arena'}`,
    `${headline} · ${data.score} ochko`,
    resultLine,
  ];
  if (data.cornerGoals > 0) parts.push(`O‘rgimchak uyi: ${data.cornerGoals} marta`);
  if (data.savesMade > 0) parts.push(`Seyvlar: ${data.savesMade} marta`);
  parts.push('Kim men bilan 1 vs 1 o‘ynaydi?');
  if (channelTag) parts.push(channelTag);
  return parts.join('\n');
}

export function shareUrlToTelegram(url: string, message: string): void {
  const tgUrl = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(message)}`;
  const webApp = getTelegramWebApp();
  if (webApp?.openTelegramLink) {
    webApp.openTelegramLink(tgUrl);
    return;
  }
  const anchor = document.createElement('a');
  anchor.href = tgUrl;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.click();
}

export function shareResultToTelegram(message: string): void {
  const url = typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '';
  shareUrlToTelegram(url, message);
}

export async function copyShareText(message: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(message);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const area = document.createElement('textarea');
    area.value = message;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
