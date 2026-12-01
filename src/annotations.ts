// Mục đích: Bộ Cọ Highlight 4 màu & Bút Viết Tay / Ghi chú dưới chân quyển sách, vẽ trên trang 3D và đồng bộ Supabase.
import {
  clearPageInkStrokes,
  getBookInkPageGroups,
  loadInkStrokesFromSupabase,
  registerInkChangedCallback,
  undoLastInkStrokeOnCurrentSpread
} from "./ink";
import {
  $,
  $opt,
  appState,
  isApprovedUser,
  savePrefs,
  showSpineToast
} from "./state";
import type {
  AnnotationEntry,
  AnnotationTool,
  BookItem,
  HighlightColor,
  InkColorKey
} from "./types";

const CLOUD_ANN_PREFIX = "__ANN1__:";

let rerenderReaderCallback: (() => void) | null = null;
let jumpToAnnotationCallback: ((chapter: number, charOffset: number) => void) | null = null;
let jumpToChapterPageCallback: ((chapter: number, page: number) => void) | null = null;
let openNotesDrawerCallback: (() => void) | null = null;
let ensureFlipModeForPenCallback: (() => void) | null = null;

export function registerAnnotationCallbacks(cbs: {
  rerenderReader: () => void;
  jumpToOffset: (chapter: number, charOffset: number) => void;
  jumpToPage: (chapter: number, page: number) => void;
  openNotesDrawer: () => void;
  ensureFlipModeForPen: () => void;
}): void {
  rerenderReaderCallback = cbs.rerenderReader;
  jumpToAnnotationCallback = cbs.jumpToOffset;
  jumpToChapterPageCallback = cbs.jumpToPage;
  openNotesDrawerCallback = cbs.openNotesDrawer;
  ensureFlipModeForPenCallback = cbs.ensureFlipModeForPen;
}

export function getBookKeyForCloud(b: BookItem | null): string {
  if (!b) return "";
  if (b.isSupabaseBook && b.rawId) return `u:${b.rawId}`;
  if (String(b.id).startsWith("u:")) return String(b.id);
  return `lib:${b.id}`;
}

function cloudKeyToLocalBookId(bookKey: string): string {
  return bookKey.startsWith("lib:") ? bookKey.slice(4) : bookKey;
}

export function ensureAnnotationsMap(): Record<string, AnnotationEntry[]> {
  if (!appState.prefs.annotations || typeof appState.prefs.annotations !== "object") {
    appState.prefs.annotations = {};
  }
  return appState.prefs.annotations;
}

export function getBookAnnotations(bookId: string | number): AnnotationEntry[] {
  const map = ensureAnnotationsMap();
  const list = map[String(bookId)] || [];
  return [...list].sort((a, b) => a.chapter - b.chapter || a.start - b.start);
}

export function getChapterAnnotations(
  bookId: string | number,
  chapter: number
): AnnotationEntry[] {
  return getBookAnnotations(bookId).filter((a) => a.chapter === chapter);
}

export function getTotalAnnotationsCount(): number {
  const map = ensureAnnotationsMap();
  return Object.values(map).reduce(
    (acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0),
    0
  );
}

export function updateAnnotationCountersUI(): void {
  const list = appState.activeBook ? getBookAnnotations(appState.activeBook.id) : [];
  const inkGroups = appState.activeBook ? getBookInkPageGroups(appState.activeBook.id) : [];
  const cnt = list.length + inkGroups.length;

  const noteTabCnt = $opt("noteCount");
  if (noteTabCnt) noteTabCnt.textContent = String(cnt);

  const trayCnt = $opt("penTrayCountBadge");
  if (trayCnt) {
    trayCnt.textContent = String(cnt);
    trayCnt.style.display = cnt > 0 ? "inline-flex" : "none";
  }

  const notebookCnt = $opt("btnTrayNotebookCount");
  if (notebookCnt) notebookCnt.textContent = cnt > 0 ? `(${cnt})` : "";
}

