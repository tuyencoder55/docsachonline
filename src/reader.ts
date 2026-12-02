// Mục đích: Trình đọc sách lật trang 3D (3D Flipbook), chia trang động, cuộn dọc, mục lục và dấu trang.
import {
  bindAnnotationEvents,
  closeNoteEditorModal,
  getChapterAnnotations,
  registerAnnotationCallbacks,
  renderNotesDrawerList,
  renderParagraphWithAnnotations,
  setPenTrayOpen,
  updateAnnotationCountersUI
} from "./annotations";
import {
  bindComicLightboxEvents,
  closeImageLightbox,
  detectBookKindFromData,
  hydrateReaderImageElement,
  openImageLightbox,
  parseImgToken,
  prefetchComicImages
} from "./comic";
import {
  bindInteractiveInkCanvas,
  renderInkCanvasForPage
} from "./ink";
import { healUserBookContent } from "./pdf";
import { renderBookshelf } from "./shelf";
import {
  $,
  $opt,
  applyPaperTheme,
  applyUiTheme,
  appState,
  isApprovedUser,
  isSinglePageLayout,
  savePrefs,
  showSpineToast
} from "./state";
import {
  ensureReadingStats,
  flushReadingTimeDelta,
  formatClockMMSS,
  formatDurationCompactVN,
  getTodayKey,
  startReadingTimer,
  stopReadingTimer,
  updateReaderTimerUI
} from "./timer";
import type {
  BookContentData,
  BookItem,
  DrawerModeKey,
  FlipSession,
  PageBlock
} from "./types";
import {
  bindTypographyEvents,
  syncTypographyControlsUI,
  toggleTypographyPopover
} from "./typography";

const $btn = (id: string): HTMLButtonElement => document.getElementById(id) as HTMLButtonElement;

export async function loadBookScript(b: BookItem | number | string): Promise<BookContentData> {
  const id = String(typeof b === "object" ? b.id : b);
  if (appState.bookCache[id]) return appState.bookCache[id];

  if (typeof b === "object" && b.localData) {
    const healed = healUserBookContent(b.localData);
    appState.bookCache[id] = healed;
    return healed;
  }

  if (typeof b === "object" && b.isSupabaseBook && appState.sb) {
    const path = `${b.owner_id}/${b.rawId}.json`;
    const { data, error } = await appState.sb.storage.from("user-books").download(path);
    if (error) throw new Error("Không tải được sách từ Supabase: " + error.message);
    const parsed = healUserBookContent(JSON.parse(await data.text()) as BookContentData);
    appState.bookCache[id] = parsed;
    return parsed;
  }

  return new Promise<BookContentData>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = `chapters/book-${id}.js`;
    s.onload = () => {
      const data: BookContentData = {
        texts: window.__BOOK_TEXT__ || {},
        titles: window.__BOOK_TITLES__ || {}
      };
      appState.bookCache[id] = data;
      s.remove();
      resolve(data);
    };
    s.onerror = () => reject(new Error(`Không tải được chapters/book-${id}.js`));
    document.head.append(s);
  });
}

export async function openBook(b: BookItem): Promise<void> {
  appState.activeBook = b;
  appState.prefs.lastBookId = b.id;

  // Khôi phục mặc định Dạng Sách Lật 3D trên điện thoại nếu người dùng chưa từng chủ động bấm chuyển sang Cuộn
  if (!appState.prefs.userChoseScroll && appState.prefs.scrollMode) {
    appState.prefs.scrollMode = false;
  }
  savePrefs();

  $("readerBookTitle").textContent = b.title;
  $("drawerBookTitle").textContent = b.title;
  document.body.style.overflow = "hidden";
  $("readerView").classList.add("open");
  $("readerView").classList.toggle("scroll-mode", Boolean(appState.prefs.scrollMode));
  updateModeButtons();
  syncTypographyControlsUI();
  updateAnnotationCountersUI();
  startReadingTimer();

  try {
    const loadedData = await loadBookScript(b);
    const { texts, titles } = loadedData;
    const detectedKind = detectBookKindFromData(loadedData);
    b.kind = detectedKind;
    appState.activeTexts = texts;
    appState.activeTitles = titles;
    appState.totalChapters = Math.max(1, Object.keys(texts).length);
    $("tocCount").textContent = String(Object.keys(texts).length);
    updateModeButtons();

    const saved = (appState.prefs.progress && appState.prefs.progress[String(b.id)]) || {
      chapter: 1,
      page: 0
    };
    const startChap = Math.min(Math.max(1, saved.chapter || 1), appState.totalChapters);
    openChapter(startChap, saved.page || 0);
  } catch (err) {
    $("rightContent").textContent = err instanceof Error ? err.message : String(err);
  }
}

export function closeReader(): void {
  stopReadingTimer(true);
  toggleTypographyPopover(false);
  setPenTrayOpen(false);
  closeNoteEditorModal();
  closeImageLightbox();
  appState.pulledBookId = null;
  document.body.style.overflow = "";
  $("readerView").classList.remove("open");
  closeDrawer();
  renderBookshelf();
}

