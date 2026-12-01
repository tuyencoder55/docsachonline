// Mục đích: Kệ sách gỗ 3D chia theo Thể loại (5 cuốn / kệ + Xem tất cả) và bố cục 3 cột Góc đọc sách.
import {
  BOOK_CATEGORIES,
  BOOKS_PER_PAGE,
  BOOKS_PER_SHELF,
  DEMO_BOOKS_SEED,
  DEMO_SHELF_TARGET,
  READING_QUOTES,
  SHELVES_PER_PAGE,
  SPINE_PALETTES
} from "./config";
import {
  $,
  $input,
  $opt,
  appActions,
  appState,
  inferBookCategory,
  showSpineToast
} from "./state";
import { ensureReadingStats, formatDurationCompactVN, getTodayKey } from "./timer";
import type { BookItem, ShelfFilterKey, SpecBookItem } from "./types";

export function getShelfDisplayBooks(): BookItem[] {
  const realList = appState.books.concat(appState.sharedUserBooks);
  if (!DEMO_SHELF_TARGET || realList.length >= DEMO_SHELF_TARGET) return realList;
  const out = realList.slice();
  let seedIdx = 0;
  while (out.length < DEMO_SHELF_TARGET) {
    const seed = DEMO_BOOKS_SEED[seedIdx % DEMO_BOOKS_SEED.length];
    const demoNum = out.length + 1;
    out.push({
      id: "demo-" + demoNum,
      title: seed.title.trim(),
      author: seed.author,
      year: seed.year,
      category: seed.category,
      chapters: seed.chapters,
      blurb: seed.blurb,
      isDemo: true
    });
    seedIdx++;
  }
  return out;
}

export function updateLibraryHeaderCount(): void {
  const realCount = appState.books.length + appState.sharedUserBooks.length;
  const displayCount = getShelfDisplayBooks().length;
  const el = $opt("libraryStatus");
  if (!el) return;
  if (displayCount > realCount) {
    el.textContent = `${displayCount} cuốn trên kệ (${realCount} sách thật · ${displayCount - realCount} sách mẫu)`;
  } else {
    el.textContent = `${realCount} cuốn sách trên kệ`;
  }
}

export function splitTitleToLines(rawTitle: string): string[] {
  const clean = (rawTitle || "").trim().toUpperCase();
  const words = clean.split(/\s+/).filter(Boolean);
  if (clean.length <= 12 || words.length <= 2) return [clean];

  let bestSplit = Math.ceil(words.length / 2);
  let bestDiff = 999;
  for (let i = 1; i < words.length; i++) {
    const l1 = words.slice(0, i).join(" ").length;
    const l2 = words.slice(i).join(" ").length;
    const diff = Math.abs(l1 - l2);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i;
    }
  }
  return [words.slice(0, bestSplit).join(" "), words.slice(bestSplit).join(" ")];
}

export function toSpecBookObject(b: BookItem, idx: number): SpecBookItem {
  const pal = SPINE_PALETTES[idx % SPINE_PALETTES.length];
  return {
    id: b.id,
    lines: Array.isArray(b.lines) && b.lines.length ? b.lines : splitTitleToLines(b.title),
    title: b.title,
    author: (b.author || "KHÔNG RÕ").toUpperCase(),
    rawAuthor: b.author || "Không rõ tác giả",
    year: b.year || (b.added ? b.added.slice(0, 4) : "2026"),
    category: inferBookCategory(b),
    chapters: b.chapters || 12,
    chars: b.chars || 0,
    blurb: b.blurb || "",
    contributor: b.contributor || "",
    bg: b.bg || pal.bg,
    fg: b.fg || pal.fg,
    cover: b.cover || "",
    sky: b.sky || pal.sky,
    hill: b.hill || pal.hill,
    sun: b.sun || pal.sun,
    isDemo: Boolean(b.isDemo),
    realBook: b.isDemo ? null : b
  };
}

export function matchShelfFilter(b: BookItem, filterKey: ShelfFilterKey): boolean {
  const key = String(b.id);
  if (filterKey === "library") return !b.isDemo;
  if (filterKey === "reading") return Boolean(!b.isDemo && appState.prefs.progress && appState.prefs.progress[key]);
  if (filterKey === "bookmarked") {
    return Boolean(!b.isDemo && appState.prefs.bookmarks && (appState.prefs.bookmarks[key] || []).length > 0);
  }
  return true;
}