// Đồng bộ Highlight, Note & Nét bút viết tay từ bảng public.bookmarks của Supabase về máy
export async function syncAnnotationsFromSupabase(): Promise<void> {
  await loadInkStrokesFromSupabase();
  if (!appState.sb || !appState.currentUser || !isApprovedUser()) return;
  const { data, error } = await appState.sb
    .from("bookmarks")
    .select("id, book_key, chapter, note")
    .eq("user_id", appState.currentUser.id);

  if (error || !Array.isArray(data)) return;

  const map = ensureAnnotationsMap();
  let changed = false;

  for (const row of data as Array<{
    id: number;
    book_key: string;
    chapter: number;
    note?: string | null;
  }>) {
    if (!row.note || !row.note.startsWith(CLOUD_ANN_PREFIX)) continue;
    try {
      const parsed = JSON.parse(row.note.slice(CLOUD_ANN_PREFIX.length)) as AnnotationEntry;
      if (!parsed || !parsed.id || typeof parsed.start !== "number") continue;
      parsed.cloudId = row.id;
      parsed.chapter = row.chapter || parsed.chapter || 1;

      const localBookId = cloudKeyToLocalBookId(row.book_key);
      if (!map[localBookId]) map[localBookId] = [];
      const existingIdx = map[localBookId].findIndex((x) => x.id === parsed.id);
      if (existingIdx >= 0) {
        map[localBookId][existingIdx] = Object.assign(map[localBookId][existingIdx], parsed);
      } else {
        map[localBookId].push(parsed);
        changed = true;
      }
    } catch {
      // Bỏ qua bản ghi cũ không đúng định dạng
    }
  }

  if (changed) savePrefs();
  updateAnnotationCountersUI();
}

async function upsertAnnotationCloud(book: BookItem, ann: AnnotationEntry): Promise<void> {
  if (!appState.sb || !appState.currentUser || !isApprovedUser()) return;
  const bKey = getBookKeyForCloud(book);
  if (!/^(lib:[0-9]+|u:[0-9a-f-]{36})$/.test(bKey)) return;

  const payloadStr =
    CLOUD_ANN_PREFIX +
    JSON.stringify({
      id: ann.id,
      chapter: ann.chapter,
      start: ann.start,
      end: ann.end,
      quote: ann.quote,
      note: ann.note,
      color: ann.color,
      createdAt: ann.createdAt
    });

  if (ann.cloudId) {
    await appState.sb
      .from("bookmarks")
      .update({ chapter: ann.chapter, note: payloadStr })
      .eq("id", ann.cloudId);
  } else {
    const { data } = await appState.sb
      .from("bookmarks")
      .insert({
        user_id: appState.currentUser.id,
        book_key: bKey,
        chapter: ann.chapter,
        note: payloadStr
      })
      .select("id")
      .maybeSingle();
    if (data && typeof data.id === "number") {
      ann.cloudId = data.id;
      savePrefs();
    }
  }
}

async function deleteAnnotationCloud(ann: AnnotationEntry): Promise<void> {
  if (!appState.sb || !appState.currentUser || !isApprovedUser()) return;
  if (ann.cloudId) {
    await appState.sb.from("bookmarks").delete().eq("id", ann.cloudId);
  }
}

export function saveOrMergeAnnotation(
  book: BookItem,
  draft: {
    id?: string;
    chapter: number;
    start: number;
    end: number;
    quote: string;
    note: string;
    color: HighlightColor;
  }
): AnnotationEntry {
  const map = ensureAnnotationsMap();
  const key = String(book.id);
  const list = map[key] ? [...map[key]] : [];

  if (draft.id) {
    const idx = list.findIndex((x) => x.id === draft.id);
    if (idx >= 0) {
      list[idx] = {
        ...list[idx],
        note: draft.note,
        color: draft.color
      };
      map[key] = list;
      savePrefs();
      updateAnnotationCountersUI();
      void upsertAnnotationCloud(book, list[idx]);
      return list[idx];
    }
  }

  // Nếu bôi đè lên vùng highlight cùng chương chưa có note riêng, gộp gọn thành 1 vùng
  let mergedStart = draft.start;
  let mergedEnd = draft.end;
  let preservedNote = draft.note;
  const kept: AnnotationEntry[] = [];

  for (const existing of list) {
    const overlaps =
      existing.chapter === draft.chapter &&
      existing.end > mergedStart &&
      existing.start < mergedEnd;
    if (overlaps) {
      mergedStart = Math.min(mergedStart, existing.start);
      mergedEnd = Math.max(mergedEnd, existing.end);
      if (!preservedNote && existing.note) preservedNote = existing.note;
      void deleteAnnotationCloud(existing);
    } else {
      kept.push(existing);
    }
  }

  const rawChap = appState.activeTexts[String(draft.chapter)] || "";
  const canonicalParas = rawChap
    .split("\n\n")
    .map((p) => p.trim())
    .filter(Boolean)
    .join("\n\n");
  const fullQuote = canonicalParas
    .slice(mergedStart, mergedEnd)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);

  const created: AnnotationEntry = {
    id: "ann-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
    chapter: draft.chapter,
    start: mergedStart,
    end: mergedEnd,
    quote: fullQuote || draft.quote.slice(0, 600),
    note: preservedNote,
    color: draft.color,
    createdAt: Date.now()
  };

  kept.push(created);
  map[key] = kept;
  savePrefs();
  updateAnnotationCountersUI();
  void upsertAnnotationCloud(book, created);
  return created;
}

