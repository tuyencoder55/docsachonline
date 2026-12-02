// Mục đích: Định nghĩa toàn bộ kiểu dữ liệu TypeScript cho sách, kệ sách, trình đọc 3D, tài khoản và Dashboard.

export type UiTheme = "light" | "dark";
export type PaperTheme = "warm" | "sepia" | "night";
export type ReaderFontKey = "literata" | "noto" | "sans";
export type HighlightColor = "yellow" | "green" | "pink" | "blue";
export type InkColorKey = "ink-brown" | "ink-blue" | "ink-red" | "ink-black";
export type AnnotationTool = "highlight" | "pen" | "textnote" | "eraser" | null;
export type DrawerModeKey = "toc" | "bookmarks" | "notes";
export type BookKind = "text" | "illustrated" | "comic";
export type PdfImportMode = "auto-text" | "illustrated" | "comic";
export type ComicQualityPreset = "eco" | "balanced" | "hd";
export type MainTabKey = "shelf" | "mybooks" | "feedback" | "admin";
export type AdminSectionKey = "overview" | "catalog" | "moderation" | "users" | "feedbacks" | "library";
export type ShelfFilterKey = "all" | "library" | "reading" | "bookmarked";
export type UserRole = "reader" | "admin";
export type UserStatus = "pending" | "approved" | "blocked";
export type BookStatus = "pending" | "approved" | "rejected";

export interface BookContentData {
  kind?: BookKind;
  coverUrl?: string;
  texts: Record<string, string>;
  titles: Record<string, string>;
  // Ánh xạ mã ảnh (ví dụ "img-001") sang URL CDN ngoài, đường dẫn Supabase Storage ("storage:...") hoặc DataURL cục bộ
  images?: Record<string, string>;
}

export interface BookItem {
  id: number | string;
  rawId?: string;
  owner_id?: string;
  kind?: BookKind;
  title: string;
  author: string;
  year?: string;
  category?: string;
  chapters?: number;
  chars?: number;
  blurb?: string;
  contributor?: string;
  added?: string;
  source?: string;
  license?: string;
  cover?: string;
  lines?: string[];
  bg?: string;
  fg?: string;
  sky?: string;
  hill?: string;
  sun?: string;
  isDemo?: boolean;
  isSupabaseBook?: boolean;
  localData?: BookContentData;
}

export interface SpinePalette {
  bg: string;
  fg: string;
  sky: string;
  hill: string;
  sun: string;
}

export interface SpecBookItem {
  id: number | string;
  lines: string[];
  title: string;
  author: string;
  rawAuthor: string;
  year: string;
  category: string;
  chapters: number;
  chars: number;
  blurb: string;
  contributor: string;
  bg: string;
  fg: string;
  cover: string;
  sky: string;
  hill: string;
  sun: string;
  isDemo: boolean;
  realBook: BookItem | null;
}

export interface ReadingProgressEntry {
  chapter: number;
  page: number;
  position: number;
  updatedAt: number;
}

export interface BookmarkEntry {
  chapter: number;
  page: number;
  title: string;
  snippet: string;
}

export interface ReadingStats {
  totalSeconds: number;
  daily: Record<string, number>;
  byBook: Record<string, number>;
}

export interface AnnotationEntry {
  id: string;
  cloudId?: number;
  chapter: number;
  start: number;
  end: number;
  quote: string;
  note: string;
  color: HighlightColor;
  createdAt: number;
}

export interface InkStroke {
  id: string;
  chapter: number;
  page: number;
  color: InkColorKey;
  width: number;
  // Dãy tọa độ chuẩn hóa [x0, y0, p0, x1, y1, p1, ...] trên mặt trang giấy (0..1)
  pts: number[];
  createdAt: number;
}

export interface PrefsState {
  uiTheme: UiTheme;
  paperTheme: PaperTheme;
  fontSize: number;
  lineHeight: number;
  readerFont: ReaderFontKey;
  forceSingle: boolean;
  scrollMode: boolean;
  userChoseScroll?: boolean;
  lastBookId: number | string | null;
  progress: Record<string, ReadingProgressEntry>;
  bookmarks: Record<string, BookmarkEntry[]>;
  annotations: Record<string, AnnotationEntry[]>;
  inkStrokes: Record<string, InkStroke[]>;
  readingStats: ReadingStats;
}

export interface UserProfile {
  id: string;
  username?: string;
  email?: string;
  display_name?: string;
  role: UserRole;
  status: UserStatus;
  created_at?: string;
}

export interface UserBookRecord {
  id: string;
  owner_id: string;
  title: string;
  author: string;
  chapters: number;
  chars: number;
  size_bytes: number;
  status: BookStatus;
  shared: boolean;
  contributor?: string;
  reject_reason?: string | null;
  created_at?: string;
  bookData?: BookContentData;
}

export interface PendingUploadBoneImage {
  key: string;
  fileName: string;
  blob: Blob;
  dataUrlPreview?: string;
}

export interface PendingUploadPayload {
  kind: BookKind;
  chaptersCount: number;
  chars: number;
  sizeBytes: number;
  bookJson: BookContentData;
  jsonStr: string;
  imageBlobs?: PendingUploadBoneImage[];
}

export interface FeedbackItem {
  id: string;
  user_id: string;
  username: string;
  display_name?: string;
  subject: string;
  message: string;
  status: "pending" | "replied" | string;
  admin_reply?: string | null;
  replied_at?: string | null;
  created_at?: string;
}

export interface PresenceEntry {
  username: string;
  name: string;
  isReading: boolean;
  bookTitle: string;
  at?: string;
}

export interface PageBlock {
  type: "h2" | "p" | "img";
  text: string;
  imgRef?: string;
  noIndent?: boolean;
  charStart?: number;
  charEnd?: number;
}

export interface FlipSession {
  direction: "next" | "prev";
  single: boolean;
  progress: number;
  commitAction: (() => void) | null;
}