export function paginateCurrentChapter(): void {
  const raw = appState.activeTexts[String(appState.currentChapter)] || "";
  const chapTitle =
    appState.activeTitles[String(appState.currentChapter)] || `Chương ${appState.currentChapter}`;
  const paras = raw
    .split("\n\n")
    .map((p) => p.trim())
    .filter(Boolean);

  const sampleContent = $("rightContent");
  const rect = sampleContent.getBoundingClientRect();
  const pageW = Math.max(240, rect.width || 420);
  const maxH = Math.max(220, rect.height || 520);

  const measurer = $("pageMeasurer");
  measurer.style.width = `${pageW}px`;
  measurer.textContent = "";

  const pages: PageBlock[][] = [];
  let curBlocks: PageBlock[] = [];

  const appendBlockToMeasurer = (block: PageBlock): HTMLElement => {
    const el = document.createElement(block.type === "h2" ? "h2" : "p");
    if (block.type === "h2") el.className = "chapter-heading";
    if (block.noIndent) el.className = "no-indent";
    el.textContent = block.text;
    measurer.append(el);
    return el;
  };

  const isComicBook = appState.activeBook?.kind === "comic";
  const headBlock: PageBlock = { type: "h2", text: chapTitle, charStart: -1, charEnd: -1 };
  if (!isComicBook) {
    appendBlockToMeasurer(headBlock);
    curBlocks.push(headBlock);
  }

  let paraBaseOffset = 0;

  for (let i = 0; i < paras.length; i++) {
    const pText = paras[i];
    const pStart = paraBaseOffset;
    const pEnd = pStart + pText.length;
    paraBaseOffset = pEnd + 2;

    const imgRef = parseImgToken(pText);
    if (imgRef) {
      // Mỗi trang truyện tranh hoặc tranh minh họa lớn được đặt trọn vẹn trên 1 mặt trang giấy 3D
      if (curBlocks.length > 0 && !(curBlocks.length === 1 && curBlocks[0].type === "h2")) {
        pages.push(curBlocks);
        measurer.textContent = "";
        curBlocks = [];
      }
      curBlocks.push({
        type: "img",
        text: "",
        imgRef,
        charStart: pStart,
        charEnd: pEnd
      });
      pages.push(curBlocks);
      measurer.textContent = "";
      curBlocks = [];
      continue;
    }

    const block: PageBlock = {
      type: "p",
      text: pText,
      noIndent: i === 0,
      charStart: pStart,
      charEnd: pEnd
    };
    const el = appendBlockToMeasurer(block);

    if (measurer.scrollHeight > maxH && curBlocks.length > 0) {
      if (curBlocks.length === 1 && curBlocks[0].type === "h2" && pText.length > 600) {
        el.remove();
        const sentences = pText.split(/(?<=[.!?…])\s+/);
        let chunk = "";
        let subPos = 0;
        const makeChunkBlock = (txt: string, noInd: boolean): PageBlock => {
          const foundIdx = pText.indexOf(txt, subPos);
          const cs = pStart + (foundIdx >= 0 ? foundIdx : subPos);
          const ce = cs + txt.length;
          subPos = (foundIdx >= 0 ? foundIdx : subPos) + txt.length;
          return { type: "p", text: txt, noIndent: noInd, charStart: cs, charEnd: ce };
        };

        for (const s of sentences) {
          const testText = chunk ? `${chunk} ${s}` : s;
          const testEl = appendBlockToMeasurer({ type: "p", text: testText, noIndent: true });
          if (measurer.scrollHeight > maxH && chunk) {
            testEl.remove();
            curBlocks.push(makeChunkBlock(chunk, true));
            pages.push(curBlocks);
            measurer.textContent = "";
            curBlocks = [];
            chunk = s;
            appendBlockToMeasurer({ type: "p", text: chunk });
          } else {
            testEl.remove();
            chunk = testText;
          }
        }
        if (chunk) {
          const remBlock = makeChunkBlock(chunk, false);
          appendBlockToMeasurer(remBlock);
          curBlocks.push(remBlock);
        }
      } else {
        el.remove();
        pages.push(curBlocks);
        measurer.textContent = "";
        curBlocks = [];

        const retryEl = appendBlockToMeasurer(block);
        if (measurer.scrollHeight > maxH) {
          retryEl.remove();
          const sentences = pText.split(/(?<=[.!?…])\s+/);
          let chunk = "";
          let subPos = 0;
          const makeChunkBlock = (txt: string): PageBlock => {
            const foundIdx = pText.indexOf(txt, subPos);
            const cs = pStart + (foundIdx >= 0 ? foundIdx : subPos);
            const ce = cs + txt.length;
            subPos = (foundIdx >= 0 ? foundIdx : subPos) + txt.length;
            return { type: "p", text: txt, charStart: cs, charEnd: ce };
          };

          for (const s of sentences) {
            const testText = chunk ? `${chunk} ${s}` : s;
            const testEl = appendBlockToMeasurer({ type: "p", text: testText });
            if (measurer.scrollHeight > maxH && chunk) {
              testEl.remove();
              pages.push([makeChunkBlock(chunk)]);
              measurer.textContent = "";
              chunk = s;
            } else {
              testEl.remove();
              chunk = testText;
            }
          }
          if (chunk) {
            const bLast = makeChunkBlock(chunk);
            appendBlockToMeasurer(bLast);
            curBlocks.push(bLast);
          }
        } else {
          curBlocks.push(block);
        }
      }
    } else {
      curBlocks.push(block);
    }
  }

  if (curBlocks.length > 0) pages.push(curBlocks);
  measurer.textContent = "";
  appState.chapterPages = pages.length ? pages : [[headBlock]];
}

export function renderPageBlocks(container: HTMLElement, blocks: PageBlock[] | undefined): void {
  container.textContent = "";
  const isFullComicPage = Boolean(blocks && blocks.length === 1 && blocks[0].type === "img");
  container.classList.toggle("is-comic-page", isFullComicPage);
  if (!blocks || !blocks.length) return;

  const chapterAnns = appState.activeBook
    ? getChapterAnnotations(appState.activeBook.id, appState.currentChapter)
    : [];

  blocks.forEach((b) => {
    if (b.type === "img" && b.imgRef) {
      const wrap = document.createElement("div");
      wrap.className = "reader-illustration-wrap";
      const img = document.createElement("img");
      img.className = "reader-illustration-img";
      hydrateReaderImageElement(img, b.imgRef);

      const zoomBtn = document.createElement("button");
      zoomBtn.type = "button";
      zoomBtn.className = "img-zoom-pill-btn";
      zoomBtn.textContent = "🔍 Phóng to";
      zoomBtn.addEventListener("pointerdown", (ev) => ev.stopPropagation());
      zoomBtn.onclick = (ev) => {
        ev.stopPropagation();
        const realSrc = img.dataset.loadedSrc || "";
        if (realSrc) openImageLightbox(realSrc);
      };

      wrap.append(img, zoomBtn);
      container.append(wrap);
      return;
    }

    const el = document.createElement(b.type === "h2" ? "h2" : "p");
    if (b.type === "h2") {
      el.className = "chapter-heading";
      el.textContent = b.text;
    } else {
      if (b.noIndent) el.className = "no-indent";
      renderParagraphWithAnnotations(el, b.text, b.charStart, b.charEnd, chapterAnns);
    }
    container.append(el);
  });
}

export function openChapterAtCharOffset(chapNum: number, charOffset: number): void {
  openChapter(chapNum, 0);
  if (charOffset <= 0 || !appState.chapterPages.length) return;

  let foundPage = 0;
  for (let p = 0; p < appState.chapterPages.length; p++) {
    const hasMatch = appState.chapterPages[p].some(
      (b) =>
        typeof b.charStart === "number" &&
        typeof b.charEnd === "number" &&
        b.charStart >= 0 &&
        charOffset >= b.charStart &&
        charOffset <= b.charEnd
    );
    if (hasMatch) {
      foundPage = p;
      break;
    }
  }

  const single = isSinglePageLayout();
  if (!single && foundPage % 2 === 1) foundPage -= 1;
  if (foundPage !== appState.currentPageIdx) {
    appState.currentPageIdx = foundPage;
    renderCurrentSpread();
    saveReadingProgress();
    updateBookmarkRibbon();
  }
}