export function renderShelfLeftRail(allItems: SpecBookItem[]): void {
  const leftBox = $opt("shelfLeftRail");
  if (!leftBox) return;
  leftBox.textContent = "";

  const realItems = allItems.filter((it) => !it.isDemo);
  const readingItems = realItems.filter((it) => appState.prefs.progress && appState.prefs.progress[String(it.id)]);
  const bookmarkedItems = realItems.filter(
    (it) => appState.prefs.bookmarks && (appState.prefs.bookmarks[String(it.id)] || []).length > 0
  );

  // 1. Thẻ Đọc tiếp cuốn gần nhất
  const targetContinue =
    realItems.find((it) => String(it.id) === String(appState.prefs.lastBookId)) ||
    readingItems[0] ||
    realItems[0];

  if (targetContinue && targetContinue.realBook) {
    const contCard = document.createElement("div");
    contCard.className = "rail-card";

    const prog = (appState.prefs.progress && appState.prefs.progress[String(targetContinue.id)]) || null;
    const eyebrow = document.createElement("div");
    eyebrow.className = "rail-eyebrow";
    eyebrow.textContent = prog ? "📖 Đang đọc dở" : "✨ Sẵn sàng mở đọc";

    const row = document.createElement("div");
    row.className = "rail-continue-row";

    const miniCover = document.createElement("div");
    miniCover.className = "mini-cover-3d";
    miniCover.style.setProperty("--spine-bg", targetContinue.bg);
    if (targetContinue.cover) {
      const img = document.createElement("img");
      img.src = targetContinue.cover;
      img.alt = "";
      miniCover.append(img);
    }

    const info = document.createElement("div");
    info.style.minWidth = "0";
    const tEl = document.createElement("div");
    tEl.className = "rail-book-title";
    tEl.textContent = targetContinue.title;
    const aEl = document.createElement("div");
    aEl.className = "rail-book-author";
    aEl.textContent = targetContinue.rawAuthor;
    info.append(tEl, aEl);
    row.append(miniCover, info);

    const totalChap = Math.max(1, targetContinue.chapters || 1);
    const curChap = prog ? Math.min(prog.chapter || 1, totalChap) : 1;
    const pct = prog ? Math.max(6, Math.round((curChap / totalChap) * 100)) : 0;

    const progMeta = document.createElement("div");
    progMeta.className = "rail-prog-meta";
    const pLeft = document.createElement("span");
    pLeft.textContent = prog ? `Chương ${curChap} / ${totalChap}` : `${totalChap} chương`;
    const pRight = document.createElement("span");
    pRight.textContent = prog ? `${pct}%` : "Chưa mở";
    progMeta.append(pLeft, pRight);

    const progBar = document.createElement("div");
    progBar.className = "rail-prog-bar";
    const progFill = document.createElement("div");
    progFill.className = "rail-prog-fill";
    progFill.style.width = `${prog ? pct : 4}%`;
    progBar.append(progFill);

    const bookToOpen = targetContinue.realBook;
    const btnRead = document.createElement("button");
    btnRead.type = "button";
    btnRead.className = "btn-primary rail-btn-full";
    btnRead.textContent = prog ? `Đọc tiếp chương ${curChap} →` : "Mở đọc 3D ngay →";
    btnRead.onclick = () => {
      void appActions.openBook(bookToOpen);
    };

    contCard.append(eyebrow, row, progMeta, progBar, btnRead);
    leftBox.append(contCard);
  }

  // 2. Thẻ Danh mục Thể loại
  const catCard = document.createElement("div");
  catCard.className = "rail-card";
  const cHead = document.createElement("h3");
  cHead.className = "rail-heading";
  cHead.textContent = "Thể loại sách";

  const cList = document.createElement("div");
  cList.className = "rail-filter-list";

  const allCatBtn = document.createElement("button");
  allCatBtn.type = "button";
  allCatBtn.className =
    "rail-filter-btn" + (!appState.selectedShelfCategory && appState.currentShelfFilter === "all" ? " active" : "");
  const allCatLbl = document.createElement("span");
  allCatLbl.textContent = "📚 Tất cả thể loại";
  const allCatCnt = document.createElement("span");
  allCatCnt.className = "rail-filter-count";
  allCatCnt.textContent = String(allItems.length);
  allCatBtn.append(allCatLbl, allCatCnt);
  allCatBtn.onclick = () => {
    appState.selectedShelfCategory = null;
    appState.currentShelfFilter = "all";
    appState.currentShelfPage = 1;
    appState.pulledBookId = null;
    renderBookshelf();
  };
  cList.append(allCatBtn);

  BOOK_CATEGORIES.forEach((catName) => {
    const cntVal = allItems.filter((x) => x.category === catName).length;
    if (!cntVal) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rail-filter-btn" + (appState.selectedShelfCategory === catName ? " active" : "");
    const lbl = document.createElement("span");
    lbl.textContent = catName;
    const cnt = document.createElement("span");
    cnt.className = "rail-filter-count";
    cnt.textContent = String(cntVal);
    b.append(lbl, cnt);
    b.onclick = () => {
      appState.selectedShelfCategory = catName;
      appState.currentShelfPage = 1;
      appState.pulledBookId = null;
      renderBookshelf();
    };
    cList.append(b);
  });

  catCard.append(cHead, cList);
  leftBox.append(catCard);

  // 3. Thẻ Góc đọc cá nhân & Thời gian đọc
  const filterCard = document.createElement("div");
  filterCard.className = "rail-card";
  const fHead = document.createElement("h3");
  fHead.className = "rail-heading";
  fHead.textContent = "Góc đọc của bạn";

  const stats = ensureReadingStats();
  const todaySec = stats.daily[getTodayKey()] || 0;
  const totalBookmarks = Object.values(appState.prefs.bookmarks || {}).reduce(
    (acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0),
    0
  );
  const totalNotes = Object.values(appState.prefs.annotations || {}).reduce(
    (acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0),
    0
  );
  const totalInkPages = Object.values(appState.prefs.inkStrokes || {}).reduce((acc, arr) => {
    if (!Array.isArray(arr)) return acc;
    const pageSet = new Set(arr.map((s) => `${s.chapter}:${s.page}`));
    return acc + pageSet.size;
  }, 0);

  const grid = document.createElement("div");
  grid.className = "rail-mini-stats";

  const t1 = document.createElement("div");
  t1.className = "rail-stat-tile";
  const t1n = document.createElement("div");
  t1n.className = "rail-stat-num";
  t1n.style.fontSize = "15.5px";
  t1n.textContent = formatDurationCompactVN(stats.totalSeconds || 0);
  const t1l = document.createElement("div");
  t1l.className = "rail-stat-lbl";
  t1l.textContent = `Đã đọc (Hôm nay: ${formatDurationCompactVN(todaySec)})`;
  t1.append(t1n, t1l);

  const t2 = document.createElement("div");
  t2.className = "rail-stat-tile";
  const t2n = document.createElement("div");
  t2n.className = "rail-stat-num";
  t2n.style.fontSize = "15.5px";
  t2n.textContent = `${totalBookmarks + totalNotes + totalInkPages} mục`;
  const t2l = document.createElement("div");
  t2l.className = "rail-stat-lbl";
  t2l.textContent = "Dấu trang & Ghi chú";
  t2.append(t2n, t2l);

  grid.append(t1, t2);

  const fList = document.createElement("div");
  fList.className = "rail-filter-list";
  fList.style.marginBottom = "10px";
  const filters: Array<{ key: ShelfFilterKey; label: string; count: number }> =
    DEMO_SHELF_TARGET > 0
      ? [
          { key: "library", label: "🏛 Sách thật hiện có", count: realItems.length },
          { key: "reading", label: "📖 Đang đọc dở", count: readingItems.length },
          { key: "bookmarked", label: "🔖 Đã lưu dấu trang", count: bookmarkedItems.length }
        ]
      : [
          { key: "reading", label: "📖 Đang đọc dở", count: readingItems.length },
          { key: "bookmarked", label: "🔖 Đã lưu dấu trang", count: bookmarkedItems.length }
        ];

  filters.forEach((f) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rail-filter-btn" + (appState.currentShelfFilter === f.key ? " active" : "");
    const lbl = document.createElement("span");
    lbl.textContent = f.label;
    const cnt = document.createElement("span");
    cnt.className = "rail-filter-count";
    cnt.textContent = String(f.count);
    b.append(lbl, cnt);
    b.onclick = () => {
      appState.currentShelfFilter = appState.currentShelfFilter === f.key ? "all" : f.key;
      appState.selectedShelfCategory = null;
      appState.currentShelfPage = 1;
      appState.pulledBookId = null;
      renderBookshelf();
    };
    fList.append(b);
  });

  const btnAdd = document.createElement("button");
  btnAdd.type = "button";
  btnAdd.className = "icon-btn rail-btn-full";
  btnAdd.textContent = "＋ Tải thêm sách PDF / TXT";
  btnAdd.onclick = () => appActions.switchMainTab("mybooks");

  filterCard.append(fHead, grid, fList, btnAdd);
  leftBox.append(filterCard);
}