export function deleteAnnotationById(book: BookItem, annId: string): void {
  const map = ensureAnnotationsMap();
  const key = String(book.id);
  const list = map[key] || [];
  const target = list.find((x) => x.id === annId);
  if (!target) return;
  map[key] = list.filter((x) => x.id !== annId);
  savePrefs();
  updateAnnotationCountersUI();
  void deleteAnnotationCloud(target);
}

// Vẽ đoạn văn kèm các vùng Highlight & biểu tượng Note bằng DOM thuần (createTextNode, an toàn tuyệt đối XSS)
export function renderParagraphWithAnnotations(
  pEl: HTMLElement,
  text: string,
  charStart: number | undefined,
  charEnd: number | undefined,
  chapterAnns: AnnotationEntry[]
): void {
  pEl.textContent = "";
  if (typeof charStart !== "number" || typeof charEnd !== "number" || charStart < 0) {
    pEl.textContent = text;
    return;
  }

  pEl.dataset.charStart = String(charStart);
  pEl.dataset.charEnd = String(charEnd);

  const overlapping = chapterAnns.filter((a) => a.end > charStart && a.start < charEnd);
  if (!overlapping.length) {
    pEl.textContent = text;
    return;
  }

  overlapping.sort((a, b) => a.start - b.start);
  let cursor = 0;
  const len = text.length;

  for (const ann of overlapping) {
    const relStart = Math.max(cursor, ann.start - charStart);
    const relEnd = Math.min(len, ann.end - charStart);
    if (relEnd <= relStart) continue;

    if (relStart > cursor) {
      pEl.append(document.createTextNode(text.slice(cursor, relStart)));
    }

    const mark = document.createElement("mark");
    mark.className = `hl-mark hl-${ann.color}${ann.note ? " has-note" : ""}`;
    mark.dataset.annId = ann.id;
    mark.title = ann.note
      ? `📝 Ghi chú: ${ann.note} (Bấm để xem / sửa)`
      : "Bấm để thêm ghi chú, đổi màu cọ hoặc xóa";
    mark.append(document.createTextNode(text.slice(relStart, relEnd)));

    // Hiển thị huy hiệu 📝 ở cuối vùng đánh dấu nếu có lời ghi chú
    if (ann.note && charStart + relEnd >= ann.end) {
      const tag = document.createElement("span");
      tag.className = "hl-note-inline-icon";
      tag.textContent = "📝";
      mark.append(tag);
    }

    mark.addEventListener("pointerdown", (ev) => {
      ev.stopPropagation();
    });
    mark.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (!appState.activeBook) return;
      if (appState.activeAnnotationTool === "eraser") {
        deleteAnnotationById(appState.activeBook, ann.id);
        showSpineToast("🧽 Đã xóa vùng tô sáng.");
        if (rerenderReaderCallback) rerenderReaderCallback();
        return;
      }
      openNoteEditorForExisting(ann);
    });

    pEl.append(mark);
    cursor = relEnd;
  }

  if (cursor < len) {
    pEl.append(document.createTextNode(text.slice(cursor)));
  }
}

// Tính vị trí ký tự chính xác bên trong thẻ <p data-char-start="..."> (bỏ qua ký hiệu 📝 gắn thêm)
function getOffsetInsideParagraph(
  pEl: HTMLElement,
  targetContainer: Node,
  targetOffset: number
): number {
  let count = 0;
  let done = false;

  function walk(node: Node): void {
    if (done) return;
    if (node instanceof HTMLElement && node.classList.contains("hl-note-inline-icon")) {
      if (node === targetContainer || node.contains(targetContainer)) {
        done = true;
      }
      return;
    }
    if (node === targetContainer) {
      if (node.nodeType === Node.TEXT_NODE) {
        count += targetOffset;
      } else {
        for (let i = 0; i < targetOffset && i < node.childNodes.length; i++) {
          walk(node.childNodes[i]);
        }
      }
      done = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      count += (node.nodeValue || "").length;
      return;
    }
    for (let i = 0; i < node.childNodes.length; i++) {
      walk(node.childNodes[i]);
      if (done) return;
    }
  }

  walk(pEl);
  return count;
}

