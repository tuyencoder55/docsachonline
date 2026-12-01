// Mục đích: Bộ đếm giờ đọc sách trực tiếp trên trình đọc 3D và theo dõi lượt truy cập / người đọc trực tuyến Realtime.
import { SESSION_VISITED_KEY, SITE_VISITS_KEY } from "./config";
import { $opt, appState, getProfileFullName, getProfileUsername, savePrefs } from "./state";
import type { PresenceEntry, ReadingStats } from "./types";

export function getTodayKey(): string {
  const d = new Date();
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

export function formatClockMMSS(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return hrs + ":" + String(mins).padStart(2, "0") + ":" + String(rem).padStart(2, "0");
  }
  return String(mins).padStart(2, "0") + ":" + String(rem).padStart(2, "0");
}

export function formatDurationCompactVN(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  if (s < 60) return s + " giây";
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hrs === 0) return mins + " phút";
  return mins > 0 ? `${hrs}g ${mins}p` : `${hrs} giờ`;
}

export function ensureReadingStats(): ReadingStats {
  if (!appState.prefs.readingStats || typeof appState.prefs.readingStats !== "object") {
    appState.prefs.readingStats = { totalSeconds: 0, daily: {}, byBook: {} };
  }
  if (!appState.prefs.readingStats.daily) appState.prefs.readingStats.daily = {};
  if (!appState.prefs.readingStats.byBook) appState.prefs.readingStats.byBook = {};
  return appState.prefs.readingStats;
}

export function updateReaderTimerUI(): void {
  const el = $opt("readerTimerText");
  if (!el) return;
  const stats = ensureReadingStats();
  const todaySec = stats.daily[getTodayKey()] || 0;
  const bKey = appState.activeBook ? String(appState.activeBook.id) : "";
  const bookSec = bKey ? stats.byBook[bKey] || 0 : 0;

  const isNarrowMobile = window.innerWidth < 640;
  if (appState.readerTimerMode === 0) {
    el.textContent = isNarrowMobile
      ? formatClockMMSS(appState.sessionReadSeconds)
      : formatClockMMSS(appState.sessionReadSeconds) +
        " · Tổng " +
        formatDurationCompactVN(stats.totalSeconds);
  } else {
    el.textContent = isNarrowMobile
      ? "Nay " + formatDurationCompactVN(todaySec)
      : "Hôm nay " +
        formatDurationCompactVN(todaySec) +
        " · Sách này " +
        formatDurationCompactVN(bookSec);
  }
}

export function startReadingTimer(): void {
  stopReadingTimer(false);
  appState.sessionReadSeconds = 0;
  appState.unsavedReadDelta = 0;
  updateReaderTimerUI();
  syncRealtimePresence();

  appState.readerTimerInterval = setInterval(() => {
    const readerEl = $opt("readerView");
    const readerOpen = readerEl && readerEl.classList.contains("open");
    if (!readerOpen || document.visibilityState === "hidden") return;

    appState.sessionReadSeconds += 1;
    appState.unsavedReadDelta += 1;
    const stats = ensureReadingStats();
    stats.totalSeconds = (stats.totalSeconds || 0) + 1;
    const tKey = getTodayKey();
    stats.daily[tKey] = (stats.daily[tKey] || 0) + 1;
    if (appState.activeBook) {
      const bKey = String(appState.activeBook.id);
      stats.byBook[bKey] = (stats.byBook[bKey] || 0) + 1;
    }
    updateReaderTimerUI();

    if (appState.unsavedReadDelta >= 15) {
      flushReadingTimeDelta();
    }
  }, 1000);
}

export function flushReadingTimeDelta(): void {
  savePrefs();
  if (appState.unsavedReadDelta > 0 && appState.sb) {
    const delta = appState.unsavedReadDelta;
    appState.unsavedReadDelta = 0;
    appState.sb
      .rpc("record_site_activity", { p_visit: 0, p_read_seconds: delta })
      .then(() => {})
      .catch(() => {});
  } else {
    appState.unsavedReadDelta = 0;
  }
}

export function stopReadingTimer(syncPresence = true): void {
  if (appState.readerTimerInterval) {
    clearInterval(appState.readerTimerInterval);
    appState.readerTimerInterval = null;
  }
  flushReadingTimeDelta();
  if (syncPresence) syncRealtimePresence();
}

export function initVisitAndPresence(): void {
  try {
    if (!sessionStorage.getItem(SESSION_VISITED_KEY)) {
      sessionStorage.setItem(SESSION_VISITED_KEY, "1");
      const prev = Number(localStorage.getItem(SITE_VISITS_KEY) || "0") || 0;
      localStorage.setItem(SITE_VISITS_KEY, String(prev + 1));
      if (appState.sb) {
        appState.sb
          .rpc("record_site_activity", { p_visit: 1, p_read_seconds: 0 })
          .then(() => {})
          .catch(() => {});
      }
    }
  } catch {
    // Bỏ qua lỗi bộ nhớ phiên
  }

  if (appState.sb && !appState.presenceChannel && typeof appState.sb.channel === "function") {
    const clientKey = "c-" + Math.random().toString(36).slice(2, 10);
    appState.presenceChannel = appState.sb.channel("tusach_readers_online", {
      config: { presence: { key: clientKey } }
    });
    appState.presenceChannel
      .on("presence", { event: "sync" }, () => {
        appState.livePresenceMap = appState.presenceChannel.presenceState() || {};
      })
      .subscribe((status: string) => {
        if (status === "SUBSCRIBED") {
          syncRealtimePresence();
        }
      });
  }
}

export function syncRealtimePresence(): void {
  if (!appState.presenceChannel) return;
  const readerEl = $opt("readerView");
  const readerOpen = Boolean(readerEl && readerEl.classList.contains("open"));
  appState.presenceChannel
    .track({
      username: appState.currentProfile ? getProfileUsername(appState.currentProfile) : "khach",
      name: appState.currentProfile ? getProfileFullName(appState.currentProfile) : "Bạn đọc",
      isReading: Boolean(readerOpen && appState.activeBook),
      bookTitle: readerOpen && appState.activeBook ? appState.activeBook.title : "",
      at: new Date().toISOString()
    })
    .catch(() => {});
}

export function getLivePresenceSummary(): {
  totalOnline: number;
  readingCount: number;
  entries: PresenceEntry[];
} {
  const entries: PresenceEntry[] = [];
  Object.values(appState.livePresenceMap || {}).forEach((arr) => {
    if (Array.isArray(arr) && arr[0]) entries.push(arr[0] as PresenceEntry);
  });
  if (!entries.length) {
    const readerEl = $opt("readerView");
    entries.push({
      username: appState.currentProfile ? getProfileUsername(appState.currentProfile) : "admin",
      name: appState.currentProfile ? getProfileFullName(appState.currentProfile) : "Bạn",
      isReading: Boolean(readerEl && readerEl.classList.contains("open") && appState.activeBook),
      bookTitle: appState.activeBook ? appState.activeBook.title : ""
    });
  }
  const readingList = entries.filter((x) => x.isReading);
  return { totalOnline: entries.length, readingCount: readingList.length, entries };
}