export function renderShelfRightRail(filteredItems: SpecBookItem[]): void {
  const rightBox = $opt("shelfRightRail");
  if (!rightBox) return;
  rightBox.textContent = "";

  const item =
    (appState.inspectedBookItem &&
      filteredItems.find((x) => String(x.id) === String(appState.inspectedBookItem?.id))) ||
    filteredItems[0] ||
    null;

  const spotCard = document.createElement("div");
  spotCard.className = "rail-card";

  const eyebrow = document.createElement("div");
  eyebrow.className = "rail-eyebrow";
  eyebrow.textContent = "🔍 Chi tiết cuốn sách";
  spotCard.append(eyebrow);

  if (item) {
    const stage = document.createElement("div");
    stage.className = "spotlight-cover-stage";
    const book3d = document.createElement("div");
    book3d.className = "spotlight-book-3d";
    book3d.style.setProperty("--spine-bg", item.bg);
    book3d.style.setProperty("--spine-fg", item.fg);

    if (item.cover) {
      const img = document.createElement("img");
      img.src = item.cover;
      img.alt = "";
      book3d.append(img);
    } else {
      const cTitle = document.createElement("div");
      cTitle.className = "spotlight-cover-art-title";
      cTitle.textContent = item.title;
      const cAuthor = document.createElement("div");
      cAuthor.className = "spotlight-cover-art-author";
      cAuthor.textContent = item.rawAuthor;
      book3d.append(cTitle, cAuthor);
    }
    stage.append(book3d);

    const titleEl = document.createElement("h3");
    titleEl.className = "spotlight-title";
    titleEl.textContent = item.title;

    const authorEl = document.createElement("div");
    authorEl.className = "spotlight-author";
    authorEl.textContent = `${item.rawAuthor} · ${item.year}`;

    const chips = document.createElement("div");
    chips.className = "spotlight-chips";

    const catChip = document.createElement("span");
    catChip.className = "spotlight-chip";
    catChip.textContent = item.category || "Chưa phân loại";

    const typeChip = document.createElement("span");
    typeChip.className = "spotlight-chip" + (item.isDemo ? "" : " real");
    typeChip.textContent = item.isDemo
      ? "Sách mẫu UI"
      : item.realBook?.kind === "comic"
        ? "🎨 Truyện tranh"
        : item.realBook?.kind === "illustrated"
          ? "🖼 Sách minh họa"
          : "Sẵn sàng đọc 3D";

    const chapChip = document.createElement("span");
    chapChip.className = "spotlight-chip";
    chapChip.textContent = `${item.chapters || 12} chương`;

    chips.append(catChip, typeChip, chapChip);

    const blurb = document.createElement("div");
    blurb.className = "spotlight-blurb";
    if (item.blurb) {
      blurb.textContent = item.blurb;
    } else if (item.contributor) {
      blurb.textContent = `Tác phẩm được đóng góp lên kệ chung bởi ${item.contributor}. Bấm mở đọc để lật từng trang giấy 3D.`;
    } else {
      blurb.textContent =
        "Ấn phẩm trong kho sách cá nhân, đã tách chương sạch sẽ và hỗ trợ lật trang 3D, lưu dấu trang tự động.";
    }

    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = (item.isDemo ? "icon-btn" : "btn-primary") + " rail-btn-full";
    actionBtn.textContent = item.isDemo ? "✨ Nhấc thử trên kệ gỗ" : "📖 Mở đọc lật trang 3D →";
    actionBtn.onclick = () => {
      if (item.realBook) void appActions.openBook(item.realBook);
      else togglePullBook(item);
    };

    const hint = document.createElement("div");
    hint.className = "spotlight-hint";
    hint.textContent = "Rê chuột qua gáy sách trên kệ để xem nhanh";

    spotCard.append(stage, titleEl, authorEl, chips, blurb, actionBtn, hint);
  } else {
    const emptyP = document.createElement("div");
    emptyP.className = "spotlight-hint";
    emptyP.textContent = "Chưa có cuốn sách nào trong mục lọc này.";
    spotCard.append(emptyP);
  }
  rightBox.append(spotCard);

  // 2. Thẻ Gợi ý ngẫu nhiên
  const randCard = document.createElement("div");
  randCard.className = "rail-card";
  const rHead = document.createElement("h3");
  rHead.className = "rail-heading";
  rHead.textContent = "Hôm nay đọc gì?";

  const quoteEl = document.createElement("p");
  quoteEl.className = "rail-quote-text";
  quoteEl.textContent = READING_QUOTES[appState.currentQuoteIdx % READING_QUOTES.length];

  const randBtn = document.createElement("button");
  randBtn.type = "button";
  randBtn.className = "icon-btn rail-btn-full";
  randBtn.textContent = "🎲 Chọn ngẫu nhiên 1 cuốn";
  randBtn.disabled = filteredItems.length === 0;
  randBtn.onclick = () => {
    if (!filteredItems.length) return;
    let pool = filteredItems;
    if (filteredItems.length > 1 && appState.inspectedBookItem) {
      pool = filteredItems.filter((x) => String(x.id) !== String(appState.inspectedBookItem?.id));
    }
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const pickIdx = filteredItems.findIndex((x) => String(x.id) === String(pick.id));
    appState.currentQuoteIdx = (appState.currentQuoteIdx + 1) % READING_QUOTES.length;
    appState.currentShelfPage = Math.floor(Math.max(0, pickIdx) / BOOKS_PER_PAGE) + 1;
    appState.pulledBookId = pick.id;
    appState.inspectedBookItem = pick;
    renderBookshelf();
    showSpineToast(`🎲 Gợi ý cho bạn: ${pick.title} — ${pick.rawAuthor}`);
  };

  randCard.append(rHead, quoteEl, randBtn);
  rightBox.append(randCard);
}

