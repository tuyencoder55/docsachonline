// Mục đích: Bút viết tay trực tiếp lên trang sách 3D (hỗ trợ Apple Pencil / S-Pen cảm ứng lực, ngón tay & chuột), tẩy nét và đồng bộ Cloud.
import { $opt, appState, isApprovedUser, savePrefs, showSpineToast } from "./state";
import type { BookItem, InkColorKey, InkStroke } from "./types";

const CLOUD_INK_PREFIX = "__INK1__:";

const INK_PALETTE_LIGHT: Record<InkColorKey, string> = {
  "ink-brown": "#5c2d16",
  "ink-blue": "#1d4ed8",
  "ink-red": "#dc2626",
  "ink-black": "#1e293b"
};

const INK_PALETTE_NIGHT: Record<InkColorKey, string> = {
  "ink-brown": "#f0b27a",
  "ink-blue": "#7dd3fc",
  "ink-red": "#fda4af",
  "ink-black": "#f1ece1"
};

let onInkChangedCallback: (() => void) | null = null;

export function registerInkChangedCallback(cb: () => void): void {
  onInkChangedCallback = cb;
}

function getBookCloudKey(b: BookItem | null): string {
  if (!b) return "";
  if (b.isSupabaseBook && b.rawId) return `u:${b.rawId}`;
  if (String(b.id).startsWith("u:")) return String(b.id);
  return `lib:${b.id}`;
}

function cloudKeyToLocalId(bookKey: string): string {
  return bookKey.startsWith("lib:") ? bookKey.slice(4) : bookKey;
}

export function ensureInkMap(): Record<string, InkStroke[]> {
  if (!appState.prefs.inkStrokes || typeof appState.prefs.inkStrokes !== "object") {
    appState.prefs.inkStrokes = {};
  }
  return appState.prefs.inkStrokes;
}

export function getBookInkStrokes(bookId: string | number): InkStroke[] {
  const map = ensureInkMap();
  return map[String(bookId)] || [];
}

export function getPageInkStrokes(
  bookId: string | number,
  chapter: number,
  page: number
): InkStroke[] {
  return getBookInkStrokes(bookId).filter((s) => s.chapter === chapter && s.page === page);
}

export function resolveInkStrokeCssColor(colorKey: InkColorKey): string {
  const isNight = document.documentElement.getAttribute("data-paper") === "night";
  return isNight
    ? INK_PALETTE_NIGHT[colorKey] || INK_PALETTE_NIGHT["ink-brown"]
    : INK_PALETTE_LIGHT[colorKey] || INK_PALETTE_LIGHT["ink-brown"];
}

// Vẽ mượt 1 nét bút bằng đường cong bậc hai (Quadratic Bézier) kết hợp lực nhấn bút cảm ứng (pressure)
function drawSingleStroke(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  w: number,
  h: number
): void {
  const pts = stroke.pts;
  const n = Math.floor(pts.length / 3);
  if (n === 0) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = resolveInkStrokeCssColor(stroke.color);
  ctx.fillStyle = ctx.strokeStyle;

  if (n === 1) {
    const x = pts[0] * w;
    const y = pts[1] * h;
    const p = pts[2] || 0.5;
    const r = Math.max(0.8, stroke.width * (0.65 + p * 0.65) * 0.5);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Nếu lực nhấn thay đổi rõ rệt (Apple Pencil / S-Pen), vẽ từng phân đoạn mượt theo lực nhấn
  let minP = 1;
  let maxP = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i * 3 + 2];
    if (p < minP) minP = p;
    if (p > maxP) maxP = p;
  }
  const hasVariablePressure = maxP - minP > 0.12;

  if (!hasVariablePressure) {
    const avgP = (minP + maxP) * 0.5 || 0.5;
    ctx.lineWidth = stroke.width * (0.78 + avgP * 0.44);
    ctx.beginPath();
    ctx.moveTo(pts[0] * w, pts[1] * h);
    for (let i = 1; i < n - 1; i++) {
      const x1 = pts[i * 3] * w;
      const y1 = pts[i * 3 + 1] * h;
      const x2 = pts[(i + 1) * 3] * w;
      const y2 = pts[(i + 1) * 3 + 1] * h;
      ctx.quadraticCurveTo(x1, y1, (x1 + x2) * 0.5, (y1 + y2) * 0.5);
    }
    ctx.lineTo(pts[(n - 1) * 3] * w, pts[(n - 1) * 3 + 1] * h);
    ctx.stroke();
  } else {
    let prevMidX = pts[0] * w;
    let prevMidY = pts[1] * h;
    for (let i = 1; i < n; i++) {
      const x1 = pts[(i - 1) * 3] * w;
      const y1 = pts[(i - 1) * 3 + 1] * h;
      const x2 = pts[i * 3] * w;
      const y2 = pts[i * 3 + 1] * h;
      const p = pts[i * 3 + 2] || 0.5;
      const midX = i < n - 1 ? (x1 + x2) * 0.5 : x2;
      const midY = i < n - 1 ? (y1 + y2) * 0.5 : y2;

      ctx.lineWidth = Math.max(0.9, stroke.width * (0.55 + p * 0.85));
      ctx.beginPath();
      ctx.moveTo(prevMidX, prevMidY);
      ctx.quadraticCurveTo(x1, y1, midX, midY);
      ctx.stroke();

      prevMidX = midX;
      prevMidY = midY;
    }
  }

  ctx.restore();
}