function findParentAnnotatedParagraph(node: Node | null): HTMLElement | null {
  let cur: Node | null = node;
  while (cur && cur !== document.body) {
    if (
      cur instanceof HTMLElement &&
      cur.tagName === "P" &&
      cur.dataset.charStart !== undefined
    ) {
      return cur;
    }
    cur = cur.parentNode;
  }
  return null;
}

function extractSelectionOffsets(): {
  start: number;
  end: number;
  quote: string;
} | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);

  const startP = findParentAnnotatedParagraph(range.startContainer);
  const endP = findParentAnnotatedParagraph(range.endContainer);
  if (!startP || !endP) return null;

  // Đảm bảo cả đầu và cuối vùng bôi đen nằm trong cùng 1 khung trang giấy
  if (startP.parentElement !== endP.parentElement) return null;

  const p1Base = Number(startP.dataset.charStart || "0");
  const p2Base = Number(endP.dataset.charStart || "0");
  const rawStart = p1Base + getOffsetInsideParagraph(startP, range.startContainer, range.startOffset);
  const rawEnd = p2Base + getOffsetInsideParagraph(endP, range.endContainer, range.endOffset);

  let start = Math.min(rawStart, rawEnd);
  let end = Math.max(rawStart, rawEnd);
  if (end - start < 1) return null;

  const rawChap = appState.activeTexts[String(appState.currentChapter)] || "";
  const canonical = rawChap
    .split("\n\n")
    .map((p) => p.trim())
    .filter(Boolean)
    .join("\n\n");

  while (start < end && /\s/.test(canonical[start] || "")) start++;
  while (end > start && /\s/.test(canonical[end - 1] || "")) end--;
  if (end <= start) return null;

  const quote = canonical.slice(start, end).replace(/\s+/g, " ").trim();
  if (!quote) return null;
  return { start, end, quote };
}

// ================= KHAY BỘ CỌ & BÚT DƯỚI CHÂN SÁCH =================
export function setPenTrayOpen(open: boolean): void {
  appState.penTrayOpen = open;
  if (!open) {
    appState.activeAnnotationTool = null;
  } else if (!appState.activeAnnotationTool) {
    // Mặc định mở khay là cầm sẵn Bút Note để người dùng có bút cảm ứng viết ngay hoặc chọn Cọ tô
    appState.activeAnnotationTool = "pen";
    if (appState.prefs.scrollMode && ensureFlipModeForPenCallback) {
      ensureFlipModeForPenCallback();
    }
  }
  syncPenTrayUI();
}

export function setAnnotationTool(tool: AnnotationTool): void {
  appState.activeAnnotationTool = appState.activeAnnotationTool === tool ? null : tool;
  if (appState.activeAnnotationTool) appState.penTrayOpen = true;

  if (appState.activeAnnotationTool === "pen" && appState.prefs.scrollMode && ensureFlipModeForPenCallback) {
    ensureFlipModeForPenCallback();
  }

  syncPenTrayUI();

  if (appState.activeAnnotationTool === "pen") {
    showSpineToast("✒️ Đã cầm Bút Note — viết tay trực tiếp lên mặt trang sách bằng bút cảm ứng, ngón tay hoặc chuột!");
  } else if (appState.activeAnnotationTool === "highlight") {
    showSpineToast("🖌 Đã cầm Cọ tô sáng — quét chọn dòng chữ văn bản trên trang để tô màu!");
  } else if (appState.activeAnnotationTool === "textnote") {
    showSpineToast("📝 Quét chọn câu văn để gắn ghi chú (hoặc bấm lại nút '📝 Gõ Note' để ghi nhanh)!");
  } else if (appState.activeAnnotationTool === "eraser") {
    showSpineToast("🧽 Đã cầm Tẩy — lướt qua nét chữ viết tay hoặc bấm vào vết highlight để xóa.");
  }
}

export function setHighlightColor(color: HighlightColor): void {
  appState.activeHighlightColor = color;
  if (
    !appState.activeAnnotationTool ||
    appState.activeAnnotationTool === "eraser" ||
    appState.activeAnnotationTool === "pen"
  ) {
    appState.activeAnnotationTool = "highlight";
  }
  syncPenTrayUI();
}