export function inspectSpineItem(item: SpecBookItem, filteredItems: SpecBookItem[]): void {
  if (appState.inspectedBookItem && String(appState.inspectedBookItem.id) === String(item.id)) return;
  appState.inspectedBookItem = item;
  renderShelfRightRail(filteredItems);
}

export function renderBookshelf(): void {
  const q = ($input("searchInput")?.value || "").trim().toLowerCase();
  const allShelfBooks = getShelfDisplayBooks();
  const allSpecItems = allShelfBooks.map((b, i) => toSpecBookObject(b, i));

  const filteredItems = allSpecItems.filter((item, idx) => {
    const rawBook = allShelfBooks[idx];
    if (appState.selectedShelfCategory && item.category !== appState.selectedShelfCategory) return false;
    if (!matchShelfFilter(rawBook, appState.currentShelfFilter)) return false;
    if (!q) return true;
    return (
      (item.title || "").toLowerCase().includes(q) ||
      (item.rawAuthor || "").toLowerCase().includes(q) ||
      (item.category || "").toLowerCase().includes(q) ||
      (item.contributor || "").toLowerCase().includes(q)
    );
  });

  if (
    !appState.inspectedBookItem ||
    !filteredItems.some((x) => String(x.id) === String(appState.inspectedBookItem?.id))
  ) {
    appState.inspectedBookItem = filteredItems[0] || null;
  }

  renderShelfLeftRail(allSpecItems);
  renderShelfRightRail(filteredItems);

  const shelvesBox = $("shelvesContainer");
  shelvesBox.textContent = "";

  if (appState.selectedShelfCategory) {
    const banner = document.createElement("div");
    banner.className = "shelf-cat-banner";
    const leftInfo = document.createElement("div");
    const bTitle = document.createElement("div");
    bTitle.className = "shelf-cat-banner-title";
    bTitle.textContent = `📂 ${appState.selectedShelfCategory} (${filteredItems.length} cuốn)`;
    leftInfo.append(bTitle);

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "shelf-cat-more-btn";
    backBtn.textContent = "← Xem tất cả thể loại";
    backBtn.onclick = () => {
      appState.selectedShelfCategory = null;
      appState.currentShelfPage = 1;
      appState.pulledBookId = null;
      renderBookshelf();
    };
    banner.append(leftInfo, backBtn);
    shelvesBox.append(banner);
  }

  if (filteredItems.length === 0) {
    const emptyMsg = document.createElement("div");
    emptyMsg.className = "rail-card shelf-empty-msg";
    emptyMsg.textContent = "Không có cuốn sách nào trong mục này.";
    shelvesBox.append(emptyMsg);
    return;
  }

  const isCategoryOverviewMode =
    !appState.selectedShelfCategory && !q && appState.currentShelfFilter === "all";

  if (isCategoryOverviewMode) {
    const catGroups: Array<{ category: string; items: SpecBookItem[] }> = [];
    BOOK_CATEGORIES.forEach((catName) => {
      const items = filteredItems.filter((it) => it.category === catName);
      if (items.length > 0) catGroups.push({ category: catName, items });
    });
    filteredItems.forEach((it) => {
      if (!BOOK_CATEGORIES.includes(it.category)) {
        let g = catGroups.find((x) => x.category === it.category);
        if (!g) {
          g = { category: it.category, items: [] };
          catGroups.push(g);
        }
        g.items.push(it);
      }
    });

    const totalCatPages = Math.max(1, Math.ceil(catGroups.length / SHELVES_PER_PAGE));
    if (appState.currentShelfPage > totalCatPages) appState.currentShelfPage = totalCatPages;
    if (appState.currentShelfPage < 1) appState.currentShelfPage = 1;

    const startCat = (appState.currentShelfPage - 1) * SHELVES_PER_PAGE;
    const pageGroups = catGroups.slice(startCat, startCat + SHELVES_PER_PAGE);

    pageGroups.forEach((grp) => {
      const shelfSec = document.createElement("section");
      shelfSec.className = "shelf-section";
      shelfSec.setAttribute("aria-label", "Kệ thể loại " + grp.category);

      const catHead = document.createElement("div");
      catHead.className = "shelf-cat-header";
      const titleWrap = document.createElement("div");
      titleWrap.className = "shelf-cat-title-wrap";
      const hEl = document.createElement("h2");
      hEl.className = "shelf-cat-title";
      hEl.textContent = grp.category;
      const cntBadge = document.createElement("span");
      cntBadge.className = "shelf-cat-count";
      cntBadge.textContent = `${grp.items.length} cuốn`;
      titleWrap.append(hEl, cntBadge);

      const btnAll = document.createElement("button");
      btnAll.type = "button";
      btnAll.className = "shelf-cat-more-btn";
      btnAll.textContent = "Xem tất cả →";
      btnAll.onclick = () => {
        appState.selectedShelfCategory = grp.category;
        appState.currentShelfPage = 1;
        appState.pulledBookId = null;
        renderBookshelf();
        $("shelfView").scrollIntoView({ behavior: "smooth", block: "start" });
      };
      catHead.append(titleWrap, btnAll);

      const scrollWrap = document.createElement("div");
      scrollWrap.className = "shelf-scroll";
      const rack = document.createElement("div");
      rack.className = "spines-rack";

      grp.items.slice(0, BOOKS_PER_SHELF).forEach((item) => {
        const card = createBookCard(item);
        card.addEventListener("mouseenter", () => inspectSpineItem(item, filteredItems));
        card.addEventListener("focus", () => inspectSpineItem(item, filteredItems));
        rack.append(card);
      });

      scrollWrap.append(rack);
      const plank = document.createElement("div");
      plank.className = "wood-plank";
      shelfSec.append(catHead, scrollWrap, plank);
      shelvesBox.append(shelfSec);
    });

    if (totalCatPages > 1) {
      const pagWrap = document.createElement("nav");
      pagWrap.className = "shelf-pagination";
      pagWrap.setAttribute("aria-label", "Phân trang nhóm thể loại");

      const controls = document.createElement("div");
      controls.className = "shelf-page-controls";
      const goCatPage = (p: number) => {
        if (p < 1 || p > totalCatPages || p === appState.currentShelfPage) return;
        appState.currentShelfPage = p;
        appState.pulledBookId = null;
        renderBookshelf();
        $("shelfView").scrollIntoView({ behavior: "smooth", block: "start" });
      };

      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "shelf-page-btn";
      prevBtn.textContent = "‹ Trước";
      prevBtn.disabled = appState.currentShelfPage <= 1;
      prevBtn.onclick = () => goCatPage(appState.currentShelfPage - 1);
      controls.append(prevBtn);

      for (let p = 1; p <= totalCatPages; p++) {
        const pageBtn = document.createElement("button");
        pageBtn.type = "button";
        pageBtn.className = "shelf-page-btn" + (p === appState.currentShelfPage ? " active" : "");
        pageBtn.textContent = String(p);
        pageBtn.onclick = () => goCatPage(p);
        controls.append(pageBtn);
      }

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "shelf-page-btn";
      nextBtn.textContent = "Sau ›";
      nextBtn.disabled = appState.currentShelfPage >= totalCatPages;
      nextBtn.onclick = () => goCatPage(appState.currentShelfPage + 1);
      controls.append(nextBtn);

      const summary = document.createElement("div");
      summary.className = "shelf-page-summary";
      summary.textContent = `Trang kệ ${appState.currentShelfPage} / ${totalCatPages} · ${catGroups.length} thể loại (${filteredItems.length} cuốn)`;
      pagWrap.append(controls, summary);
      shelvesBox.append(pagWrap);
    }
    return;
  }

  const totalItems = filteredItems.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / BOOKS_PER_PAGE));
  if (appState.currentShelfPage > totalPages) appState.currentShelfPage = totalPages;
  if (appState.currentShelfPage < 1) appState.currentShelfPage = 1;

  const startIdx = (appState.currentShelfPage - 1) * BOOKS_PER_PAGE;
  const pageItems = filteredItems.slice(startIdx, startIdx + BOOKS_PER_PAGE);

  const shelfCount = Math.ceil(pageItems.length / BOOKS_PER_SHELF);
  for (let s = 0; s < shelfCount; s++) {
    const rowItems = pageItems.slice(s * BOOKS_PER_SHELF, (s + 1) * BOOKS_PER_SHELF);
    const shelfSec = document.createElement("section");
    shelfSec.className = "shelf-section";
    shelfSec.setAttribute("aria-label", "Kệ sách tầng " + (s + 1));

    const scrollWrap = document.createElement("div");
    scrollWrap.className = "shelf-scroll";
    const rack = document.createElement("div");
    rack.className = "spines-rack";

    rowItems.forEach((item) => {
      const card = createBookCard(item);
      card.addEventListener("mouseenter", () => inspectSpineItem(item, filteredItems));
      card.addEventListener("focus", () => inspectSpineItem(item, filteredItems));
      rack.append(card);
    });

    scrollWrap.append(rack);
    const plank = document.createElement("div");
    plank.className = "wood-plank";
    shelfSec.append(scrollWrap, plank);
    shelvesBox.append(shelfSec);
  }

  if (totalPages > 1) {
    const pagWrap = document.createElement("nav");
    pagWrap.className = "shelf-pagination";
    pagWrap.setAttribute("aria-label", "Phân trang kệ sách");

    const controls = document.createElement("div");
    controls.className = "shelf-page-controls";

    const goToPage = (p: number) => {
      if (p < 1 || p > totalPages || p === appState.currentShelfPage) return;
      appState.currentShelfPage = p;
      appState.pulledBookId = null;
      appState.inspectedBookItem = filteredItems[(p - 1) * BOOKS_PER_PAGE] || null;
      renderBookshelf();
      $("shelfView").scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "shelf-page-btn";
    prevBtn.textContent = "‹ Trước";
    prevBtn.disabled = appState.currentShelfPage <= 1;
    prevBtn.onclick = () => goToPage(appState.currentShelfPage - 1);
    controls.append(prevBtn);

    for (let p = 1; p <= totalPages; p++) {
      const pageBtn = document.createElement("button");
      pageBtn.type = "button";
      pageBtn.className = "shelf-page-btn" + (p === appState.currentShelfPage ? " active" : "");
      pageBtn.textContent = String(p);
      pageBtn.setAttribute("aria-current", p === appState.currentShelfPage ? "page" : "false");
      pageBtn.onclick = () => goToPage(p);
      controls.append(pageBtn);
    }

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "shelf-page-btn";
    nextBtn.textContent = "Sau ›";
    nextBtn.disabled = appState.currentShelfPage >= totalPages;
    nextBtn.onclick = () => goToPage(appState.currentShelfPage + 1);
    controls.append(nextBtn);

    const summary = document.createElement("div");
    summary.className = "shelf-page-summary";
    const endIdx = Math.min(startIdx + pageItems.length, totalItems);
    summary.textContent = `Trang ${appState.currentShelfPage} / ${totalPages} · Hiển thị ${startIdx + 1}–${endIdx} / ${totalItems} cuốn`;

    pagWrap.append(controls, summary);
    shelvesBox.append(pagWrap);
  }
}