// Vẽ toàn bộ nét bút viết tay của (chapter, pageIdx) lên một thẻ <canvas> trang sách
export function renderInkCanvasForPage(
  canvasId: string,
  chapter: number,
  pageIdx: number | null
): void {
  const canvas = document.getElementById(canvasId) as HTMLCanvasElement | null;
  if (!canvas) return;

  if (pageIdx !== null && pageIdx >= 0) {
    canvas.dataset.chapter = String(chapter);
    canvas.dataset.page = String(pageIdx);
  } else {
    delete canvas.dataset.chapter;
    delete canvas.dataset.page;
  }

  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(rect.width || canvas.parentElement?.clientWidth || 420));
  const cssH = Math.max(1, Math.round(rect.height || canvas.parentElement?.clientHeight || 580));
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  if (!appState.activeBook || pageIdx === null || pageIdx < 0) return;
  const strokes = getPageInkStrokes(appState.activeBook.id, chapter, pageIdx);
  for (const st of strokes) {
    drawSingleStroke(ctx, st, cssW, cssH);
  }
}

// Đồng bộ các trang viết tay lên bảng public.bookmarks của Supabase (gộp gọn theo từng trang)
export async function syncPageInkToSupabase(
  book: BookItem,
  chapter: number,
  page: number
): Promise<void> {
  if (!appState.sb || !appState.currentUser || !isApprovedUser()) return;
  const bKey = getBookCloudKey(book);
  if (!/^(lib:[0-9]+|u:[0-9a-f-]{36})$/.test(bKey)) return;

  const strokes = getPageInkStrokes(book.id, chapter, page);
  const pageTag = `${CLOUD_INK_PREFIX}${chapter}:${page}:`;

  // Tìm bản ghi cũ của trang này trên Supabase
  const { data: existingRows } = await appState.sb
    .from("bookmarks")
    .select("id, note")
    .eq("user_id", appState.currentUser.id)
    .eq("book_key", bKey)
    .eq("chapter", chapter);

  const matchedIds: number[] = [];
  if (Array.isArray(existingRows)) {
    for (const r of existingRows as Array<{ id: number; note?: string | null }>) {
      if (r.note && r.note.startsWith(pageTag)) matchedIds.push(r.id);
    }
  }

  if (!strokes.length) {
    if (matchedIds.length) {
      await appState.sb.from("bookmarks").delete().in("id", matchedIds);
    }
    return;
  }

  const payload = pageTag + JSON.stringify(strokes);
  if (matchedIds.length > 0) {
    await appState.sb
      .from("bookmarks")
      .update({ note: payload })
      .eq("id", matchedIds[0]);
    if (matchedIds.length > 1) {
      await appState.sb.from("bookmarks").delete().in("id", matchedIds.slice(1));
    }
  } else {
    await appState.sb.from("bookmarks").insert({
      user_id: appState.currentUser.id,
      book_key: bKey,
      chapter,
      note: payload
    });
  }
}