export function setInkPenColor(color: InkColorKey): void {
  appState.activeInkColor = color;
  appState.activeAnnotationTool = "pen";
  syncPenTrayUI();
}

export function setInkPenWidth(width: number): void {
  appState.activeInkWidth = width;
  appState.activeAnnotationTool = "pen";
  syncPenTrayUI();
}

export function syncPenTrayUI(): void {
  const readerEl = $opt("readerView");
  const trayCollapsed = $opt("penTrayCollapsedBtn");
  const trayPanel = $opt("penBrushTrayPanel");
  const tool = appState.penTrayOpen ? appState.activeAnnotationTool : null;
  const isTextSelecting = tool === "highlight" || tool === "textnote";
  const isPenDrawing = tool === "pen";
  const isErasing = tool === "eraser";

  if (readerEl) {
    readerEl.classList.toggle("annotating-mode", isTextSelecting);
    readerEl.classList.toggle("pen-drawing-mode", isPenDrawing);
    readerEl.classList.toggle("eraser-mode", isErasing);
  }
  if (trayCollapsed) {
    trayCollapsed.style.display = appState.penTrayOpen ? "none" : "inline-flex";
  }
  if (trayPanel) {
    trayPanel.classList.toggle("open", appState.penTrayOpen);
  }

  $opt("btnToolPenNote")?.classList.toggle("active", tool === "pen");
  $opt("btnToolBrush")?.classList.toggle("active", tool === "highlight");
  $opt("btnToolTextNote")?.classList.toggle("active", tool === "textnote");
  $opt("btnToolEraser")?.classList.toggle("active", tool === "eraser");

  const penSub = $opt("penInkSubTools");
  const hlSub = $opt("highlightSubTools");
  if (penSub) penSub.style.display = tool === "pen" ? "inline-flex" : "none";
  if (hlSub) hlSub.style.display = tool !== "pen" ? "inline-flex" : "none";

  document.querySelectorAll("[data-hl-color]").forEach((sw) => {
    sw.classList.toggle(
      "active",
      sw.getAttribute("data-hl-color") === appState.activeHighlightColor
    );
  });

  document.querySelectorAll("[data-ink-color]").forEach((sw) => {
    sw.classList.toggle(
      "active",
      sw.getAttribute("data-ink-color") === appState.activeInkColor
    );
  });

  document.querySelectorAll("[data-ink-width]").forEach((nb) => {
    const w = Number(nb.getAttribute("data-ink-width") || "2.4");
    nb.classList.toggle("active", Math.abs(w - (appState.activeInkWidth || 2.4)) < 0.2);
  });

  const hintEl = $opt("penTrayStatusHint");
  if (hintEl) {
    if (tool === "pen") {
      hintEl.textContent = "Đặt bút / tay viết trực tiếp lên trang giấy";
    } else if (tool === "highlight") {
      hintEl.textContent = "Quét chọn chữ văn bản để tô sáng";
    } else if (tool === "textnote") {
      hintEl.textContent = "Quét chọn chữ để gõ ghi chú";
    } else if (tool === "eraser") {
      hintEl.textContent = "Lướt tẩy qua nét viết hoặc vết tô để xóa";
    } else {
      hintEl.textContent = "Chọn Bút viết tay hoặc Cọ tô sáng";
    }
  }

  updateAnnotationCountersUI();
}

// ================= HỘP VIẾT & XEM GHI CHÚ (STICKY NOTE MODAL) =================
let modalSelectedColor: HighlightColor = "yellow";

function syncModalColorSwatches(): void {
  document.querySelectorAll("[data-modal-hl-color]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-modal-hl-color") === modalSelectedColor);
  });
}

export function openNoteEditorForDraft(draft: {
  chapter: number;
  start: number;
  end: number;
  quote: string;
}): void {
  appState.editingAnnotationId = null;
  appState.pendingAnnotationDraft = draft;
  modalSelectedColor = appState.activeHighlightColor || "yellow";

  $("noteModalTitle").textContent = "✒️ Thêm ghi chú & Tô sáng";
  $("noteModalQuote").textContent = `“${draft.quote.slice(0, 260)}${draft.quote.length > 260 ? "…" : ""}”`;
  const area = document.getElementById("noteModalTextarea") as HTMLTextAreaElement;
  area.value = "";
  const delBtn = $opt("btnDeleteAnnotationModal");
  if (delBtn) delBtn.style.display = "none";

  syncModalColorSwatches();
  $("noteModalBackdrop").classList.add("open");
  setTimeout(() => area.focus(), 60);
}