export function openChapter(chapNum: number, targetPageIdx: number | "last" = 0): void {
  appState.currentChapter = Math.min(Math.max(1, chapNum), appState.totalChapters);
  const chapTitle =
    appState.activeTitles[String(appState.currentChapter)] || `Chương ${appState.currentChapter}`;
  $("readerChapterTitle").textContent = chapTitle;

  const single = isSinglePageLayout();
  $("flipbookFrame").classList.toggle("single-mode", single);

  paginateCurrentChapter();

  if (targetPageIdx === "last") {
    appState.currentPageIdx = appState.chapterPages.length - 1;
  } else {
    appState.currentPageIdx = Math.min(
      Math.max(0, targetPageIdx),
      appState.chapterPages.length - 1
    );
  }
  if (!single && appState.currentPageIdx % 2 === 1) {
    appState.currentPageIdx -= 1;
  }

  renderCurrentSpread();
  renderScrollReader();
  saveReadingProgress();
  updateBookmarkRibbon();
  if ($("drawerPanel").classList.contains("open")) renderDrawerList();
}

export function renderCurrentSpread(): void {
  const single = isSinglePageLayout();
  $("flipbookFrame").classList.toggle("single-mode", single);

  const chapTitle =
    appState.activeTitles[String(appState.currentChapter)] || `Chương ${appState.currentChapter}`;
  const totalP = Math.max(1, appState.chapterPages.length);
  const curIdx = appState.currentPageIdx;

  if (single) {
    $("rightHeadChap").textContent = chapTitle;
    $("rightHeadAuthor").textContent = appState.activeBook ? appState.activeBook.title : "";
    renderPageBlocks($("rightContent"), appState.chapterPages[curIdx]);
    $("rightFootPage").textContent = `Trang ${curIdx + 1} / ${totalP}`;
    $("rightFootPct").textContent = `${Math.round(((curIdx + 1) / totalP) * 100)}% chương`;
    renderInkCanvasForPage("leftInkCanvas", appState.currentChapter, null);
    renderInkCanvasForPage("rightInkCanvas", appState.currentChapter, curIdx);
  } else {
    $("leftHeadBook").textContent = appState.activeBook ? appState.activeBook.title : "";
    $("leftHeadChap").textContent = chapTitle;
    renderPageBlocks($("leftContent"), appState.chapterPages[curIdx]);
    $("leftFootPage").textContent = `Trang ${curIdx + 1}`;
    $("leftFootPct").textContent = `Chương ${appState.currentChapter}/${appState.totalChapters}`;

    $("rightHeadChap").textContent = chapTitle;
    $("rightHeadAuthor").textContent = appState.activeBook ? appState.activeBook.author : "";
    const rightBlocks = appState.chapterPages[curIdx + 1] || [];
    renderPageBlocks($("rightContent"), rightBlocks);
    $("rightFootPage").textContent = rightBlocks.length ? `Trang ${curIdx + 2}` : "";
    $("rightFootPct").textContent = `${Math.round((Math.min(totalP, curIdx + 2) / totalP) * 100)}% chương`;
    renderInkCanvasForPage("leftInkCanvas", appState.currentChapter, curIdx);
    renderInkCanvasForPage(
      "rightInkCanvas",
      appState.currentChapter,
      rightBlocks.length ? curIdx + 1 : null
    );
  }

  const step = single ? 1 : 2;
  // Tải ngầm trước 4 trang tranh kế tiếp để lật trang 3D tức thì không trễ
  const upcomingImgKeys: string[] = [];
  for (let p = curIdx + step; p < Math.min(totalP, curIdx + step + 4); p++) {
    for (const blk of appState.chapterPages[p] || []) {
      if (blk.type === "img" && blk.imgRef) upcomingImgKeys.push(blk.imgRef);
    }
  }
  if (upcomingImgKeys.length) prefetchComicImages(upcomingImgKeys);

  const shownEnd = Math.min(totalP, curIdx + step);
  const compactMobile = window.innerWidth < 640;
  $("pageCounterText").textContent = compactMobile
    ? `${curIdx + 1} / ${totalP}`
    : single
      ? `Trang ${curIdx + 1} / ${totalP}`
      : `Trang ${curIdx + 1}${shownEnd > curIdx + 1 ? "–" + shownEnd : ""} / ${totalP}`;
  $("chapCounterText").textContent = `Chương ${appState.currentChapter} / ${appState.totalChapters}`;

  const overallPct =
    ((appState.currentChapter - 1 + shownEnd / totalP) / Math.max(1, appState.totalChapters)) * 100;
  $("progressFill").style.width = `${Math.min(100, Math.max(2, overallPct)).toFixed(1)}%`;

  $btn("btnPrevChap").disabled = appState.currentChapter <= 1;
  $btn("btnNextChap").disabled = appState.currentChapter >= appState.totalChapters;
  $btn("btnPrevPage").disabled = appState.currentChapter <= 1 && curIdx <= 0;
  $btn("btnNextPage").disabled =
    appState.currentChapter >= appState.totalChapters && curIdx + step >= totalP;
}