export function togglePullBook(item: SpecBookItem): void {
  if (item.isDemo) {
    appState.pulledBookId = String(appState.pulledBookId) === String(item.id) ? null : item.id;
    document.querySelectorAll<HTMLElement>(".spine-book").forEach((btn) => {
      const isPressed = String(btn.dataset.id) === String(appState.pulledBookId);
      btn.setAttribute("aria-pressed", isPressed ? "true" : "false");
      btn.classList.toggle("pulled", isPressed);
    });
    if (appState.pulledBookId) {
      showSpineToast(`📖 Sách mẫu xem thử UI: ${item.title} — ${item.author}`);
    }
    return;
  }

  appState.pulledBookId = item.id;
  document.querySelectorAll<HTMLElement>(".spine-book").forEach((btn) => {
    const isPressed = String(btn.dataset.id) === String(appState.pulledBookId);
    btn.setAttribute("aria-pressed", isPressed ? "true" : "false");
    btn.classList.toggle("pulled", isPressed);
  });

  const reducedMotion =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const delay = reducedMotion ? 0 : 420;

  setTimeout(() => {
    if (item.realBook) {
      void appActions.openBook(item.realBook);
    }
  }, delay);
}

export function createBookCard(item: SpecBookItem): HTMLButtonElement {
  const fullTitle = item.title || item.lines.join(" ");
  const isPressed = String(appState.pulledBookId) === String(item.id);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "spine-book" + (isPressed ? " pulled" : "");
  btn.dataset.id = String(item.id);
  btn.setAttribute("aria-label", `${fullTitle}, ${item.author}, ${item.year}`);
  btn.setAttribute("aria-pressed", isPressed ? "true" : "false");
  btn.style.setProperty("--spine-bg", item.bg);
  btn.style.setProperty("--spine-fg", item.fg);

  btn.onclick = () => togglePullBook(item);

  const thumbBox = document.createElement("div");
  thumbBox.className = "spine-thumb-box";
  if (item.cover) {
    const img = document.createElement("img");
    img.className = "spine-thumb-img";
    img.src = item.cover;
    img.alt = "";
    img.loading = "lazy";
    thumbBox.append(img);
  } else {
    const art = document.createElement("div");
    art.className = "spine-thumb-art";
    art.style.setProperty("--art-sky", item.sky || "#E8C574");
    art.style.setProperty("--art-hill", item.hill || "#4A5D23");
    art.style.setProperty("--art-sun", item.sun || "#FFF7B2");

    const sun = document.createElement("div");
    sun.className = "spine-art-sun";
    const hillBack = document.createElement("div");
    hillBack.className = "spine-art-hill-back";
    const hillFront = document.createElement("div");
    hillFront.className = "spine-art-hill-front";
    art.append(sun, hillBack, hillFront);
    thumbBox.append(art);
  }

  if (item.realBook) {
    if (item.realBook.kind === "comic") {
      const cBadge = document.createElement("span");
      cBadge.className = "spine-comic-badge";
      cBadge.textContent = "TRUYỆN";
      thumbBox.append(cBadge);
    }
    const key = String(item.realBook.id);
    const prog = appState.prefs.progress && appState.prefs.progress[key];
    if (prog) {
      const pill = document.createElement("span");
      pill.className = "spine-reading-pill";
      pill.textContent = "Ch." + prog.chapter;
      thumbBox.append(pill);
    }
    const bms = (appState.prefs.bookmarks && appState.prefs.bookmarks[key]) || [];
    if (bms.length > 0) {
      const flag = document.createElement("span");
      flag.className = "spine-bookmark-flag";
      flag.title = `${bms.length} dấu trang`;
      btn.append(flag);
    }
  }

  const titleZone = document.createElement("div");
  titleZone.className = "spine-title-zone";
  const vTitle = document.createElement("div");
  vTitle.className = "spine-vertical-title";

  const maxLineLen = Math.max(...item.lines.map((l) => l.length));
  if (maxLineLen > 16) vTitle.style.fontSize = "11.5px";
  else if (maxLineLen > 12) vTitle.style.fontSize = "12.8px";

  item.lines.forEach((lineText) => {
    const lineEl = document.createElement("span");
    lineEl.className = "spine-title-line";
    lineEl.textContent = lineText;
    vTitle.append(lineEl);
  });
  titleZone.append(vTitle);

  const bottomZone = document.createElement("div");
  bottomZone.className = "spine-bottom-zone";
  const authorEl = document.createElement("div");
  authorEl.className = "spine-author";
  authorEl.textContent = item.author;
  if (item.author.length > 12) authorEl.style.fontSize = "7.5px";
  bottomZone.append(authorEl);

  if (item.contributor) {
    const contribEl = document.createElement("div");
    contribEl.className = "spine-contributor";
    contribEl.textContent = "Đóng góp: " + item.contributor;
    bottomZone.append(contribEl);
  }

  const yearBox = document.createElement("div");
  yearBox.className = "spine-year-box";
  yearBox.textContent = item.year;
  bottomZone.append(yearBox);

  btn.append(thumbBox, titleZone, bottomZone);
  return btn;
}