export function openNoteEditorForExisting(ann: AnnotationEntry): void {
  appState.editingAnnotationId = ann.id;
  appState.pendingAnnotationDraft = {
    chapter: ann.chapter,
    start: ann.start,
    end: ann.end,
    quote: ann.quote
  };
  modalSelectedColor = ann.color || "yellow";

  $("noteModalTitle").textContent = ann.note
    ? "📝 Xem & Sửa ghi chú"
    : "🖌 Tuỳ chỉnh vùng tô sáng";
  $("noteModalQuote").textContent = `“${ann.quote.slice(0, 260)}${ann.quote.length > 260 ? "…" : ""}”`;
  const area = document.getElementById("noteModalTextarea") as HTMLTextAreaElement;
  area.value = ann.note || "";
  const delBtn = $opt("btnDeleteAnnotationModal");
  if (delBtn) delBtn.style.display = "inline-flex";

  syncModalColorSwatches();
  $("noteModalBackdrop").classList.add("open");
  setTimeout(() => area.focus(), 60);
}

export function closeNoteEditorModal(): void {
  $("noteModalBackdrop").classList.remove("open");
  appState.editingAnnotationId = null;
  appState.pendingAnnotationDraft = null;
}

function submitNoteEditorModal(e: Event): void {
  e.preventDefault();
  if (!appState.activeBook || !appState.pendingAnnotationDraft) return;
  const area = document.getElementById("noteModalTextarea") as HTMLTextAreaElement;
  const noteText = (area.value || "").trim();

  saveOrMergeAnnotation(appState.activeBook, {
    id: appState.editingAnnotationId || undefined,
    chapter: appState.pendingAnnotationDraft.chapter,
    start: appState.pendingAnnotationDraft.start,
    end: appState.pendingAnnotationDraft.end,
    quote: appState.pendingAnnotationDraft.quote,
    note: noteText,
    color: modalSelectedColor
  });

  appState.activeHighlightColor = modalSelectedColor;
  closeNoteEditorModal();
  syncPenTrayUI();
  if (rerenderReaderCallback) rerenderReaderCallback();
  showSpineToast(noteText ? "📝 Đã lưu ghi chú vào trang sách!" : "🖌 Đã lưu vùng tô sáng!");
}

// Tạo nhanh ghi chú gắn vào đầu trang hiện tại khi người dùng bấm "+ Note nhanh" mà chưa bôi đen
export function triggerQuickPageNote(): void {
  if (!appState.activeBook) return;
  const curBlocks = appState.chapterPages[appState.currentPageIdx] || [];
  const firstPara = curBlocks.find(
    (b) => b.type === "p" && typeof b.charStart === "number" && b.charStart >= 0
  );
  if (!firstPara || typeof firstPara.charStart !== "number") {
    showSpineToast("Hãy quét chọn một câu trên trang sách để gắn ghi chú.");
    return;
  }
  const firstSentence = (firstPara.text.split(/(?<=[.!?…])\s+/)[0] || firstPara.text).slice(0, 120);
  openNoteEditorForDraft({
    chapter: appState.currentChapter,
    start: firstPara.charStart,
    end: firstPara.charStart + firstSentence.length,
    quote: firstSentence
  });
}