export function renderScrollReader(): void {
  const box = $("scrollReaderBox");
  box.textContent = "";
  const isComic = appState.activeBook?.kind === "comic";
  box.classList.toggle("comic-webtoon-mode", isComic);

  const chapTitle =
    appState.activeTitles[String(appState.currentChapter)] || `Chương ${appState.currentChapter}`;
  const raw = appState.activeTexts[String(appState.currentChapter)] || "";

  if (isComic) {
    // Thanh thu phóng nhanh cho chế độ cuộn Webtoon / Manga
    const zoomBar = document.createElement("div");
    zoomBar.className = "webtoon-zoom-bar";
    const zoomInner = document.createElement("div");
    zoomInner.className = "webtoon-zoom-inner";

    const btnZOut = document.createElement("button");
    btnZOut.type = "button";
    btnZOut.className = "webtoon-zoom-btn";
    btnZOut.textContent = "−";
    const lblZoom = document.createElement("span");
    lblZoom.textContent = `${chapTitle} · Khổ ${appState.comicZoomPct}%`;
    const btnZIn = document.createElement("button");
    btnZIn.type = "button";
    btnZIn.className = "webtoon-zoom-btn";
    btnZIn.textContent = "+";

    const flow = document.createElement("div");
    flow.className = "webtoon-pages-flow";
    flow.style.setProperty("--comic-zoom-width", `${appState.comicZoomPct}%`);

    const applyComicZoom = (delta: number) => {
      appState.comicZoomPct = Math.min(100, Math.max(55, appState.comicZoomPct + delta));
      flow.style.setProperty("--comic-zoom-width", `${appState.comicZoomPct}%`);
      lblZoom.textContent = `${chapTitle} · Khổ ${appState.comicZoomPct}%`;
    };
    btnZOut.onclick = () => applyComicZoom(-15);
    btnZIn.onclick = () => applyComicZoom(15);

    zoomInner.append(btnZOut, lblZoom, btnZIn);
    zoomBar.append(zoomInner);
    box.append(zoomBar);

    raw
      .split("\n\n")
      .map((para) => para.trim())
      .filter(Boolean)
      .forEach((para) => {
        const imgRef = parseImgToken(para);
        if (!imgRef) return;
        const img = document.createElement("img");
        img.className = "webtoon-page-img";
        hydrateReaderImageElement(img, imgRef);
        img.onclick = () => {
          const realSrc = img.dataset.loadedSrc || "";
          if (realSrc) openImageLightbox(realSrc);
        };
        flow.append(img);
      });

    box.append(flow);

    if (appState.totalChapters > 1) {
      const endNav = document.createElement("div");
      endNav.className = "webtoon-end-nav";
      if (appState.currentChapter > 1) {
        const prevBtn = document.createElement("button");
        prevBtn.type = "button";
        prevBtn.className = "icon-btn";
        prevBtn.textContent = "« Chương trước";
        prevBtn.onclick = () => openChapter(appState.currentChapter - 1, 0);
        endNav.append(prevBtn);
      }
      if (appState.currentChapter < appState.totalChapters) {
        const nextBtn = document.createElement("button");
        nextBtn.type = "button";
        nextBtn.className = "btn-primary";
        nextBtn.textContent = "Đọc chương tiếp theo »";
        nextBtn.onclick = () => openChapter(appState.currentChapter + 1, 0);
        endNav.append(nextBtn);
      }
      box.append(endNav);
    }

    box.scrollTop = 0;
    return;
  }

  const h2 = document.createElement("h2");
  h2.textContent = chapTitle;
  box.append(h2);

  const chapterAnns = appState.activeBook
    ? getChapterAnnotations(appState.activeBook.id, appState.currentChapter)
    : [];

  let paraOffset = 0;
  raw
    .split("\n\n")
    .map((para) => para.trim())
    .filter(Boolean)
    .forEach((para) => {
      const pStart = paraOffset;
      const pEnd = pStart + para.length;
      paraOffset = pEnd + 2;

      const imgRef = parseImgToken(para);
      if (imgRef) {
        const wrap = document.createElement("div");
        wrap.className = "reader-illustration-wrap";
        wrap.style.margin = "16px 0";
        const img = document.createElement("img");
        img.className = "reader-illustration-img";
        hydrateReaderImageElement(img, imgRef);
        img.onclick = () => {
          const realSrc = img.dataset.loadedSrc || "";
          if (realSrc) openImageLightbox(realSrc);
        };
        wrap.append(img);
        box.append(wrap);
        return;
      }

      const p = document.createElement("p");
      renderParagraphWithAnnotations(p, para, pStart, pEnd, chapterAnns);
      box.append(p);
    });
  box.scrollTop = 0;
}

export function canTurnNext(): boolean {
  if (!appState.activeBook) return false;
  const step = isSinglePageLayout() ? 1 : 2;
  return (
    appState.currentPageIdx + step < appState.chapterPages.length ||
    appState.currentChapter < appState.totalChapters
  );
}

export function canTurnPrev(): boolean {
  if (!appState.activeBook) return false;
  const step = isSinglePageLayout() ? 1 : 2;
  return appState.currentPageIdx - step >= 0 || appState.currentChapter > 1;
}

export function flipNextPage(): void {
  if (appState.isFlipping || !appState.activeBook) return;
  if (appState.prefs.scrollMode) {
    if (appState.currentChapter < appState.totalChapters) {
      openChapter(appState.currentChapter + 1, 0);
    }
    return;
  }
  if (!canTurnNext()) return;
  const session = prepareFlipSession("next");
  animateFlipTo(session, 1, true);
}

export function flipPrevPage(): void {
  if (appState.isFlipping || !appState.activeBook) return;
  if (appState.prefs.scrollMode) {
    if (appState.currentChapter > 1) {
      openChapter(appState.currentChapter - 1, 0);
    }
    return;
  }
  if (!canTurnPrev()) return;
  const session = prepareFlipSession("prev");
  animateFlipTo(session, 1, true);
}

