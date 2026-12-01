// Mục đích: Trạng thái trung tâm của ứng dụng, hàm tiện ích DOM, giao diện Sáng/Tối và chuẩn hóa định dạng.
import {
  BOOK_CATEGORIES,
  INTERNAL_AUTH_DOMAIN,
  LEGACY_AUTH_DOMAIN,
  STORE_KEY,
  WEB_CONFIG
} from "./config";
import type {
  AdminSectionKey,
  AnnotationTool,
  BookContentData,
  BookItem,
  DrawerModeKey,
  FeedbackItem,
  FlipSession,
  HighlightColor,
  InkColorKey,
  MainTabKey,
  PageBlock,
  PaperTheme,
  PendingUploadPayload,
  PrefsState,
  ReaderFontKey,
  ShelfFilterKey,
  SpecBookItem,
  UiTheme,
  UserBookRecord,
  UserProfile
} from "./types";

export const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
export const $opt = (id: string): HTMLElement | null => document.getElementById(id);
export const $input = (id: string): HTMLInputElement => document.getElementById(id) as HTMLInputElement;
export const $select = (id: string): HTMLSelectElement => document.getElementById(id) as HTMLSelectElement;

export const appState = {
  prefs: {
    uiTheme: "light",
    paperTheme: "warm",
    fontSize: 18,
    lineHeight: 1.78,
    readerFont: "literata",
    forceSingle: false,
    scrollMode: false,
    lastBookId: null,
    progress: {},
    bookmarks: {},
    annotations: {},
    inkStrokes: {},
    readingStats: { totalSeconds: 0, daily: {}, byBook: {} }
  } as PrefsState,

  books: [] as BookItem[],
  sharedUserBooks: [] as BookItem[],
  myUserBooks: [] as UserBookRecord[],
  myFeedbacks: [] as FeedbackItem[],
  bookCache: {} as Record<string, BookContentData>,

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: null as any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  currentUser: null as any,
  currentProfile: null as UserProfile | null,
  authMode: "login" as "login" | "signup",
  currentTab: "shelf" as MainTabKey,
  pendingUploadData: null as PendingUploadPayload | null,

  // Kệ sách
  currentShelfPage: 1,
  currentShelfFilter: "all" as ShelfFilterKey,
  selectedShelfCategory: null as string | null,
  inspectedBookItem: null as SpecBookItem | null,
  pulledBookId: null as number | string | null,
  currentQuoteIdx: 0,

  // Trình đọc 3D
  activeBook: null as BookItem | null,
  activeTexts: {} as Record<string, string>,
  activeTitles: {} as Record<string, string>,
  totalChapters: 0,
  currentChapter: 1,
  chapterPages: [] as PageBlock[][],
  currentPageIdx: 0,
  isFlipping: false,
  flipSession: null as FlipSession | null,
  drawerMode: "toc" as DrawerModeKey,
  comicZoomPct: 100,
  uploadSourceTab: "file" as "file" | "github",

  // Bộ Cọ Highlight & Bút Viết Tay dưới chân sách
  penTrayOpen: false,
  activeAnnotationTool: null as AnnotationTool,
  activeHighlightColor: "yellow" as HighlightColor,
  activeInkColor: "ink-brown" as InkColorKey,
  activeInkWidth: 2.4,
  editingAnnotationId: null as string | null,
  pendingAnnotationDraft: null as {
    chapter: number;
    start: number;
    end: number;
    quote: string;
  } | null,

  // Bộ đếm giờ đọc & Trực tuyến
  sessionReadSeconds: 0,
  readerTimerInterval: null as ReturnType<typeof setInterval> | null,
  readerTimerMode: 0,
  unsavedReadDelta: 0,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  presenceChannel: null as any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  livePresenceMap: {} as Record<string, any[]>,

  // Dashboard Admin
  activeAdminSection: "overview" as AdminSectionKey,
  adminBookFilter: "all",
  adminUserFilter: "all",
  adminUserRoleFilter: "all",
  adminCatalogFilter: "all",
  adminCatalogPage: 1,
  adminFeedbackFilter: "all",
  editingFeedbackId: null as string | null
};