// ================= VẼ DANH SÁCH GHI CHÚ & HIGHLIGHT TRONG NGĂN KÉO (DRAWER) =================
export function renderNotesDrawerList(container: HTMLElement): void {
  container.textContent = "";
  if (!appState.activeBook) return;
  const list = getBookAnnotations(appState.activeBook.id);
  const inkGroups = getBookInkPageGroups(appState.activeBook.id);

  if (!list.length && !inkGroups.length) {
    const empty = document.createElement("p");
    empty.style.padding = "16px";
    empty.style.color = "var(--fg-muted)";
    empty.style.lineHeight = "1.6";
    empty.textContent =
      "Chưa có nét viết tay hay đoạn tô sáng nào. Hãy bấm vào '🖌 Bộ Cọ & Bút viết Note' dưới chân sách để cầm bút viết trực tiếp lên trang giấy hoặc tô màu câu tâm đắc nhé!";
    container.append(empty);
    return;
  }

  // Hiển thị các trang có chữ viết tay bằng bút
  inkGroups.forEach((grp) => {
    const item = document.createElement("div");
    item.className = "drawer-ann-card ann-border-yellow";

    const head = document.createElement("div");
    head.className = "drawer-ann-head";

    const chapLbl = document.createElement("span");
    chapLbl.className = "drawer-ann-chap";
    const cTitle = appState.activeTitles[String(grp.chapter)] || `Chương ${grp.chapter}`;
    chapLbl.textContent = `✒️ Viết tay · ${cTitle}`;

    const btnDel = document.createElement("button");
    btnDel.type = "button";
    btnDel.className = "drawer-ann-mini-btn";
    btnDel.textContent = "✕";
    btnDel.title = "Xóa toàn bộ nét viết tay trên trang này";
    btnDel.onclick = (ev) => {
      ev.stopPropagation();
      if (!appState.activeBook) return;
      if (window.confirm(`Xóa toàn bộ nét bút viết tay ở Trang ${grp.page + 1} (${cTitle})?`)) {
        clearPageInkStrokes(appState.activeBook, grp.chapter, grp.page);
        renderNotesDrawerList(container);
      }
    };

    head.append(chapLbl, btnDel);

    const desc = document.createElement("div");
    desc.className = "drawer-ann-quote";
    desc.textContent = `Trang ${grp.page + 1} — ${grp.strokeCount} nét bút viết tay trên giấy`;

    item.append(head, desc);
    item.onclick = () => {
      if (jumpToChapterPageCallback) {
        jumpToChapterPageCallback(grp.chapter, grp.page);
      }
    };
    container.append(item);
  });

  list.forEach((ann) => {
    const item = document.createElement("div");
    item.className = `drawer-ann-card ann-border-${ann.color}`;

    const head = document.createElement("div");
    head.className = "drawer-ann-head";

    const chapLbl = document.createElement("span");
    chapLbl.className = "drawer-ann-chap";
    const cTitle =
      appState.activeTitles[String(ann.chapter)] || `Chương ${ann.chapter}`;
    chapLbl.textContent = cTitle;

    const actions = document.createElement("div");
    actions.style.display = "flex";
    actions.style.gap = "4px";

    const btnEdit = document.createElement("button");
    btnEdit.type = "button";
    btnEdit.className = "drawer-ann-mini-btn";
    btnEdit.textContent = "✎";
    btnEdit.title = "Sửa ghi chú";
    btnEdit.onclick = (ev) => {
      ev.stopPropagation();
      openNoteEditorForExisting(ann);
    };

    const btnDel = document.createElement("button");
    btnDel.type = "button";
    btnDel.className = "drawer-ann-mini-btn";
    btnDel.textContent = "✕";
    btnDel.title = "Xóa";
    btnDel.onclick = (ev) => {
      ev.stopPropagation();
      if (!appState.activeBook) return;
      deleteAnnotationById(appState.activeBook, ann.id);
      if (rerenderReaderCallback) rerenderReaderCallback();
      renderNotesDrawerList(container);
    };

    actions.append(btnEdit, btnDel);
    head.append(chapLbl, actions);

    const quoteEl = document.createElement("div");
    quoteEl.className = "drawer-ann-quote";
    quoteEl.textContent = `“${ann.quote}”`;

    item.append(head, quoteEl);

    if (ann.note) {
      const noteEl = document.createElement("div");
      noteEl.className = "drawer-ann-note";
      noteEl.textContent = `📝 ${ann.note}`;
      item.append(noteEl);
    }

    item.onclick = () => {
      if (jumpToAnnotationCallback) {
        jumpToAnnotationCallback(ann.chapter, ann.start);
      }
    };

    container.append(item);
  });
}