export function prepareFlipSession(direction: "next" | "prev"): FlipSession {
  appState.isFlipping = true;
  const single = isSinglePageLayout();
  const step = single ? 1 : 2;
  const frame = $("flipbookFrame");
  const leaf = $("flipLeaf");
  const chapTitle =
    appState.activeTitles[String(appState.currentChapter)] || `Chương ${appState.currentChapter}`;
  const totalP = Math.max(1, appState.chapterPages.length);
  const curIdx = appState.currentPageIdx;

  frame.classList.add("is-flipping");
  leaf.className = "flip-leaf active";

  const nextIdx = curIdx + step;
  const prevIdx = curIdx - step;
  let commitAction: (() => void) | null = null;

  if (single) {
    if (direction === "next") {
      $("leafFrontHead").textContent = chapTitle;
      $("leafFrontSub").textContent = appState.activeBook ? appState.activeBook.title : "";
      renderPageBlocks($("leafFrontContent"), appState.chapterPages[curIdx] || []);
      renderInkCanvasForPage("leafFrontInkCanvas", appState.currentChapter, curIdx);
      renderInkCanvasForPage("leafBackInkCanvas", appState.currentChapter, null);
      $("leafFrontFootL").textContent = `${Math.round(((curIdx + 1) / totalP) * 100)}% chương`;
      $("leafFrontFoot").textContent = `Trang ${curIdx + 1} / ${totalP}`;

      if (nextIdx < totalP) {
        renderPageBlocks($("rightContent"), appState.chapterPages[nextIdx] || []);
        renderInkCanvasForPage("rightInkCanvas", appState.currentChapter, nextIdx);
        $("rightFootPage").textContent = `Trang ${nextIdx + 1} / ${totalP}`;
        commitAction = () => {
          appState.currentPageIdx = nextIdx;
          renderCurrentSpread();
        };
      } else {
        renderInkCanvasForPage("rightInkCanvas", appState.currentChapter, null);
        commitAction = () => openChapter(appState.currentChapter + 1, 0);
      }
    } else {
      const targetBlocks = prevIdx >= 0 ? appState.chapterPages[prevIdx] : [];
      $("leafFrontHead").textContent = chapTitle;
      $("leafFrontSub").textContent = appState.activeBook ? appState.activeBook.title : "";
      renderPageBlocks($("leafFrontContent"), targetBlocks);
      renderInkCanvasForPage(
        "leafFrontInkCanvas",
        appState.currentChapter,
        prevIdx >= 0 ? prevIdx : null
      );
      renderInkCanvasForPage("leafBackInkCanvas", appState.currentChapter, null);
      $("leafFrontFootL").textContent = "";
      $("leafFrontFoot").textContent =
        prevIdx >= 0 ? `Trang ${prevIdx + 1} / ${totalP}` : "Chương trước";

      if (prevIdx >= 0) {
        commitAction = () => {
          appState.currentPageIdx = prevIdx;
          renderCurrentSpread();
        };
      } else {
        commitAction = () => openChapter(appState.currentChapter - 1, "last");
      }
    }
  } else {
    if (direction === "next") {
      $("leafFrontHead").textContent = chapTitle;
      $("leafFrontSub").textContent = appState.activeBook ? appState.activeBook.author : "";
      renderPageBlocks($("leafFrontContent"), appState.chapterPages[curIdx + 1] || []);
      renderInkCanvasForPage("leafFrontInkCanvas", appState.currentChapter, curIdx + 1);
      $("leafFrontFootL").textContent = `${Math.round((Math.min(totalP, curIdx + 2) / totalP) * 100)}% chương`;
      $("leafFrontFoot").textContent = `Trang ${curIdx + 2}`;

      $("leafBackHead").textContent = appState.activeBook ? appState.activeBook.title : "";
      $("leafBackSub").textContent = chapTitle;
      renderPageBlocks(
        $("leafBackContent"),
        nextIdx < totalP ? appState.chapterPages[nextIdx] || [] : []
      );
      renderInkCanvasForPage(
        "leafBackInkCanvas",
        appState.currentChapter,
        nextIdx < totalP ? nextIdx : null
      );
      $("leafBackFoot").textContent = nextIdx < totalP ? `Trang ${nextIdx + 1}` : "Chương tiếp";
      $("leafBackFootR").textContent = `Chương ${appState.currentChapter}/${appState.totalChapters}`;

      if (nextIdx < totalP) {
        renderPageBlocks($("rightContent"), appState.chapterPages[nextIdx + 1] || []);
        renderInkCanvasForPage(
          "rightInkCanvas",
          appState.currentChapter,
          appState.chapterPages[nextIdx + 1] ? nextIdx + 1 : null
        );
        $("rightFootPage").textContent = appState.chapterPages[nextIdx + 1]
          ? `Trang ${nextIdx + 2}`
          : "";
        commitAction = () => {
          appState.currentPageIdx = nextIdx;
          renderCurrentSpread();
        };
      } else {
        $("rightContent").textContent = "";
        $("rightFootPage").textContent = "";
        renderInkCanvasForPage("rightInkCanvas", appState.currentChapter, null);
        commitAction = () => openChapter(appState.currentChapter + 1, 0);
      }
    } else {
      $("leafBackHead").textContent = appState.activeBook ? appState.activeBook.title : "";
      $("leafBackSub").textContent = chapTitle;
      renderPageBlocks($("leafBackContent"), appState.chapterPages[curIdx] || []);
      renderInkCanvasForPage("leafBackInkCanvas", appState.currentChapter, curIdx);
      $("leafBackFoot").textContent = `Trang ${curIdx + 1}`;
      $("leafBackFootR").textContent = `Chương ${appState.currentChapter}/${appState.totalChapters}`;

      $("leafFrontHead").textContent = chapTitle;
      $("leafFrontSub").textContent = appState.activeBook ? appState.activeBook.author : "";
      renderPageBlocks(
        $("leafFrontContent"),
        prevIdx >= 0 ? appState.chapterPages[prevIdx + 1] || [] : []
      );
      renderInkCanvasForPage(
        "leafFrontInkCanvas",
        appState.currentChapter,
        prevIdx >= 0 ? prevIdx + 1 : null
      );
      $("leafFrontFootL").textContent = "";
      $("leafFrontFoot").textContent = prevIdx >= 0 ? `Trang ${prevIdx + 2}` : "Chương trước";

      if (prevIdx >= 0) {
        renderPageBlocks($("leftContent"), appState.chapterPages[prevIdx] || []);
        renderInkCanvasForPage("leftInkCanvas", appState.currentChapter, prevIdx);
        $("leftFootPage").textContent = `Trang ${prevIdx + 1}`;
        commitAction = () => {
          appState.currentPageIdx = prevIdx;
          renderCurrentSpread();
        };
      } else {
        $("leftContent").textContent = "";
        $("leftFootPage").textContent = "";
        renderInkCanvasForPage("leftInkCanvas", appState.currentChapter, null);
        commitAction = () => openChapter(appState.currentChapter - 1, "last");
      }
    }
  }

  const session: FlipSession = { direction, single, progress: 0, commitAction };
  appState.flipSession = session;
  setFlipProgress(session, 0);
  return session;
}

