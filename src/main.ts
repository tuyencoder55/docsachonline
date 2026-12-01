// Mục đích: Điểm khởi chạy ứng dụng Vite + TypeScript, nạp CSS và kết nối toàn bộ các module.
import "./styles/base.css";
import "./styles/shelf.css";
import "./styles/reader.css";
import "./styles/annotations.css";
import "./styles/comic.css";
import "./styles/admin.css";

import { renderAdminDashboard } from "./admin";
import {
  bindStep4Events,
  initSupabaseClient,
  openChangePassModal,
  refreshAuthSession,
  switchMainTab
} from "./auth";
import { ensureRuntimeConfig } from "./config";
import { loadLocalUserBooks } from "./feedback";
import { bindReaderEvents, openBook } from "./reader";
import { renderBookshelf, updateLibraryHeaderCount } from "./shelf";
import { $, appActions, appState, isAdminUser, loadPrefs } from "./state";
import { initVisitAndPresence, syncRealtimePresence } from "./timer";
import type { BookItem } from "./types";

appActions.openBook = openBook;
appActions.renderBookshelf = renderBookshelf;
appActions.switchMainTab = switchMainTab;
appActions.renderAdminDashboard = renderAdminDashboard;
appActions.openChangePassModal = openChangePassModal;

export async function initLibrary(): Promise<void> {
  loadPrefs();
  await ensureRuntimeConfig();
  initSupabaseClient();

  try {
    const r = await fetch("books.json");
    const data = (await r.json()) as { books?: BookItem[] };
    appState.books = data.books || [];
  } catch {
    $("libraryStatus").textContent = "Không tải được books.json (chạy: npm run dev)";
  }

  loadLocalUserBooks();
  await refreshAuthSession();
  initVisitAndPresence();
  syncRealtimePresence();
  updateLibraryHeaderCount();
  renderBookshelf();

  if (window.location.hash === "#admin" && isAdminUser()) {
    switchMainTab("admin");
  }
}

bindReaderEvents();
bindStep4Events();
void initLibrary();