// ================= GẮN SỰ KIỆN BỘ CỌ & BÚT =================
export function bindAnnotationEvents(): void {
  const btnOpenTray = $opt("penTrayCollapsedBtn");
  if (btnOpenTray) {
    btnOpenTray.onclick = () => setPenTrayOpen(true);
  }

  const btnCloseTray = $opt("btnClosePenTray");
  if (btnCloseTray) {
    btnCloseTray.onclick = () => setPenTrayOpen(false);
  }

  const btnBrush = $opt("btnToolBrush");
  if (btnBrush) {
    btnBrush.onclick = () => setAnnotationTool("highlight");
  }

  const btnPen = $opt("btnToolPenNote");
  if (btnPen) {
    btnPen.onclick = () => setAnnotationTool("pen");
  }

  const btnTextNote = $opt("btnToolTextNote");
  if (btnTextNote) {
    btnTextNote.onclick = () => {
      if (appState.activeAnnotationTool === "textnote") {
        // Nếu đã đang ở chế độ Gõ Note mà bấm thêm lần nữa -> mở khung Note nhanh cho trang đang đọc
        triggerQuickPageNote();
      } else {
        setAnnotationTool("textnote");
      }
    };
  }

  const btnUndo = $opt("btnUndoInk");
  if (btnUndo) {
    btnUndo.onclick = () => undoLastInkStrokeOnCurrentSpread();
  }

  const btnEraser = $opt("btnToolEraser");
  if (btnEraser) {
    btnEraser.onclick = () => setAnnotationTool("eraser");
  }

  const btnNotebook = $opt("btnToolOpenNotebook");
  if (btnNotebook) {
    btnNotebook.onclick = () => {
      if (openNotesDrawerCallback) openNotesDrawerCallback();
    };
  }

  document.querySelectorAll("[data-hl-color]").forEach((sw) => {
    sw.addEventListener("click", () => {
      const c = (sw.getAttribute("data-hl-color") || "yellow") as HighlightColor;
      setHighlightColor(c);
    });
  });

  document.querySelectorAll("[data-ink-color]").forEach((sw) => {
    sw.addEventListener("click", () => {
      const c = (sw.getAttribute("data-ink-color") || "ink-brown") as InkColorKey;
      setInkPenColor(c);
    });
  });

  document.querySelectorAll("[data-ink-width]").forEach((nb) => {
    nb.addEventListener("click", () => {
      const w = Number(nb.getAttribute("data-ink-width") || "2.4");
      setInkPenWidth(w);
    });
  });

  registerInkChangedCallback(() => {
    updateAnnotationCountersUI();
    if (rerenderReaderCallback) rerenderReaderCallback();
  });

  document.querySelectorAll("[data-modal-hl-color]").forEach((sw) => {
    sw.addEventListener("click", () => {
      modalSelectedColor = (sw.getAttribute("data-modal-hl-color") || "yellow") as HighlightColor;
      syncModalColorSwatches();
    });
  });

  const closeModalBtn = $opt("btnCloseNoteModal");
  if (closeModalBtn) closeModalBtn.onclick = closeNoteEditorModal;
  const cancelModalBtn = $opt("btnCancelNoteModal");
  if (cancelModalBtn) cancelModalBtn.onclick = closeNoteEditorModal;

  const delModalBtn = $opt("btnDeleteAnnotationModal");
  if (delModalBtn) {
    delModalBtn.onclick = () => {
      if (appState.activeBook && appState.editingAnnotationId) {
        deleteAnnotationById(appState.activeBook, appState.editingAnnotationId);
        closeNoteEditorModal();
        if (rerenderReaderCallback) rerenderReaderCallback();
        showSpineToast("🗑 Đã xóa ghi chú & tô sáng.");
      }
    };
  }

  const noteForm = $opt("noteModalForm");
  if (noteForm) {
    noteForm.onsubmit = submitNoteEditorModal;
  }

  // Bắt sự kiện thả chuột / thả tay sau khi bôi đen văn bản trên trang giấy
  const stage = $opt("readerStage");
  if (stage) {
    const onSelectEnd = () => {
      if (!appState.activeBook || !appState.penTrayOpen || !appState.activeAnnotationTool) return;
      if (appState.activeAnnotationTool === "eraser") return;

      setTimeout(() => {
        const extracted = extractSelectionOffsets();
        if (!extracted) return;

        window.getSelection()?.removeAllRanges();

        if (appState.activeAnnotationTool === "highlight") {
          saveOrMergeAnnotation(appState.activeBook!, {
            chapter: appState.currentChapter,
            start: extracted.start,
            end: extracted.end,
            quote: extracted.quote,
            note: "",
            color: appState.activeHighlightColor
          });
          if (rerenderReaderCallback) rerenderReaderCallback();
          showSpineToast("🖌 Đã tô sáng đoạn văn (bấm vào vết tô để viết thêm Note).");
        } else if (appState.activeAnnotationTool === "textnote") {
          openNoteEditorForDraft({
            chapter: appState.currentChapter,
            start: extracted.start,
            end: extracted.end,
            quote: extracted.quote
          });
        }
      }, 20);
    };

    stage.addEventListener("mouseup", onSelectEnd);
    stage.addEventListener("touchend", onSelectEnd);
  }

  syncPenTrayUI();
}