export function setFlipProgress(session: FlipSession | null, rawProgress: number): void {
  if (!session) return;
  const p = Math.min(1, Math.max(0, rawProgress));
  session.progress = p;

  const frame = $("flipbookFrame");
  const leaf = $("flipLeaf");
  const shadow = $("underPageShadow");
  const sinVal = Math.sin(p * Math.PI);

  frame.style.setProperty("--flip-progress", p.toFixed(4));
  frame.style.setProperty("--curl-sin", sinVal.toFixed(4));

  if (session.single) {
    const angle = session.direction === "next" ? -115 * p : -115 * (1 - p);
    const liftZ = (14 * sinVal).toFixed(1);
    leaf.style.transform = `rotateY(${angle.toFixed(2)}deg) translateZ(${liftZ}px)`;
    const shadowX = session.direction === "next" ? Math.round((1 - p) * 85) : Math.round(p * 85);
    shadow.style.background = `linear-gradient(90deg, rgba(0,0,0,${(0.28 * sinVal).toFixed(3)}) 0%, transparent ${shadowX}%)`;
  } else {
    const angle = session.direction === "next" ? -180 * p : -180 * (1 - p);
    const liftZ = (18 * sinVal).toFixed(1);
    const skewY = ((session.direction === "next" ? -1.4 : 1.4) * sinVal).toFixed(2);
    leaf.style.transform = `rotateY(${angle.toFixed(2)}deg) translateZ(${liftZ}px) skewY(${skewY}deg)`;

    const cosVal = Math.cos((angle * Math.PI) / 180);
    const spineCenter = 50;
    const tipPos = 50 + cosVal * 48;
    const dark = (0.26 * sinVal + 0.04).toFixed(3);
    if (tipPos >= spineCenter) {
      shadow.style.background = `linear-gradient(90deg, transparent 48%, rgba(0,0,0,${dark}) 50%, rgba(0,0,0,${(0.14 * sinVal).toFixed(3)}) ${tipPos.toFixed(1)}%, transparent ${Math.min(100, tipPos + 8).toFixed(1)}%)`;
    } else {
      shadow.style.background = `linear-gradient(90deg, transparent ${Math.max(0, tipPos - 8).toFixed(1)}%, rgba(0,0,0,${(0.14 * sinVal).toFixed(3)}) ${tipPos.toFixed(1)}%, rgba(0,0,0,${dark}) 50%, transparent 52%)`;
    }
  }
}

export function animateFlipTo(
  session: FlipSession | null,
  targetProgress: number,
  shouldCommit: boolean
): void {
  if (!session) return;
  const activeSession = session;
  const startP = activeSession.progress;
  const dist = Math.abs(targetProgress - startP);
  const duration = Math.max(180, Math.round((activeSession.single ? 440 : 580) * dist));
  const t0 = performance.now();

  function stepFrame(now: number): void {
    const t = Math.min(1, (now - t0) / duration);
    const eased =
      startP > 0.02
        ? 1 - Math.pow(1 - t, 3)
        : t < 0.5
          ? 4 * t * t * t
          : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const cur = startP + (targetProgress - startP) * eased;
    setFlipProgress(activeSession, cur);

    if (t < 1) {
      requestAnimationFrame(stepFrame);
    } else {
      finishFlipSession(activeSession, shouldCommit);
    }
  }
  requestAnimationFrame(stepFrame);
}

export function finishFlipSession(session: FlipSession | null, shouldCommit: boolean): void {
  const frame = $("flipbookFrame");
  const leaf = $("flipLeaf");
  const shadow = $("underPageShadow");

  if (shouldCommit && session && session.commitAction) {
    session.commitAction();
    saveReadingProgress();
    updateBookmarkRibbon();
  } else {
    renderCurrentSpread();
  }

  leaf.className = "flip-leaf";
  leaf.style.transform = "";
  shadow.style.background = "";
  frame.classList.remove("is-flipping");
  frame.style.setProperty("--flip-progress", "0");
  frame.style.setProperty("--curl-sin", "0");
  appState.flipSession = null;
  appState.isFlipping = false;
}

export function getBookKey(b: BookItem | null): string {
  if (!b) return "lib:1";
  if (b.isSupabaseBook && b.rawId) return `u:${b.rawId}`;
  if (String(b.id).startsWith("u:")) return String(b.id);
  return `lib:${b.id}`;
}

export function saveReadingProgress(): void {
  if (!appState.activeBook) return;
  if (!appState.prefs.progress) appState.prefs.progress = {};
  const totalP = Math.max(1, appState.chapterPages.length);
  const posRatio = Math.min(1, Math.max(0, appState.currentPageIdx / totalP));
  appState.prefs.progress[String(appState.activeBook.id)] = {
    chapter: appState.currentChapter,
    page: appState.currentPageIdx,
    position: posRatio,
    updatedAt: Date.now()
  };
  savePrefs();

  if (appState.sb && appState.currentUser && isApprovedUser()) {
    const bKey = getBookKey(appState.activeBook);
    if (/^(lib:[0-9]+|u:[0-9a-f-]{36})$/.test(bKey)) {
      appState.sb
        .from("reading_progress")
        .upsert({
          user_id: appState.currentUser.id,
          book_key: bKey,
          chapter: appState.currentChapter,
          position: posRatio,
          updated_at: new Date().toISOString()
        })
        .then(() => {});
    }
  }
}

export function toggleBookmark(e?: Event): void {
  if (e && e.stopPropagation) e.stopPropagation();
  if (!appState.activeBook) return;
  if (!appState.prefs.bookmarks) appState.prefs.bookmarks = {};
  const key = String(appState.activeBook.id);
  const list = appState.prefs.bookmarks[key] || [];
  const existingIdx = list.findIndex(
    (x) => x.chapter === appState.currentChapter && x.page === appState.currentPageIdx
  );

  if (existingIdx >= 0) {
    list.splice(existingIdx, 1);
  } else {
    const blocks = appState.chapterPages[appState.currentPageIdx] || [];
    const sample = blocks.find((b) => b.type === "p") || blocks[0];
    const snippet = sample ? `${sample.text.slice(0, 75)}…` : "";
    list.unshift({
      chapter: appState.currentChapter,
      page: appState.currentPageIdx,
      title:
        appState.activeTitles[String(appState.currentChapter)] || `Chương ${appState.currentChapter}`,
      snippet
    });
  }
  appState.prefs.bookmarks[key] = list;
  saveReadingProgress();
  updateBookmarkRibbon();
  if ($("drawerPanel").classList.contains("open")) renderDrawerList();
}

export function updateBookmarkRibbon(): void {
  if (!appState.activeBook) return;
  const list = (appState.prefs.bookmarks && appState.prefs.bookmarks[String(appState.activeBook.id)]) || [];
  const saved = list.some(
    (x) => x.chapter === appState.currentChapter && x.page === appState.currentPageIdx
  );
  const rib = $opt("bookmarkRibbon");
  if (rib) {
    rib.classList.toggle("saved", saved);
    rib.setAttribute("aria-pressed", saved ? "true" : "false");
    rib.title = saved
      ? "Đã đánh dấu trang này (Bấm để bỏ đánh dấu)"
      : "Bấm để đánh dấu trang đang đọc";
  }
  const topBtn = $opt("btnBookmarkTop");
  if (topBtn) {
    topBtn.classList.toggle("active", saved);
    topBtn.textContent =
      window.innerWidth < 640
        ? saved
          ? "🔖 Đã lưu"
          : "🔖"
        : saved
          ? "🔖 Đã lưu trang"
          : "🔖 Đánh dấu";
  }
  $("bmCount").textContent = String(list.length);
}