export async function loadInkStrokesFromSupabase(): Promise<void> {
  if (!appState.sb || !appState.currentUser || !isApprovedUser()) return;
  const { data, error } = await appState.sb
    .from("bookmarks")
    .select("book_key, chapter, note")
    .eq("user_id", appState.currentUser.id);

  if (error || !Array.isArray(data)) return;
  const map = ensureInkMap();
  let changed = false;

  for (const row of data as Array<{ book_key: string; chapter: number; note?: string | null }>) {
    if (!row.note || !row.note.startsWith(CLOUD_INK_PREFIX)) continue;
    const rest = row.note.slice(CLOUD_INK_PREFIX.length);
    const sep1 = rest.indexOf(":");
    const sep2 = sep1 >= 0 ? rest.indexOf(":", sep1 + 1) : -1;
    if (sep2 < 0) continue;
    try {
      const parsed = JSON.parse(rest.slice(sep2 + 1)) as InkStroke[];
      if (!Array.isArray(parsed)) continue;
      const localId = cloudKeyToLocalId(row.book_key);
      if (!map[localId]) map[localId] = [];
      const existingIds = new Set(map[localId].map((s) => s.id));
      for (const st of parsed) {
        if (st && st.id && Array.isArray(st.pts) && !existingIds.has(st.id)) {
          map[localId].push(st);
          existingIds.add(st.id);
          changed = true;
        }
      }
    } catch {
      // Bỏ qua dữ liệu lỗi
    }
  }

  if (changed) savePrefs();
}

export function undoLastInkStrokeOnCurrentSpread(): void {
  if (!appState.activeBook) return;
  const map = ensureInkMap();
  const key = String(appState.activeBook.id);
  const list = map[key] || [];
  const chap = appState.currentChapter;
  const visiblePages = new Set<number>([
    appState.currentPageIdx,
    appState.currentPageIdx + 1
  ]);

  let lastIdx = -1;
  let latestTime = -1;
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (s.chapter === chap && visiblePages.has(s.page) && s.createdAt >= latestTime) {
      latestTime = s.createdAt;
      lastIdx = i;
    }
  }

  if (lastIdx < 0) {
    showSpineToast("Chưa có nét viết tay nào trên trang hiện tại để hoàn tác.");
    return;
  }

  const [removed] = list.splice(lastIdx, 1);
  map[key] = list;
  savePrefs();
  void syncPageInkToSupabase(appState.activeBook, removed.chapter, removed.page);
  if (onInkChangedCallback) onInkChangedCallback();
}

export function clearPageInkStrokes(
  book: BookItem,
  chapter: number,
  page: number
): void {
  const map = ensureInkMap();
  const key = String(book.id);
  map[key] = (map[key] || []).filter((s) => !(s.chapter === chapter && s.page === page));
  savePrefs();
  void syncPageInkToSupabase(book, chapter, page);
  if (onInkChangedCallback) onInkChangedCallback();
}

// Kiểm tra đầu tẩy có chạm vào nét viết tay nào không (khoảng cách điểm)
function eraseStrokesAtPoint(
  book: BookItem,
  chapter: number,
  page: number,
  nx: number,
  ny: number,
  radiusNormX: number,
  radiusNormY: number
): boolean {
  const map = ensureInkMap();
  const key = String(book.id);
  const list = map[key] || [];
  let removedAny = false;

  const kept = list.filter((st) => {
    if (st.chapter !== chapter || st.page !== page) return true;
    const pts = st.pts;
    for (let i = 0; i <= pts.length - 3; i += 3) {
      const dx = (pts[i] - nx) / radiusNormX;
      const dy = (pts[i + 1] - ny) / radiusNormY;
      if (dx * dx + dy * dy <= 1) {
        removedAny = true;
        return false;
      }
    }
    return true;
  });

  if (removedAny) {
    map[key] = kept;
    savePrefs();
  }
  return removedAny;
}