// Kết nối callback giữa các module để không bị vòng lặp import (circular dependency)
export const appActions = {
  openBook: async (_b: BookItem): Promise<void> => {},
  renderBookshelf: (): void => {},
  switchMainTab: (_tab: MainTabKey): void => {},
  renderAdminDashboard: async (): Promise<void> => {},
  openChangePassModal: (): void => {}
};

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function showSpineToast(msg: string): void {
  const el = $opt("spineToast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

const READER_FONT_MAP: Record<ReaderFontKey, string> = {
  literata: '"Literata", "Noto Serif", "Times New Roman", serif',
  noto: '"Noto Serif", "Literata", "Times New Roman", serif',
  sans: '"Be Vietnam Pro", "Segoe UI", Roboto, system-ui, sans-serif'
};

export function loadPrefs(): void {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) appState.prefs = Object.assign(appState.prefs, JSON.parse(raw));
  } catch {
    // Bỏ qua lỗi đọc localStorage
  }
  if (!appState.prefs.annotations) appState.prefs.annotations = {};
  if (!appState.prefs.inkStrokes) appState.prefs.inkStrokes = {};
  applyUiTheme(appState.prefs.uiTheme || "light");
  applyPaperTheme(appState.prefs.paperTheme || "warm");
  applyFontSize(appState.prefs.fontSize || 18);
  applyLineHeight(appState.prefs.lineHeight || 1.78);
  applyReaderFont(appState.prefs.readerFont || "literata");
}

export function savePrefs(): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(appState.prefs));
  } catch {
    // Bỏ qua lỗi ghi localStorage
  }
}

export function applyUiTheme(uiTheme: string | null): void {
  const next: UiTheme = uiTheme === "dark" ? "dark" : "light";
  appState.prefs.uiTheme = next;
  document.documentElement.setAttribute("data-ui-theme", next);
  document.querySelectorAll("[data-set-ui-theme]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-set-ui-theme") === next);
  });
  savePrefs();
}

export function applyPaperTheme(paper: string | null): void {
  const next = (paper || "warm") as PaperTheme;
  appState.prefs.paperTheme = next;
  document.documentElement.setAttribute("data-paper", next);
  document.querySelectorAll("[data-set-paper]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-set-paper") === next);
  });
  savePrefs();
}

export function applyFontSize(size: number): void {
  appState.prefs.fontSize = Math.min(30, Math.max(14, Math.round(size || 18)));
  document.documentElement.style.setProperty("--reader-size", appState.prefs.fontSize + "px");
  const lbl = $opt("fontSizeBadge");
  if (lbl) lbl.textContent = appState.prefs.fontSize + "px";
  const slider = document.getElementById("fontSizeRange") as HTMLInputElement | null;
  if (slider) slider.value = String(appState.prefs.fontSize);
  savePrefs();
}

export function applyLineHeight(lh: number): void {
  const clamped = Math.min(2.2, Math.max(1.4, Number(lh) || 1.78));
  appState.prefs.lineHeight = Number(clamped.toFixed(2));
  document.documentElement.style.setProperty("--reader-lh", String(appState.prefs.lineHeight));
  document.querySelectorAll("[data-set-lh]").forEach((btn) => {
    const v = Number(btn.getAttribute("data-set-lh") || "1.78");
    btn.classList.toggle("active", Math.abs(v - appState.prefs.lineHeight) < 0.05);
  });
  savePrefs();
}

export function applyReaderFont(fontKey: string | null): void {
  const key: ReaderFontKey =
    fontKey === "noto" || fontKey === "sans" ? fontKey : "literata";
  appState.prefs.readerFont = key;
  document.documentElement.style.setProperty("--reader-font", READER_FONT_MAP[key]);
  document.querySelectorAll("[data-set-font]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-set-font") === key);
  });
  savePrefs();
}

export function isSinglePageLayout(): boolean {
  return appState.prefs.forceSingle || window.innerWidth < 900;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(WEB_CONFIG.SUPABASE_URL && WEB_CONFIG.SUPABASE_ANON_KEY && window.supabase);
}