export function openDrawer(mode: DrawerModeKey = "toc"): void {
  appState.drawerMode = mode;
  $("tabBtnToc").classList.toggle("active", mode === "toc");
  $("tabBtnBookmarks").classList.toggle("active", mode === "bookmarks");
  $opt("tabBtnNotes")?.classList.toggle("active", mode === "notes");
  renderDrawerList();
  $("drawerBackdrop").classList.add("open");
  $("drawerPanel").classList.add("open");
}

export function closeDrawer(): void {
  $("drawerBackdrop").classList.remove("open");
  $("drawerPanel").classList.remove("open");
}

export function renderDrawerList(): void {
  const box = $("drawerList");
  box.textContent = "";
  if (!appState.activeBook) return;

  if (appState.drawerMode === "notes") {
    renderNotesDrawerList(box);
    return;
  }

  if (appState.drawerMode === "toc") {
    for (let i = 1; i <= appState.totalChapters; i++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toc-item" + (i === appState.currentChapter ? " active" : "");
      const left = document.createElement("span");
      left.textContent = appState.activeTitles[String(i)] || `Chương ${i}`;
      const num = document.createElement("span");
      num.className = "toc-num";
      num.textContent = `#${i}`;
      btn.append(left, num);
      btn.onclick = () => {
        openChapter(i, 0);
        closeDrawer();
      };
      box.append(btn);
    }
  } else {
    const list =
      (appState.prefs.bookmarks && appState.prefs.bookmarks[String(appState.activeBook.id)]) || [];
    if (!list.length) {
      const empty = document.createElement("p");
      empty.style.padding = "16px";
      empty.style.color = "var(--fg-muted)";
      empty.textContent =
        "Chưa có dấu trang nào. Bấm vào dải ruy-băng đỏ ở góc trên trang sách để đánh dấu.";
      box.append(empty);
      return;
    }
    list.forEach((bm) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toc-item";
      const wrap = document.createElement("div");
      const t = document.createElement("div");
      t.style.fontWeight = "600";
      t.textContent = `${bm.title} · Trang ${bm.page + 1}`;
      const s = document.createElement("div");
      s.style.fontSize = "12px";
      s.style.color = "var(--fg-muted)";
      s.textContent = bm.snippet || "";
      wrap.append(t, s);
      btn.append(wrap);
      btn.onclick = () => {
        openChapter(bm.chapter, bm.page);
        closeDrawer();
      };
      box.append(btn);
    });
  }
}

export function updateModeButtons(): void {
  $("btnToggleSpread").textContent = appState.prefs.forceSingle ? "1 Trang" : "2 Trang";
  const isScrollActive = $("readerView").classList.contains("scroll-mode");
  const isComic = appState.activeBook?.kind === "comic";

  // Ẩn cụm tăng/giảm cỡ chữ khi đang đọc Truyện tranh thuần ảnh để thanh công cụ điện thoại gọn thoáng
  const typoWrap = $opt("typoControlWrap");
  if (typoWrap) {
    typoWrap.style.display = isComic ? "none" : "";
  }

  const modeBtn = $("btnToggleMode");
  modeBtn.classList.toggle("active", isScrollActive);
  modeBtn.textContent = isScrollActive
    ? "📖 Về Sách 3D"
    : isComic
      ? "📜 Cuộn Webtoon"
      : "📜 Cuộn dọc";
}