// Gắn sự kiện viết tay cảm ứng (Pointer Events + Coalesced Events 120Hz + Palm Rejection cho iPad/Tablet)
export function bindInteractiveInkCanvas(canvasId: string): void {
  const canvas = document.getElementById(canvasId) as HTMLCanvasElement | null;
  if (!canvas) return;

  let activePointerId: number | null = null;
  let activePointerType = "";
  let currentStroke: InkStroke | null = null;
  let erasedPagesInDrag = new Set<string>();

  const getNormPoint = (
    ev: PointerEvent,
    rect: DOMRect
  ): { nx: number; ny: number; pressure: number } => {
    const nx = Math.min(1, Math.max(0, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.min(1, Math.max(0, (ev.clientY - rect.top) / Math.max(1, rect.height)));
    let p = ev.pressure;
    if (!p || p <= 0 || ev.pointerType === "mouse") p = 0.5;
    return {
      nx: Number(nx.toFixed(4)),
      ny: Number(ny.toFixed(4)),
      pressure: Number(Math.min(1, Math.max(0.1, p)).toFixed(3))
    };
  };

  canvas.addEventListener("pointerdown", (e) => {
    if (!appState.activeBook || !appState.penTrayOpen) return;
    const tool = appState.activeAnnotationTool;
    if (tool !== "pen" && tool !== "eraser") return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;

    // Chống tì tay (Palm Rejection): nếu đang viết bằng Apple Pencil / S-Pen thì bỏ qua chạm bàn tay
    if (activePointerId !== null) {
      if (activePointerType === "pen" && e.pointerType === "touch") {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Nếu ngón tay chạm trước nhưng ngay sau đó đầu bút cảm ứng hạ xuống -> ưu tiên đầu bút
      if (activePointerType === "touch" && e.pointerType === "pen") {
        currentStroke = null;
      } else {
        return;
      }
    }

    const chap = Number(canvas.dataset.chapter || "0");
    const page = Number(canvas.dataset.page ?? "-1");
    if (chap <= 0 || page < 0) return;

    e.preventDefault();
    e.stopPropagation();

    activePointerId = e.pointerId;
    activePointerType = e.pointerType || "mouse";
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Bỏ qua nếu trình duyệt không hỗ trợ capture
    }

    const rect = canvas.getBoundingClientRect();
    const pt = getNormPoint(e, rect);

    if (tool === "eraser") {
      erasedPagesInDrag = new Set();
      const rx = 18 / Math.max(100, rect.width);
      const ry = 18 / Math.max(100, rect.height);
      if (eraseStrokesAtPoint(appState.activeBook, chap, page, pt.nx, pt.ny, rx, ry)) {
        erasedPagesInDrag.add(`${chap}:${page}`);
        renderInkCanvasForPage(canvasId, chap, page);
      } else {
        // Nếu không chạm nét mực viết tay, kiểm tra xem bên dưới có vệt tô Highlight văn bản không để xóa luôn
        canvas.style.pointerEvents = "none";
        const elBelow = document.elementFromPoint(e.clientX, e.clientY);
        canvas.style.pointerEvents = "";
        const markEl = elBelow instanceof HTMLElement ? elBelow.closest(".hl-mark") : null;
        if (markEl instanceof HTMLElement) {
          markEl.click();
        }
      }
      return;
    }

    currentStroke = {
      id: "ink-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
      chapter: chap,
      page,
      color: appState.activeInkColor || "ink-brown",
      width: appState.activeInkWidth || 2.4,
      pts: [pt.nx, pt.ny, pt.pressure],
      createdAt: Date.now()
    };

    renderInkCanvasForPage(canvasId, chap, page);
    const ctx = canvas.getContext("2d");
    if (ctx) drawSingleStroke(ctx, currentStroke, rect.width, rect.height);
  });

  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId !== activePointerId || !appState.activeBook) return;
    const chap = Number(canvas.dataset.chapter || "0");
    const page = Number(canvas.dataset.page ?? "-1");
    if (chap <= 0 || page < 0) return;

    e.preventDefault();
    e.stopPropagation();

    const rect = canvas.getBoundingClientRect();

    if (appState.activeAnnotationTool === "eraser") {
      const rx = 18 / Math.max(100, rect.width);
      const ry = 18 / Math.max(100, rect.height);
      const pt = getNormPoint(e, rect);
      if (eraseStrokesAtPoint(appState.activeBook, chap, page, pt.nx, pt.ny, rx, ry)) {
        erasedPagesInDrag.add(`${chap}:${page}`);
        renderInkCanvasForPage(canvasId, chap, page);
      }
      return;
    }

    if (!currentStroke) return;

    // Đọc toàn bộ điểm lấy mẫu tần số cao (120Hz/240Hz trên iPad Apple Pencil & Samsung S-Pen)
    const events =
      typeof e.getCoalescedEvents === "function" && e.getCoalescedEvents().length > 0
        ? e.getCoalescedEvents()
        : [e];

    let added = false;
    for (const ev of events) {
      const pt = getNormPoint(ev, rect);
      const len = currentStroke.pts.length;
      const lastX = currentStroke.pts[len - 3];
      const lastY = currentStroke.pts[len - 2];
      const dist = Math.hypot(pt.nx - lastX, pt.ny - lastY);
      if (dist >= 0.0016) {
        currentStroke.pts.push(pt.nx, pt.ny, pt.pressure);
        added = true;
      }
    }

    if (added) {
      renderInkCanvasForPage(canvasId, chap, page);
      const ctx = canvas.getContext("2d");
      if (ctx) drawSingleStroke(ctx, currentStroke, rect.width, rect.height);
    }
  });

  const finishStroke = (e: PointerEvent): void => {
    if (e.pointerId !== activePointerId) return;
    e.preventDefault();
    e.stopPropagation();

    try {
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Bỏ qua
    }

    if (appState.activeBook && appState.activeAnnotationTool === "eraser") {
      erasedPagesInDrag.forEach((token) => {
        const [cStr, pStr] = token.split(":");
        void syncPageInkToSupabase(appState.activeBook!, Number(cStr), Number(pStr));
      });
      if (erasedPagesInDrag.size > 0 && onInkChangedCallback) {
        onInkChangedCallback();
      }
      erasedPagesInDrag.clear();
    } else if (appState.activeBook && currentStroke && currentStroke.pts.length >= 3) {
      const map = ensureInkMap();
      const key = String(appState.activeBook.id);
      if (!map[key]) map[key] = [];
      map[key].push(currentStroke);
      savePrefs();
      void syncPageInkToSupabase(
        appState.activeBook,
        currentStroke.chapter,
        currentStroke.page
      );
      if (onInkChangedCallback) onInkChangedCallback();
    }

    currentStroke = null;
    activePointerId = null;
    activePointerType = "";
  };

  canvas.addEventListener("pointerup", finishStroke);
  canvas.addEventListener("pointercancel", finishStroke);
}

// Đếm số nhóm trang có viết tay trong cuốn sách để hiển thị trong Sổ tay & Huy hiệu
export function getBookInkPageGroups(
  bookId: string | number
): Array<{ chapter: number; page: number; strokeCount: number; latestAt: number }> {
  const strokes = getBookInkStrokes(bookId);
  const groups = new Map<
    string,
    { chapter: number; page: number; strokeCount: number; latestAt: number }
  >();

  for (const st of strokes) {
    const k = `${st.chapter}:${st.page}`;
    const g = groups.get(k);
    if (g) {
      g.strokeCount += 1;
      g.latestAt = Math.max(g.latestAt, st.createdAt || 0);
    } else {
      groups.set(k, {
        chapter: st.chapter,
        page: st.page,
        strokeCount: 1,
        latestAt: st.createdAt || 0
      });
    }
  }

  return Array.from(groups.values()).sort(
    (a, b) => a.chapter - b.chapter || a.page - b.page
  );
}