export function isApprovedUser(): boolean {
  return Boolean(appState.currentProfile && appState.currentProfile.status === "approved");
}

export function isAdminUser(): boolean {
  return Boolean(
    appState.currentProfile &&
      appState.currentProfile.role === "admin" &&
      appState.currentProfile.status === "approved"
  );
}

export function usernameToInternalEmail(rawUsername: string, domain = INTERNAL_AUTH_DOMAIN): string {
  const clean = (rawUsername || "").trim().toLowerCase();
  if (!clean) return "";
  if (clean.includes("@")) return clean;
  const slug = clean
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9._-]/g, "");
  return (slug || "user") + "@" + domain;
}

export function normalizeInternalPassword(rawPass: string): string {
  const p = String(rawPass || "");
  return p.length >= 6 ? p : p + "#TS3D!";
}

export function formatFriendlyAuthError(errMsg: string): string {
  const m = String(errMsg || "");
  if (/registered|already|exists|tồn tại/i.test(m)) {
    return "Tên tài khoản này đã có người đăng ký, vui lòng chọn tên khác.";
  }
  if (/email not confirmed/i.test(m)) {
    return "Tài khoản chưa kích hoạt đăng nhập. Admin hãy tắt 'Confirm email' trong Supabase hoặc chạy lại file supabase/schema.sql.";
  }
  if (/rate limit|too many requests/i.test(m)) {
    return "Thao tác quá nhanh hoặc vượt giới hạn gửi của Supabase. Admin hãy chạy lại file supabase/schema.sql.";
  }
  if (/invalid login credentials/i.test(m)) {
    return "Tên tài khoản hoặc mật khẩu chưa chính xác.";
  }
  const rx = new RegExp(`[a-z0-9._-]+@(${INTERNAL_AUTH_DOMAIN}|${LEGACY_AUTH_DOMAIN})`, "gi");
  return m.replace(rx, (match) => match.split("@")[0]);
}

export function getProfileUsername(p: UserProfile | null | undefined): string {
  if (!p) return "Tài khoản";
  if (p.username) return p.username;
  if (p.email) return p.email.replace(/@(tusach3d\.vn|tusach\.local)$/i, "");
  return "Tài khoản";
}

export function getProfileFullName(p: UserProfile | null | undefined): string {
  if (!p) return "Tài khoản";
  return p.display_name || getProfileUsername(p);
}

export function formatPrettyName(raw: string): string {
  const s = (raw || "").trim();
  if (!s) return "Thành viên";
  if (s !== s.toLowerCase()) return s;
  return s
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function formatShortDateVN(iso: string | undefined): string {
  const raw = String(iso || "").slice(0, 10);
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : raw || "—";
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(0, 16);
  return d.toLocaleString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
}

export function inferBookCategory(b: BookItem): string {
  if (b && b.category) return b.category;
  if (b && b.kind === "comic") return "Truyện tranh & Manga";
  if (b && b.kind === "illustrated") return "Light Novel & Minh họa";
  const t = ((b && b.title) || "").toLowerCase();
  if (/manga|manhwa|webtoon|comic|truyện tranh|chap |tập \d+.*tranh|doraemon|conan|one piece|naruto|dragon ball/.test(t)) {
    return "Truyện tranh & Manga";
  }
  if (/light novel|minh họa/.test(t)) return "Light Novel & Minh họa";
  if (/đắc nhân tâm|kỹ năng|tâm|sống|tuổi trẻ|thói quen|độc lập|khí chất/.test(t)) return "Kỹ năng & Sống đẹp";
  if (/lịch sử|khoa học|tư duy|nhân sinh|kinh tế|triết/.test(t)) return "Tri thức & Nhân sinh";
  if (/dế mèn|số đỏ|mắt biếc|thạch lam|nam cao|nguyễn nhật ánh|tô hoài/.test(t)) return "Văn học Việt Nam";
  return BOOK_CATEGORIES[0];
}