export function bindReaderEvents(): void {
  $("searchInput").addEventListener("input", () => {
    appState.currentShelfPage = 1;
    renderBookshelf();
  });

  document.querySelectorAll("[data-set-ui-theme]").forEach((btn) => {
    btn.addEventListener("click", () => applyUiTheme(btn.getAttribute("data-set-ui-theme")));
  });
  document.querySelectorAll("[data-set-paper]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyPaperTheme(btn.getAttribute("data-set-paper"));
      if (appState.activeBook) renderCurrentSpread();
    });
  });

  $("btnBackShelf").onclick = closeReader;
  $("btnOpenToc").onclick = () => openDrawer("toc");
  $("btnCloseDrawer").onclick = closeDrawer;
  $("drawerBackdrop").onclick = closeDrawer;
  $("tabBtnToc").onclick = () => openDrawer("toc");
  $("tabBtnBookmarks").onclick = () => openDrawer("bookmarks");
  const tabNotesBtn = $opt("tabBtnNotes");
  if (tabNotesBtn) tabNotesBtn.onclick = () => openDrawer("notes");

  const getCurrentAnchorOffset = (): number => {
    const blocks = appState.chapterPages[appState.currentPageIdx] || [];
    const firstP = blocks.find(
      (b) => b.type === "p" && typeof b.charStart === "number" && b.charStart >= 0
    );
    return firstP && typeof firstP.charStart === "number" ? firstP.charStart : 0;
  };

  const reopenKeepingOffset = (mutateFn: () => void): void => {
    const anchorOffset = appState.activeBook ? getCurrentAnchorOffset() : 0;
    mutateFn();
    if (appState.activeBook) {
      openChapterAtCharOffset(appState.currentChapter, anchorOffset);
    }
  };

  bindTypographyEvents(reopenKeepingOffset);

  registerAnnotationCallbacks({
    rerenderReader: () => {
      if (!appState.activeBook) return;
      renderCurrentSpread();
      renderScrollReader();
      if ($("drawerPanel").classList.contains("open") && appState.drawerMode === "notes") {
        renderDrawerList();
      }
    },
    jumpToOffset: (chap, offset) => {
      openChapterAtCharOffset(chap, offset);
      closeDrawer();
    },
    jumpToPage: (chap, page) => {
      openChapter(chap, page);
      closeDrawer();
    },
    openNotesDrawer: () => openDrawer("notes"),
    ensureFlipModeForPen: () => {
      if (appState.prefs.scrollMode) {
        appState.prefs.scrollMode = false;
        savePrefs();
        $("readerView").classList.remove("scroll-mode");
        updateModeButtons();
        if (appState.activeBook) renderCurrentSpread();
      }
    }
  });
  bindAnnotationEvents();
  bindComicLightboxEvents();
  bindInteractiveInkCanvas("leftInkCanvas");
  bindInteractiveInkCanvas("rightInkCanvas");

  const timerBtn = $opt("btnReadingTimer");
  if (timerBtn) {
    timerBtn.onclick = () => {
      appState.readerTimerMode = appState.readerTimerMode === 0 ? 1 : 0;
      updateReaderTimerUI();
      const stats = ensureReadingStats();
      const todaySec = stats.daily[getTodayKey()] || 0;
      showSpineToast(
        `⏱ Phiên này: ${formatClockMMSS(appState.sessionReadSeconds)} · Hôm nay: ${formatDurationCompactVN(todaySec)} · Tổng tích lũy: ${formatDurationCompactVN(stats.totalSeconds || 0)}`
      );
    };
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushReadingTimeDelta();
  });
  window.addEventListener("beforeunload", () => flushReadingTimeDelta());

  $("btnToggleSpread").onclick = () => {
    reopenKeepingOffset(() => {
      appState.prefs.forceSingle = !appState.prefs.forceSingle;
      savePrefs();
      updateModeButtons();
    });
  };
  $("btnToggleMode").onclick = () => {
    const nextScroll = !$("readerView").classList.contains("scroll-mode");
    appState.prefs.scrollMode = nextScroll;
    appState.prefs.userChoseScroll = nextScroll;
    savePrefs();
    $("readerView").classList.toggle("scroll-mode", nextScroll);
    updateModeButtons();
    if (appState.activeBook) {
      if (nextScroll) renderScrollReader();
      else renderCurrentSpread();
    }
  };

  $("bookmarkRibbon").addEventListener("pointerdown", (e) => e.stopPropagation());
  $("bookmarkRibbon").onclick = (e) => toggleBookmark(e);
  $("btnBookmarkTop").onclick = (e) => toggleBookmark(e);
  $("btnPrevPage").onclick = flipPrevPage;
  $("btnNextPage").onclick = flipNextPage;
  $("btnPrevChap").onclick = () => {
    if (appState.currentChapter > 1) openChapter(appState.currentChapter - 1, 0);
  };
  $("btnNextChap").onclick = () => {
    if (appState.currentChapter < appState.totalChapters) {
      openChapter(appState.currentChapter + 1, 0);
    }
  };

  window.addEventListener("keydown", (e) => {
    if (!$("readerView").classList.contains("open")) return;
    if ($opt("imageLightboxBackdrop")?.classList.contains("open")) {
      if (e.key === "Escape") closeImageLightbox();
      return;
    }
    if ($opt("noteModalBackdrop")?.classList.contains("open")) {
      if (e.key === "Escape") closeNoteEditorModal();
      return;
    }
    const targetTag = (e.target as HTMLElement | null)?.tagName || "";
    if (targetTag === "INPUT" || targetTag === "TEXTAREA") return;

    if (e.key === "ArrowRight" || e.key === "PageDown") {
      e.preventDefault();
      flipNextPage();
    } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
      e.preventDefault();
      flipPrevPage();
    } else if (e.key === "Escape") {
      if ($opt("typoPopover")?.classList.contains("open")) toggleTypographyPopover(false);
      else if ($("drawerPanel").classList.contains("open")) closeDrawer();
      else if (appState.penTrayOpen) setPenTrayOpen(false);
      else closeReader();
    }
  });

  interface DragFlipState {
    dir: "next" | "prev" | null;
    tapZoneDir: "next" | "prev" | null;
    startX: number;
    startY: number;
    startTime: number;
    rectWidth: number;
    moved: boolean;
    session: FlipSession | null;
  }

  let dragState: DragFlipState | null = null;
  const frame = $("flipbookFrame");

  function onPointerDown(e: PointerEvent, forcedDir: "next" | "prev" | null): void {
    if (appState.prefs.scrollMode || appState.isFlipping || !appState.activeBook) return;
    if (e.button !== undefined && e.button !== 0) return;

    // Khi người dùng đang cầm Cọ Highlight hoặc Bút Note, nhường thao tác quét chuột trên mặt chữ để bôi đen văn bản
    if (appState.penTrayOpen && appState.activeAnnotationTool && !forcedDir) {
      if (e.target instanceof HTMLElement && e.target.closest(".page-content")) {
        return;
      }
    }

    const rect = frame.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    let tapZoneDir = forcedDir;
    if (!tapZoneDir) {
      if (relX > rect.width * 0.64) tapZoneDir = "next";
      else if (relX < rect.width * 0.36) tapZoneDir = "prev";
    }

    if (tapZoneDir === "next" && !canTurnNext()) return;
    if (tapZoneDir === "prev" && !canTurnPrev()) return;

    dragState = {
      dir: forcedDir,
      tapZoneDir,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      rectWidth: Math.max(260, rect.width),
      moved: false,
      session: null
    };
  }

  function onPointerMove(e: PointerEvent): void {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;

    if (!dragState.moved) {
      if (Math.abs(dx) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.4) {
        dragState = null;
        return;
      }
      const swipeDir: "next" | "prev" = dragState.dir || (dx < 0 ? "next" : "prev");
      if (swipeDir === "next" && !canTurnNext()) {
        dragState = null;
        return;
      }
      if (swipeDir === "prev" && !canTurnPrev()) {
        dragState = null;
        return;
      }
      dragState.dir = swipeDir;
      dragState.moved = true;
      dragState.session = prepareFlipSession(swipeDir);
    }

    const activeDir = dragState.dir || "next";
    const span = dragState.rectWidth * (isSinglePageLayout() ? 0.72 : 0.82);
    const raw = activeDir === "next" ? -dx / span : dx / span;
    setFlipProgress(dragState.session, Math.min(0.98, Math.max(0.01, raw)));
  }

  function onPointerUp(e: PointerEvent): void {
    if (!dragState) return;
    const st = dragState;
    dragState = null;

    if (!st.moved) {
      if (st.tapZoneDir === "next") flipNextPage();
      else if (st.tapZoneDir === "prev") flipPrevPage();
      return;
    }

    if (st.session && st.dir) {
      const elapsed = Math.max(16, performance.now() - st.startTime);
      const vx = (e.clientX - st.startX) / elapsed;
      const fastFlick = (st.dir === "next" && vx < -0.32) || (st.dir === "prev" && vx > 0.32);
      const shouldCommit = st.session.progress > 0.25 || fastFlick;
      animateFlipTo(st.session, shouldCommit ? 1 : 0, shouldCommit);
    }
  }

  $("edgeNext").addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    onPointerDown(e, "next");
  });
  $("edgePrev").addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    onPointerDown(e, "prev");
  });
  frame.addEventListener("pointerdown", (e) => onPointerDown(e, null));
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);

  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener("resize", () => {
    if (!$("readerView").classList.contains("open") || !appState.activeBook) return;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(
      () => openChapter(appState.currentChapter, appState.currentPageIdx),
      180
    );
  });
}
