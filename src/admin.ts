// Mục đích: Bảng điều khiển Quản trị viên (Dashboard 6 phân mục, KPI trực tuyến, quản lý sách & tài khoản SaaS).
import {
  ADMIN_CATALOG_PER_PAGE,
  ADMIN_SEC_META,
  DEFAULT_RESET_PASSWORD,
  SITE_VISITS_KEY,
  SPINE_PALETTES
} from "./config";
import {
  deleteUserBook,
  loadLocalFeedbacks,
  loadSupabaseBooksAndProgress,
  previewUserBookContent,
  renderAdminFeedbacks,
  saveLocalUserBooks
} from "./feedback";
import {
  $,
  $input,
  $opt,
  $select,
  appActions,
  appState,
  formatFriendlyAuthError,
  formatPrettyName,
  formatShortDateVN,
  getProfileFullName,
  getProfileUsername,
  isAdminUser,
  normalizeInternalPassword,
  showSpineToast
} from "./state";
import {
  ensureReadingStats,
  formatDurationCompactVN,
  getLivePresenceSummary
} from "./timer";
import type {
  AdminSectionKey,
  BookItem,
  FeedbackItem,
  UserBookRecord,
  UserProfile
} from "./types";

interface UnifiedCatalogRow {
  uid: string;
  code: string;
  isStatic: boolean;
  title: string;
  author: string;
  cover: string;
  bg: string;
  sourceLabel: string;
  contributor: string;
  chapters: number;
  chars: number;
  sizeKb: number;
  reads: number;
  status: string;
  onShelf: boolean;
  addedDate: string;
  rawStatic: BookItem | null;
  rawUser: UserBookRecord | null;
}

export function switchAdminSection(sec: AdminSectionKey | string | null): void {
  const nextSec = ((sec || "overview") as AdminSectionKey) in ADMIN_SEC_META
    ? (sec as AdminSectionKey)
    : "overview";
  appState.activeAdminSection = nextSec;
  const meta = ADMIN_SEC_META[nextSec] || ADMIN_SEC_META.overview;
  $("adminPageTitle").textContent = meta.title;
  $("adminPageDesc").textContent = meta.desc || "";
  $("adminPageDesc").style.display = meta.desc ? "block" : "none";
  $("adminPageTitle").style.marginBottom = meta.desc ? "3px" : "0";

  document.querySelectorAll("[data-admin-sec]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-admin-sec") === nextSec);
  });

  $("adminPaneOverview").classList.toggle("active", nextSec === "overview");
  const catPane = $opt("adminPaneCatalog");
  if (catPane) catPane.classList.toggle("active", nextSec === "catalog");
  $("adminPaneModeration").classList.toggle("active", nextSec === "moderation");
  $("adminPaneUsers").classList.toggle("active", nextSec === "users");
  $("adminPaneFeedbacks").classList.toggle("active", nextSec === "feedbacks");
  $("adminPaneLibrary").classList.toggle("active", nextSec === "library");
}

export function renderAdminCatalogTable(
  allBooks: UserBookRecord[],
  allProfiles: UserProfile[],
  readCounts: Record<string, number>
): void {
  const wrap = $opt("adminCatalogTableWrap");
  const pagBox = $opt("adminCatalogPagination");
  if (!wrap) return;
  wrap.textContent = "";
  if (pagBox) pagBox.textContent = "";

  const profileMap: Record<string, UserProfile> = {};
  (allProfiles || []).forEach((p) => {
    profileMap[p.id] = p;
  });

  const unified: UnifiedCatalogRow[] = [];
  appState.books.forEach((b, idx) => {
    const pal = SPINE_PALETTES[idx % SPINE_PALETTES.length];
    const bKey = `lib:${b.id}`;
    unified.push({
      uid: bKey,
      code: `#${b.id}`,
      isStatic: true,
      title: b.title || "Chưa đặt tên",
      author: b.author || "Không rõ",
      cover: b.cover || "",
      bg: pal.bg,
      sourceLabel: "Kho gốc (Repo)",
      contributor: b.source || "local",
      chapters: b.chapters || 1,
      chars: b.chars || 0,
      sizeKb: Math.max(1, Math.round(((b.chars || 0) * 1.3) / 1024)),
      reads: readCounts[bKey] || 0,
      status: "static_shelf",
      onShelf: true,
      addedDate: b.added || "2026-11-27",
      rawStatic: b,
      rawUser: null
    });
  });

  (allBooks || []).forEach((u, idx) => {
    const pal = SPINE_PALETTES[(appState.books.length + idx) % SPINE_PALETTES.length];
    const bKey = `u:${u.id}`;
    const ownerProf = profileMap[u.owner_id];
    const ownerTag = ownerProf ? `@${getProfileUsername(ownerProf)}` : "";
    unified.push({
      uid: bKey,
      code: `U-${String(u.id).slice(0, 5).toUpperCase()}`,
      isStatic: false,
      title: u.title || "Chưa đặt tên",
      author: u.author || "Không rõ",
      cover: "",
      bg: pal.bg,
      sourceLabel: "Thành viên gửi",
      contributor:
        (u.contributor || (ownerProf ? getProfileFullName(ownerProf) : "Bạn đọc")) +
        (ownerTag ? ` (${ownerTag})` : ""),
      chapters: u.chapters || 1,
      chars: u.chars || 0,
      sizeKb: Math.max(1, Math.round((u.size_bytes || u.chars || 0) / 1024)),
      reads: readCounts[bKey] || 0,
      status: u.shared && u.status === "approved" ? "shared" : u.status || "pending",
      onShelf: Boolean(u.shared && u.status === "approved"),
      addedDate: (u.created_at || "2026-11-28").slice(0, 10),
      rawStatic: null,
      rawUser: u
    });
  });

  const sideCat = $opt("sideBadgeCatalog");
  if (sideCat) sideCat.textContent = String(unified.length);

  const searchEl = $opt("adminCatalogSearch") as HTMLInputElement | null;
  const sortEl = $opt("adminCatalogSort") as HTMLSelectElement | null;
  const q = (searchEl ? searchEl.value : "").trim().toLowerCase();
  const sortMode = sortEl ? sortEl.value : "newest";

  const filtered = unified.filter((row) => {
    if (appState.adminCatalogFilter === "on_shelf" && !row.onShelf) return false;
    if (appState.adminCatalogFilter === "static" && !row.isStatic) return false;
    if (appState.adminCatalogFilter === "user" && row.isStatic) return false;
    if (appState.adminCatalogFilter === "pending" && row.status !== "pending") return false;
    if (q) {
      const hay = `${row.code} ${row.title} ${row.author} ${row.contributor} ${row.sourceLabel}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortMode === "title") return a.title.localeCompare(b.title, "vi");
    if (sortMode === "chapters") return b.chapters - a.chapters || b.chars - a.chars;
    if (sortMode === "reads") return b.reads - a.reads || a.title.localeCompare(b.title, "vi");
    return String(b.addedDate).localeCompare(String(a.addedDate));
  });

  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.style.color = "var(--fg-muted)";
    empty.style.padding = "16px 0";
    empty.textContent = "Không có đầu sách nào khớp điều kiện tìm kiếm / bộ lọc.";
    wrap.append(empty);
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / ADMIN_CATALOG_PER_PAGE));
  if (appState.adminCatalogPage > totalPages) appState.adminCatalogPage = totalPages;
  if (appState.adminCatalogPage < 1) appState.adminCatalogPage = 1;
  const start = (appState.adminCatalogPage - 1) * ADMIN_CATALOG_PER_PAGE;
  const pageRows = filtered.slice(start, start + ADMIN_CATALOG_PER_PAGE);

  const tbl = document.createElement("table");
  tbl.className = "table-list";
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  [
    "Mã",
    "Tác phẩm & Tác giả",
    "Nguồn / Người gửi",
    "Quy mô",
    "Lượt đọc",
    "Trạng thái kệ",
    "Thao tác quản lý"
  ].forEach((h) => {
    const th = document.createElement("th");
    th.textContent = h;
    hr.append(th);
  });
  thead.append(hr);
  tbl.append(thead);

  const tbody = document.createElement("tbody");
  pageRows.forEach((row) => {
    const tr = document.createElement("tr");

    const tdCode = document.createElement("td");
    const codeTag = document.createElement("strong");
    codeTag.style.fontSize = "12.5px";
    codeTag.style.color = "var(--fg-muted)";
    codeTag.textContent = row.code;
    tdCode.append(codeTag);

    const tdBook = document.createElement("td");
    const bookCell = document.createElement("div");
    bookCell.className = "catalog-book-cell";

    const thumb = document.createElement("div");
    thumb.className = "catalog-thumb";
    thumb.style.setProperty("--spine-bg", row.bg);
    if (row.cover) {
      const img = document.createElement("img");
      img.src = row.cover;
      img.alt = "";
      thumb.append(img);
    } else {
      thumb.textContent = (row.title[0] || "S").toUpperCase();
    }

    const metaDiv = document.createElement("div");
    const stTitle = document.createElement("strong");
    stTitle.textContent = row.title;
    const subAuthor = document.createElement("div");
    subAuthor.className = "catalog-sub-meta";
    subAuthor.textContent = `${row.author} · ${row.addedDate}`;
    metaDiv.append(stTitle, subAuthor);

    bookCell.append(thumb, metaDiv);
    tdBook.append(bookCell);

    const tdSrc = document.createElement("td");
    const srcMain = document.createElement("div");
    srcMain.style.fontWeight = "600";
    srcMain.style.fontSize = "13px";
    srcMain.textContent = row.sourceLabel;
    const srcSub = document.createElement("div");
    srcSub.className = "catalog-sub-meta";
    srcSub.textContent = row.contributor;
    tdSrc.append(srcMain, srcSub);

    const tdScale = document.createElement("td");
    const sc1 = document.createElement("div");
    sc1.style.fontWeight = "600";
    sc1.textContent = `${row.chapters} chương`;
    const sc2 = document.createElement("div");
    sc2.className = "catalog-sub-meta";
    sc2.textContent = `${row.chars.toLocaleString("vi-VN")} chữ (~${row.sizeKb} KB)`;
    tdScale.append(sc1, sc2);

    const tdReads = document.createElement("td");
    tdReads.textContent = row.reads > 0 ? `${row.reads} phiên` : "0";

    const tdSt = document.createElement("td");
    const pill = document.createElement("span");
    if (row.status === "static_shelf") {
      pill.className = "status-pill status-shared";
      pill.textContent = "Trên kệ chính";
    } else if (row.status === "shared") {
      pill.className = "status-pill status-shared";
      pill.textContent = "Trên kệ chung";
    } else if (row.status === "approved") {
      pill.className = "status-pill status-approved";
      pill.textContent = "Đã duyệt (Riêng)";
    } else if (row.status === "pending") {
      pill.className = "status-pill status-pending";
      pill.textContent = "⏳ Chờ duyệt";
    } else {
      pill.className = "status-pill status-rejected";
      pill.textContent = "✕ Đã từ chối";
    }
    tdSt.append(pill);

    const tdAct = document.createElement("td");
    const actWrap = document.createElement("div");
    actWrap.style.display = "flex";
    actWrap.style.gap = "6px";
    actWrap.style.flexWrap = "wrap";

    if (row.isStatic && row.rawStatic) {
      const staticBook = row.rawStatic;
      const btnRead = document.createElement("button");
      btnRead.type = "button";
      btnRead.className = "icon-btn";
      btnRead.textContent = "📖 Mở đọc 3D";
      btnRead.onclick = () => {
        void appActions.openBook(staticBook);
      };
      actWrap.append(btnRead);
    } else if (row.rawUser) {
      const u = row.rawUser;
      const btnPrev = document.createElement("button");
      btnPrev.type = "button";
      btnPrev.className = "icon-btn";
      btnPrev.textContent = row.onShelf ? "📖 Đọc / Xem" : "Xem trước";
      btnPrev.onclick = () => {
        if (row.onShelf) {
          const matchShared = appState.sharedUserBooks.find(
            (x) => String(x.rawId || x.id) === String(u.id)
          );
          if (matchShared) {
            void appActions.openBook(matchShared);
            return;
          }
        }
        void previewUserBookContent(u);
      };
      actWrap.append(btnPrev);

      const btnShelf = document.createElement("button");
      btnShelf.type = "button";
      btnShelf.className = u.shared ? "icon-btn" : "btn-primary";
      if (!u.shared) {
        btnShelf.style.padding = "5px 10px";
        btnShelf.style.fontSize = "12px";
      }
      btnShelf.textContent = u.shared
        ? "Gỡ khỏi kệ"
        : u.status === "approved"
          ? "Đưa lên kệ"
          : "✓ Duyệt & Lên kệ";
      btnShelf.onclick = () => {
        if (u.shared) {
          void adminUpdateBook(u, { shared: false });
        } else {
          void adminUpdateBook(u, {
            status: "approved",
            shared: true,
            contributor: u.contributor || "Bạn đọc",
            reject_reason: null
          });
        }
      };
      actWrap.append(btnShelf);

      const btnEdit = document.createElement("button");
      btnEdit.type = "button";
      btnEdit.className = "icon-btn";
      btnEdit.textContent = "✎ Sửa";
      btnEdit.onclick = () => {
        const newTitle = window.prompt("Tên sách:", u.title || "");
        if (newTitle === null || !newTitle.trim()) return;
        const newAuthor = window.prompt("Tác giả:", u.author || "Không rõ");
        if (newAuthor === null) return;
        void adminUpdateBook(u, {
          title: newTitle.trim(),
          author: newAuthor.trim() || "Không rõ"
        });
      };
      actWrap.append(btnEdit);

      const btnDel = document.createElement("button");
      btnDel.type = "button";
      btnDel.className = "icon-btn";
      btnDel.style.color = "#c0392b";
      btnDel.textContent = "Xóa";
      btnDel.onclick = () => {
        if (window.confirm(`Xóa vĩnh viễn sách '${u.title}' khỏi hệ thống?`)) {
          void deleteUserBook(u, true);
        }
      };
      actWrap.append(btnDel);
    }

    tdAct.append(actWrap);
    tr.append(tdCode, tdBook, tdSrc, tdScale, tdReads, tdSt, tdAct);
    tbody.append(tr);
  });
  tbl.append(tbody);
  wrap.append(tbl);

  if (pagBox && totalPages > 1) {
    const pNav = document.createElement("div");
    pNav.className = "shelf-pagination";
    pNav.style.marginTop = "14px";
    const controls = document.createElement("div");
    controls.className = "shelf-page-controls";

    for (let p = 1; p <= totalPages; p++) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "shelf-page-btn" + (p === appState.adminCatalogPage ? " active" : "");
      b.textContent = String(p);
      b.onclick = () => {
        appState.adminCatalogPage = p;
        renderAdminCatalogTable(allBooks, allProfiles, readCounts);
      };
      controls.append(b);
    }
    pNav.append(controls);
    pagBox.append(pNav);
  }
}

export async function renderAdminDashboard(): Promise<void> {
  if (appState.sb && !isAdminUser()) {
    $("adminView").classList.remove("open");
    return;
  }

  let allBooks: UserBookRecord[] = appState.myUserBooks;
  let allProfiles: UserProfile[] = [
    {
      id: "local-admin",
      username: "admin",
      display_name: "Quản trị viên (trên máy)",
      role: "admin",
      status: "approved",
      created_at: "2026-11-27"
    }
  ];
  let allProgress: Array<{ book_key: string; user_id: string; updated_at?: string }> = [];
  let allFeedbacks: FeedbackItem[] = appState.sb ? [] : loadLocalFeedbacks();
  let cloudMetrics: { total_visits?: number; total_read_seconds?: number } | null = null;

  if (appState.sb && isAdminUser()) {
    const [bRes, pRes, prRes, fbRes, mRes] = await Promise.all([
      appState.sb.from("user_books").select("*").order("created_at", { ascending: false }),
      appState.sb.from("profiles").select("*").order("created_at", { ascending: false }),
      appState.sb.from("reading_progress").select("book_key, user_id, updated_at"),
      appState.sb.from("user_feedbacks").select("*").order("created_at", { ascending: false }),
      appState.sb.from("site_metrics").select("*").eq("id", 1).maybeSingle()
    ]);
    if (Array.isArray(bRes.data)) allBooks = bRes.data as UserBookRecord[];
    if (Array.isArray(pRes.data)) allProfiles = pRes.data as UserProfile[];
    if (Array.isArray(prRes.data)) allProgress = prRes.data;
    if (Array.isArray(fbRes.data)) allFeedbacks = fbRes.data as FeedbackItem[];
    if (mRes && mRes.data) cloudMetrics = mRes.data;
  }

  const curMeta = ADMIN_SEC_META[appState.activeAdminSection] || ADMIN_SEC_META.overview;
  $("adminPageDesc").style.display = curMeta.desc ? "block" : "none";
  $("adminPageTitle").style.marginBottom = curMeta.desc ? "3px" : "0";

  const adminEmail = appState.currentProfile
    ? getProfileFullName(appState.currentProfile)
    : "Quản trị viên";
  $("adminSidebarEmail").textContent = adminEmail;
  $("adminSidebarAvatar").textContent = (adminEmail[0] || "A").toUpperCase();
  $("adminSidebarMode").textContent = appState.sb ? "Admin · Supabase Cloud" : "Admin · Local Mode";

  const pendingBooks = allBooks.filter((x) => x.status === "pending").length;
  const approvedBooks = allBooks.filter((x) => x.status === "approved").length;
  const rejectedBooks = allBooks.filter((x) => x.status === "rejected").length;
  const sharedCount = allBooks.filter((x) => x.shared && x.status === "approved").length;
  const totalUserBytes = allBooks.reduce((acc, x) => acc + (x.size_bytes || 0), 0);

  const staticChapters = appState.books.reduce((acc, b) => acc + (b.chapters || 0), 0);
  const userChapters = allBooks.reduce((acc, b) => acc + (b.chapters || 0), 0);
  const totalChaptersAll = staticChapters + userChapters;

  const approvedUsers = allProfiles.filter((x) => x.status === "approved").length;
  const pendingUsers = allProfiles.filter((x) => x.status === "pending").length;

  $("sideBadgeModeration").textContent =
    pendingBooks > 0 ? `${pendingBooks} chờ` : String(allBooks.length);
  $("sideBadgeUsers").textContent =
    pendingUsers > 0 ? `${pendingUsers} mới` : String(allProfiles.length);
  $("sideBadgeLibrary").textContent = String(appState.books.length);
  const pendingFb = allFeedbacks.filter((f) => f.status !== "replied").length;
  $("sideBadgeFeedbacks").textContent =
    pendingFb > 0 ? `${pendingFb} mới` : String(allFeedbacks.length);
  renderAdminFeedbacks(allFeedbacks);

  const usedMb = totalUserBytes / (1024 * 1024);
  const quotaPct = Math.min(100, Math.max(2, (usedMb / 1024) * 100));
  $("sideStorageText").textContent = `${usedMb.toFixed(2)} / 1024 MB`;
  $("sideStorageBar").style.width = `${quotaPct.toFixed(1)}%`;

  const readCounts: Record<string, number> = {};
  allProgress.forEach((r) => {
    readCounts[r.book_key] = (readCounts[r.book_key] || 0) + 1;
  });
  Object.keys(appState.prefs.progress || {}).forEach((k) => {
    const key = String(k).startsWith("u:") ? k : `lib:${k}`;
    if (!readCounts[key]) readCounts[key] = 1;
  });
  const totalReadSessions = Object.values(readCounts).reduce((a, b) => a + b, 0);

  const localVisits = Number(localStorage.getItem(SITE_VISITS_KEY) || "1") || 1;
  const totalVisits =
    cloudMetrics && cloudMetrics.total_visits
      ? Math.max(cloudMetrics.total_visits, localVisits, allProfiles.length)
      : Math.max(localVisits, allProfiles.length + totalReadSessions);

  const localReadSec = ensureReadingStats().totalSeconds || 0;
  const totalReadSecondsAll =
    cloudMetrics && cloudMetrics.total_read_seconds
      ? Math.max(cloudMetrics.total_read_seconds, localReadSec)
      : localReadSec;

  const presence = getLivePresenceSummary();

  const statsGrid = $("adminStatsGrid");
  statsGrid.textContent = "";
  const totalShelfCount = appState.books.length + sharedCount;
  const totalPendingTasks = pendingBooks + pendingFb + pendingUsers;

  const kpiCards = [
    {
      lbl: "Lượt truy cập & Trực tuyến",
      val: `${totalVisits.toLocaleString("vi-VN")} lượt`,
      icon: "🟢",
      accent: "#1e8449",
      pct: Math.min(100, Math.max(12, presence.totalOnline * 25)),
      subL: `${presence.totalOnline} đang online`,
      subR: `${presence.readingCount} đang đọc sách`
    },
    {
      lbl: "Sách trên kệ chung",
      val: `${totalShelfCount} cuốn`,
      icon: "📚",
      accent: "#9c5628",
      pct: Math.min(100, totalShelfCount * 15),
      subL: `${appState.books.length} gốc · ${sharedCount} đóng góp`,
      subR: `${totalChaptersAll} chương`
    },
    {
      lbl: "Thời gian & Phiên đọc",
      val: formatDurationCompactVN(totalReadSecondsAll),
      icon: "⏱",
      accent: "#1f618d",
      pct: Math.min(100, Math.max(8, totalReadSessions * 18)),
      subL: `${totalReadSessions} phiên mở sách`,
      subR: `${approvedUsers} bạn đọc`
    },
    {
      lbl: "Hàng chờ cần xử lý",
      val: `${totalPendingTasks} mục chờ`,
      icon: "📥",
      accent: totalPendingTasks > 0 ? "#d68910" : "#2e7d32",
      pct: totalPendingTasks > 0 ? Math.min(100, totalPendingTasks * 20) : 100,
      subL: `${pendingBooks} sách · ${pendingFb} góp ý`,
      subR: `${pendingUsers} TK mới`
    },
    {
      lbl: "Thành viên & Lưu trữ",
      val: `${allProfiles.length} tài khoản`,
      icon: "👥",
      accent: "#6d3d6e",
      pct: Math.min(100, Math.max(8, approvedUsers * 20)),
      subL: `${approvedUsers} đang hoạt động`,
      subR: `${usedMb.toFixed(2)} MB`
    }
  ];

  kpiCards.forEach((k) => {
    const card = document.createElement("div");
    card.className = "stat-card";
    card.style.setProperty("--stat-accent", k.accent);

    const head = document.createElement("div");
    head.className = "stat-head";
    const lbl = document.createElement("div");
    lbl.className = "stat-lbl";
    lbl.textContent = k.lbl;
    const ic = document.createElement("div");
    ic.className = "stat-icon";
    ic.textContent = k.icon;
    head.append(lbl, ic);

    const val = document.createElement("div");
    val.className = "stat-val";
    val.textContent = k.val;

    const track = document.createElement("div");
    track.className = "stat-bar-track";
    const fill = document.createElement("div");
    fill.className = "stat-bar-fill";
    fill.style.width = `${k.pct}%`;
    track.append(fill);

    const sub = document.createElement("div");
    sub.className = "stat-sub";
    const sL = document.createElement("span");
    sL.textContent = k.subL;
    const sR = document.createElement("strong");
    sR.textContent = k.subR;
    sub.append(sL, sR);

    card.append(head, val, track, sub);
    statsGrid.append(card);
  });

  const liveBadge = $opt("adminLiveOnlineBadge");
  if (liveBadge) {
    liveBadge.textContent = "";
    const dot = document.createElement("span");
    dot.className = "status-dot-ind";
    const txt = document.createElement("span");
    txt.textContent = `${presence.totalOnline} online · ${presence.readingCount} đang đọc`;
    liveBadge.append(dot, txt);
  }

  const liveStrip = $opt("adminLiveReadersStrip");
  if (liveStrip) {
    liveStrip.textContent = "";
    const lbl = document.createElement("strong");
    lbl.style.color = "var(--fg-muted)";
    lbl.textContent = "Đang trên trang:";
    liveStrip.append(lbl);

    presence.entries.slice(0, 6).forEach((p) => {
      const chip = document.createElement("span");
      chip.className = "live-user-chip";
      const d = document.createElement("span");
      d.className = "online-dot";
      d.style.background = p.isReading ? "#d68910" : "#27ae60";
      const t = document.createElement("span");
      t.textContent =
        formatPrettyName(p.name || p.username) +
        (p.isReading && p.bookTitle ? ` · 📖 ${p.bookTitle}` : " · Đang xem kệ");
      chip.append(d, t);
      liveStrip.append(chip);
    });
  }

  const volChart = $("adminBookVolumeChart");
  volChart.textContent = "";
  const combinedForChart = appState.books
    .map((b) => ({
      key: `lib:${b.id}`,
      title: b.title,
      author: b.author,
      chapters: b.chapters || 1,
      chars: b.chars || 0,
      reads: readCounts[`lib:${b.id}`] || 0,
      kind: "Kho gốc"
    }))
    .concat(
      allBooks.map((u) => ({
        key: `u:${u.id}`,
        title: u.title,
        author: u.author || "Không rõ",
        chapters: u.chapters || 1,
        chars: u.chars || 0,
        reads: readCounts[`u:${u.id}`] || 0,
        kind: u.shared ? "Kệ chung" : "Sách thành viên"
      }))
    );

  combinedForChart.sort((a, b) => b.reads - a.reads || b.chars - a.chars);
  combinedForChart.slice(0, 5).forEach((item, idx) => {
    const row = document.createElement("div");
    row.className = "ov-book-row";

    const left = document.createElement("div");
    left.className = "ov-book-left";
    const rank = document.createElement("div");
    rank.className = "ov-rank-badge";
    rank.textContent = `#${idx + 1}`;
    const meta = document.createElement("div");
    meta.style.minWidth = "0";
    const tEl = document.createElement("div");
    tEl.style.fontWeight = "700";
    tEl.style.fontSize = "13.5px";
    tEl.textContent = item.title;
    const sEl = document.createElement("div");
    sEl.className = "catalog-sub-meta";
    sEl.textContent = `${item.author} · ${item.kind} · ${item.chapters} chương`;
    meta.append(tEl, sEl);
    left.append(rank, meta);

    const right = document.createElement("span");
    right.className = "status-pill " + (item.reads > 0 ? "status-approved" : "status-blocked");
    right.textContent = `${item.reads} lượt mở đọc`;
    row.append(left, right);
    volChart.append(row);
  });

  const stackBar = $("adminSourceStackBar");
  const legendBox = $("adminSourceLegend");
  stackBar.textContent = "";
  legendBox.textContent = "";

  const totalCatalog = Math.max(1, appState.books.length + allBooks.length);
  const segments = [
    { label: "Kho sách gốc trên kệ", count: appState.books.length, color: "#9c5628" },
    { label: "Sách đóng góp trên kệ chung", count: sharedCount, color: "#1f618d" },
    {
      label: "Sách cá nhân đã duyệt",
      count: Math.max(0, approvedBooks - sharedCount),
      color: "#27ae60"
    },
    { label: "Đang chờ phê duyệt", count: pendingBooks, color: "#d68910" },
    { label: "Đã từ chối", count: rejectedBooks, color: "#c0392b" }
  ];

  segments.forEach((seg) => {
    const pct = Math.round((seg.count / totalCatalog) * 100);
    if (seg.count > 0) {
      const barSeg = document.createElement("div");
      barSeg.className = "dist-segment";
      barSeg.style.width = `${Math.max(6, pct)}%`;
      barSeg.style.background = seg.color;
      barSeg.title = `${seg.label}: ${seg.count}`;
      stackBar.append(barSeg);
    }

    const legRow = document.createElement("div");
    legRow.className = "dist-legend-row";
    const legLeft = document.createElement("span");
    const dot = document.createElement("span");
    dot.className = "dist-dot";
    dot.style.background = seg.color;
    const txt = document.createElement("span");
    txt.textContent = seg.label;
    legLeft.append(dot, txt);

    const legRight = document.createElement("strong");
    legRight.textContent = `${seg.count} cuốn (${pct}%)`;
    legRow.append(legLeft, legRight);
    legendBox.append(legRow);
  });

  const topKeys = Object.entries(readCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  $("adminTopReadBox").textContent = topKeys.length
    ? "🔥 Đọc nhiều nhất: " +
      topKeys
        .map(([k, c]) => {
          const bMatch = appState.books.find((x) => `lib:${x.id}` === k);
          return `${bMatch ? bMatch.title : k} (${c} phiên)`;
        })
        .join(" · ")
    : "Chưa có phiên đọc nào được ghi nhận.";

  renderAdminCatalogTable(allBooks, allProfiles, readCounts);

  const recentWrap = $("adminRecentActivityWrap");
  recentWrap.textContent = "";
  const recentTbl = document.createElement("table");
  recentTbl.className = "table-list";
  const rHead = document.createElement("thead");
  const rHr = document.createElement("tr");
  ["Tác phẩm", "Tác giả / Nguồn", "Quy mô", "Trạng thái", "Thao tác nhanh"].forEach((h) => {
    const th = document.createElement("th");
    th.textContent = h;
    rHr.append(th);
  });
  rHead.append(rHr);
  recentTbl.append(rHead);

  const rBody = document.createElement("tbody");
  appState.books.forEach((b) => {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    const st = document.createElement("strong");
    st.textContent = b.title;
    td1.append(st);
    const td2 = document.createElement("td");
    td2.textContent = `${b.author} · Sách gốc repo`;
    const td3 = document.createElement("td");
    td3.textContent = `${b.chapters} chương · ${(b.chars || 0).toLocaleString("vi-VN")} ký tự`;
    const td4 = document.createElement("td");
    const sp = document.createElement("span");
    sp.className = "status-pill status-shared";
    sp.textContent = "Trên kệ chính";
    td4.append(sp);
    const td5 = document.createElement("td");
    const btnOpen = document.createElement("button");
    btnOpen.type = "button";
    btnOpen.className = "icon-btn";
    btnOpen.textContent = "Mở đọc 3D →";
    btnOpen.onclick = () => {
      void appActions.openBook(b);
    };
    td5.append(btnOpen);
    tr.append(td1, td2, td3, td4, td5);
    rBody.append(tr);
  });

  allBooks.slice(0, 5).forEach((u) => {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    const st = document.createElement("strong");
    st.textContent = u.title;
    td1.append(st);
    const td2 = document.createElement("td");
    td2.textContent = `${u.author || "Không rõ"} · Đóng góp`;
    const td3 = document.createElement("td");
    td3.textContent = `${u.chapters || 1} chương · ${(u.chars || 0).toLocaleString("vi-VN")} ký tự`;
    const td4 = document.createElement("td");
    const sp = document.createElement("span");
    sp.className = "status-pill " + (u.shared ? "status-shared" : `status-${u.status}`);
    sp.textContent = u.shared ? "Trên kệ chung" : u.status;
    td4.append(sp);
    const td5 = document.createElement("td");
    const btnMod = document.createElement("button");
    btnMod.type = "button";
    btnMod.className = "icon-btn";
    btnMod.textContent = "Xử lý duyệt →";
    btnMod.onclick = () => switchAdminSection("moderation");
    td5.append(btnMod);
    tr.append(td1, td2, td3, td4, td5);
    rBody.append(tr);
  });
  recentTbl.append(rBody);
  recentWrap.append(recentTbl);

  const bWrap = $("adminBooksTableWrap");
  bWrap.textContent = "";
  const bookSearchEl = $opt("adminBookSearch") as HTMLInputElement | null;
  const bookQuery = (bookSearchEl ? bookSearchEl.value : "").trim().toLowerCase();
  const filteredModBooks = allBooks.filter((b) => {
    if (appState.adminBookFilter === "pending" && b.status !== "pending") return false;
    if (appState.adminBookFilter === "approved" && b.status !== "approved") return false;
    if (appState.adminBookFilter === "shared" && !b.shared) return false;
    if (appState.adminBookFilter === "rejected" && b.status !== "rejected") return false;
    if (bookQuery) {
      const hay = `${b.title || ""} ${b.author || ""} ${b.contributor || ""}`.toLowerCase();
      if (!hay.includes(bookQuery)) return false;
    }
    return true;
  });

  if (!filteredModBooks.length) {
    const empty = document.createElement("p");
    empty.style.color = "var(--fg-muted)";
    empty.style.padding = "12px 0";
    empty.textContent = allBooks.length
      ? "Không có sách nào khớp bộ lọc hiện tại."
      : "Chưa có sách người dùng nào gửi lên. Bạn có thể bấm '+ Thêm sách PDF/TXT' ở góc phải trên để tải thử.";
    bWrap.append(empty);
  } else {
    const tbl = document.createElement("table");
    tbl.className = "table-list";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    ["Sách & Tác giả", "Người đóng góp", "Thông số", "Trạng thái", "Hành động Admin"].forEach(
      (h) => {
        const th = document.createElement("th");
        th.textContent = h;
        hr.append(th);
      }
    );
    thead.append(hr);
    tbl.append(thead);

    const tbody = document.createElement("tbody");
    filteredModBooks.forEach((b) => {
      const tr = document.createElement("tr");

      const tdInfo = document.createElement("td");
      const inTitle = document.createElement("input");
      inTitle.type = "text";
      inTitle.className = "text-input";
      inTitle.style.marginBottom = "4px";
      inTitle.value = b.title;
      const inAuthor = document.createElement("input");
      inAuthor.type = "text";
      inAuthor.className = "text-input";
      inAuthor.value = b.author || "Không rõ";
      tdInfo.append(inTitle, inAuthor);

      const tdContrib = document.createElement("td");
      const inContrib = document.createElement("input");
      inContrib.type = "text";
      inContrib.className = "text-input";
      inContrib.placeholder = "Tên người đóng góp";
      inContrib.value = b.contributor || "Bạn đọc";
      tdContrib.append(inContrib);

      const tdMeta = document.createElement("td");
      tdMeta.textContent = `${b.chapters || 1} ch · ${Math.round((b.size_bytes || 0) / 1024)} KB`;

      const tdSt = document.createElement("td");
      const pill = document.createElement("span");
      pill.className = "status-pill " + (b.shared ? "status-shared" : `status-${b.status}`);
      pill.textContent = b.shared ? "Trên kệ chung" : b.status;
      tdSt.append(pill);

      const tdAct = document.createElement("td");
      const actBox = document.createElement("div");
      actBox.style.display = "flex";
      actBox.style.gap = "6px";
      actBox.style.flexWrap = "wrap";

      const btnPreview = document.createElement("button");
      btnPreview.type = "button";
      btnPreview.className = "icon-btn";
      btnPreview.textContent = "Xem trước";
      btnPreview.onclick = () => {
        void previewUserBookContent(b);
      };
      actBox.append(btnPreview);

      if (b.status !== "approved") {
        const btnApprove = document.createElement("button");
        btnApprove.type = "button";
        btnApprove.className = "icon-btn";
        btnApprove.textContent = "✓ Duyệt";
        btnApprove.onclick = () => {
          void adminUpdateBook(b, {
            title: inTitle.value.trim(),
            author: inAuthor.value.trim(),
            status: "approved",
            reject_reason: null
          });
        };

        const btnApproveShare = document.createElement("button");
        btnApproveShare.type = "button";
        btnApproveShare.className = "btn-primary";
        btnApproveShare.style.padding = "5px 10px";
        btnApproveShare.style.fontSize = "12px";
        btnApproveShare.textContent = "Duyệt & Lên kệ chung";
        btnApproveShare.onclick = () => {
          void adminUpdateBook(b, {
            title: inTitle.value.trim(),
            author: inAuthor.value.trim(),
            contributor: inContrib.value.trim() || "Bạn đọc",
            status: "approved",
            shared: true,
            reject_reason: null
          });
        };

        const btnReject = document.createElement("button");
        btnReject.type = "button";
        btnReject.className = "icon-btn";
        btnReject.textContent = "✕ Từ chối";
        btnReject.onclick = () => {
          const reason = window.prompt(
            "Nhập lý do từ chối sách này:",
            b.reject_reason || "Nội dung hoặc định dạng chưa phù hợp"
          );
          if (reason !== null) {
            void adminUpdateBook(b, {
              status: "rejected",
              shared: false,
              reject_reason: reason.trim() || "Chưa đạt yêu cầu"
            });
          }
        };
        actBox.append(btnApprove, btnApproveShare, btnReject);
      } else {
        const btnToggleShare = document.createElement("button");
        btnToggleShare.type = "button";
        btnToggleShare.className = b.shared ? "icon-btn" : "btn-primary";
        if (!b.shared) {
          btnToggleShare.style.padding = "5px 10px";
          btnToggleShare.style.fontSize = "12px";
        }
        btnToggleShare.textContent = b.shared ? "Gỡ khỏi kệ chung" : "Đưa lên kệ chung";
        btnToggleShare.onclick = () => {
          void adminUpdateBook(b, {
            title: inTitle.value.trim(),
            author: inAuthor.value.trim(),
            contributor: inContrib.value.trim() || "Bạn đọc",
            shared: !b.shared
          });
        };

        const btnSaveInfo = document.createElement("button");
        btnSaveInfo.type = "button";
        btnSaveInfo.className = "icon-btn";
        btnSaveInfo.textContent = "Lưu tên";
        btnSaveInfo.onclick = () => {
          void adminUpdateBook(b, {
            title: inTitle.value.trim(),
            author: inAuthor.value.trim(),
            contributor: inContrib.value.trim()
          });
        };
        actBox.append(btnToggleShare, btnSaveInfo);
      }

      const btnDel = document.createElement("button");
      btnDel.type = "button";
      btnDel.className = "icon-btn";
      btnDel.textContent = "Xóa";
      btnDel.onclick = () => {
        if (window.confirm(`Xóa vĩnh viễn sách '${b.title}' và file dữ liệu?`)) {
          void deleteUserBook(b, true);
        }
      };
      actBox.append(btnDel);

      tdAct.append(actBox);
      tr.append(tdInfo, tdContrib, tdMeta, tdSt, tdAct);
      tbody.append(tr);
    });
    tbl.append(tbody);
    bWrap.append(tbl);
  }

  renderAdminUsersSection(allProfiles, allBooks, allFeedbacks);

  const sWrap = $("adminStaticBooksWrap");
  sWrap.textContent = "";
  const sTbl = document.createElement("table");
  sTbl.className = "table-list";
  const sHead = document.createElement("thead");
  const sHr = document.createElement("tr");
  ["ID & Tên sách", "Tác giả", "Số chương", "Tổng ký tự", "Giấy phép / Nguồn", "Đọc thử"].forEach(
    (h) => {
      const th = document.createElement("th");
      th.textContent = h;
      sHr.append(th);
    }
  );
  sHead.append(sHr);
  sTbl.append(sHead);

  const sBody = document.createElement("tbody");
  appState.books.forEach((b) => {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    const st = document.createElement("strong");
    st.textContent = `#${b.id} — ${b.title}`;
    td1.append(st);
    const td2 = document.createElement("td");
    td2.textContent = b.author;
    const td3 = document.createElement("td");
    td3.textContent = `${b.chapters} chương`;
    const td4 = document.createElement("td");
    td4.textContent = `${(b.chars || 0).toLocaleString("vi-VN")} ký tự`;
    const td5 = document.createElement("td");
    td5.textContent = `${b.source || "local"} · ${b.license || "own"}`;
    const td6 = document.createElement("td");
    const btnOpen = document.createElement("button");
    btnOpen.type = "button";
    btnOpen.className = "icon-btn";
    btnOpen.textContent = "Mở đọc 3D";
    btnOpen.onclick = () => {
      void appActions.openBook(b);
    };
    td6.append(btnOpen);
    tr.append(td1, td2, td3, td4, td5, td6);
    sBody.append(tr);
  });
  sTbl.append(sBody);
  sWrap.append(sTbl);
}

export function renderAdminUsersSection(
  allProfiles: UserProfile[],
  allBooks: UserBookRecord[],
  allFeedbacks: FeedbackItem[]
): void {
  const uWrap = $opt("adminUsersTableWrap");
  const kpiBox = $opt("adminUsersKpiStrip");
  if (!uWrap) return;
  uWrap.textContent = "";
  if (kpiBox) kpiBox.textContent = "";

  const totalCount = allProfiles.length;
  const pendingCount = allProfiles.filter((u) => u.status === "pending").length;
  const approvedCount = allProfiles.filter((u) => u.status === "approved").length;
  const blockedCount = allProfiles.filter((u) => u.status === "blocked").length;
  const adminCount = allProfiles.filter(
    (u) => u.role === "admin" && u.status === "approved"
  ).length;

  const uCntAll = $opt("uCntAll");
  const uCntPending = $opt("uCntPending");
  const uCntApproved = $opt("uCntApproved");
  const uCntBlocked = $opt("uCntBlocked");
  if (uCntAll) uCntAll.textContent = `(${totalCount})`;
  if (uCntPending) uCntPending.textContent = `(${pendingCount})`;
  if (uCntApproved) uCntApproved.textContent = `(${approvedCount})`;
  if (uCntBlocked) uCntBlocked.textContent = `(${blockedCount})`;

  if (kpiBox) {
    const kpis = [
      { key: "all", num: totalCount, lbl: `Tổng tài khoản (${adminCount} Admin)`, icon: "👥" },
      { key: "approved", num: approvedCount, lbl: "Đang hoạt động", icon: "✅" },
      { key: "pending", num: pendingCount, lbl: "Chờ phê duyệt", icon: "⏳" },
      { key: "blocked", num: blockedCount, lbl: "Đang tạm khóa", icon: "🔒" }
    ];
    kpis.forEach((k) => {
      const card = document.createElement("div");
      card.className = "user-kpi-card" + (appState.adminUserFilter === k.key ? " active" : "");
      const left = document.createElement("div");
      const nEl = document.createElement("div");
      nEl.className = "user-kpi-num";
      nEl.textContent = String(k.num);
      const lEl = document.createElement("div");
      lEl.className = "user-kpi-label";
      lEl.textContent = k.lbl;
      left.append(nEl, lEl);

      const badge = document.createElement("div");
      badge.className = "user-kpi-badge";
      badge.textContent = k.icon;
      card.append(left, badge);

      card.onclick = () => {
        appState.adminUserFilter = k.key;
        document.querySelectorAll("[data-user-filter]").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-user-filter") === k.key);
        });
        renderAdminUsersSection(allProfiles, allBooks, allFeedbacks);
      };
      kpiBox.append(card);
    });
  }

  const searchEl = $opt("adminUserSearch") as HTMLInputElement | null;
  const roleEl = $opt("adminUserRoleFilter") as HTMLSelectElement | null;
  const userQuery = (searchEl ? searchEl.value : "").trim().toLowerCase();
  const roleFilter = roleEl ? roleEl.value : appState.adminUserRoleFilter;

  const filteredUsers = allProfiles.filter((u) => {
    if (appState.adminUserFilter !== "all" && u.status !== appState.adminUserFilter) return false;
    if (roleFilter !== "all" && u.role !== roleFilter) return false;
    if (userQuery) {
      const hay = `${u.username || ""} ${u.email || ""} ${u.display_name || ""} ${u.role || ""}`.toLowerCase();
      if (!hay.includes(userQuery)) return false;
    }
    return true;
  });

  filteredUsers.sort((a, b) => {
    if (a.status === "pending" && b.status !== "pending") return -1;
    if (b.status === "pending" && a.status !== "pending") return 1;
    if (a.role === "admin" && b.role !== "admin") return -1;
    if (b.role === "admin" && a.role !== "admin") return 1;
    return String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });

  if (!filteredUsers.length) {
    const empty = document.createElement("p");
    empty.style.color = "var(--fg-muted)";
    empty.style.padding = "20px 0";
    empty.style.textAlign = "center";
    empty.textContent = "Không tìm thấy tài khoản nào khớp với bộ lọc hiện tại.";
    uWrap.append(empty);
    return;
  }

  const userBookCounts: Record<string, number> = {};
  (allBooks || []).forEach((b) => {
    userBookCounts[b.owner_id] = (userBookCounts[b.owner_id] || 0) + 1;
  });
  const userFbCounts: Record<string, number> = {};
  (allFeedbacks || []).forEach((f) => {
    userFbCounts[f.user_id] = (userFbCounts[f.user_id] || 0) + 1;
  });

  const AVATAR_COLORS = ["#8C583A", "#355C7D", "#2E6B56", "#6D3D6E", "#9C4A3B", "#4E5D42"];

  const uTbl = document.createElement("table");
  uTbl.className = "table-list";
  const uHead = document.createElement("thead");
  const uHr = document.createElement("tr");
  ["Thành viên", "Vai trò", "Trạng thái", "Đóng góp", "Ngày tham gia", "Thao tác"].forEach(
    (h, idx) => {
      const th = document.createElement("th");
      th.textContent = h;
      if (idx === 5) th.style.textAlign = "right";
      uHr.append(th);
    }
  );
  uHead.append(uHr);
  uTbl.append(uHead);

  const uBody = document.createElement("tbody");
  filteredUsers.forEach((u, idx) => {
    const tr = document.createElement("tr");
    const uname = getProfileUsername(u);
    const fullName = formatPrettyName(u.display_name || uname);
    const isSelf = Boolean(appState.currentUser && String(u.id) === String(appState.currentUser.id));

    const tdMember = document.createElement("td");
    const cell = document.createElement("div");
    cell.className = "user-cell";

    const av = document.createElement("div");
    av.className = "user-avatar-badge" + (u.role === "admin" ? " is-admin" : "");
    av.style.setProperty(
      "--av-bg",
      AVATAR_COLORS[(uname.charCodeAt(0) + idx) % AVATAR_COLORS.length]
    );
    av.textContent = (fullName.charAt(0) || "U").toUpperCase();

    const nameWrap = document.createElement("div");
    nameWrap.className = "user-name-wrap";
    const nameLine = document.createElement("div");
    nameLine.className = "user-name-line";
    const nameSpan = document.createElement("span");
    nameSpan.textContent = fullName;
    nameLine.append(nameSpan);
    if (isSelf) {
      const selfPill = document.createElement("span");
      selfPill.className = "self-tag-pill";
      selfPill.textContent = "Bạn";
      nameLine.append(selfPill);
    }
    const handleLine = document.createElement("div");
    handleLine.className = "user-handle-tag";
    handleLine.textContent = `@${uname}`;
    nameWrap.append(nameLine, handleLine);

    cell.append(av, nameWrap);
    tdMember.append(cell);

    const tdRole = document.createElement("td");
    const rolePill = document.createElement("span");
    rolePill.className = "role-pill " + (u.role === "admin" ? "admin" : "reader");
    rolePill.textContent = u.role === "admin" ? "👑 Quản trị viên" : "Thành viên";
    tdRole.append(rolePill);

    const tdSt = document.createElement("td");
    const stPill = document.createElement("span");
    stPill.className = `status-pill status-${u.status || "pending"}`;
    const dot = document.createElement("span");
    dot.className = "status-dot-ind";
    const stText = document.createElement("span");
    if (u.status === "pending") stText.textContent = "Chờ duyệt";
    else if (u.status === "approved") stText.textContent = "Hoạt động";
    else stText.textContent = "Tạm khóa";
    stPill.append(dot, stText);
    tdSt.append(stPill);

    const tdContrib = document.createElement("td");
    const bCount = userBookCounts[u.id] || 0;
    const fCount = userFbCounts[u.id] || 0;
    const cMain = document.createElement("div");
    cMain.style.fontWeight = "600";
    cMain.style.fontSize = "13px";
    cMain.textContent = `${bCount} sách gửi`;
    const cSub = document.createElement("div");
    cSub.className = "catalog-sub-meta";
    cSub.textContent = `${fCount} góp ý`;
    tdContrib.append(cMain, cSub);

    const tdDate = document.createElement("td");
    tdDate.style.whiteSpace = "nowrap";
    tdDate.style.fontSize = "13px";
    tdDate.style.color = "var(--fg-muted)";
    tdDate.textContent = formatShortDateVN(u.created_at || "2026-11-27");

    const tdAct = document.createElement("td");
    const actRow = document.createElement("div");
    actRow.className = "tbl-actions-row";

    if (!appState.sb || u.id === "local-admin") {
      const note = document.createElement("span");
      note.style.fontSize = "12px";
      note.style.color = "var(--fg-muted)";
      note.textContent = "Quản trị cục bộ";
      actRow.append(note);
    } else if (isSelf) {
      const bEditSelf = document.createElement("button");
      bEditSelf.type = "button";
      bEditSelf.className = "tbl-btn";
      bEditSelf.textContent = "✎ Đổi tên";
      bEditSelf.onclick = () => {
        const nextName = window.prompt(
          "Nhập Họ tên hiển thị cho tài khoản của bạn:",
          u.display_name || fullName
        );
        if (nextName !== null && nextName.trim()) {
          void adminUpdateProfile(u.id, { display_name: nextName.trim() });
        }
      };
      const bPassSelf = document.createElement("button");
      bPassSelf.type = "button";
      bPassSelf.className = "tbl-btn";
      bPassSelf.textContent = "🔑 Đổi mật khẩu";
      bPassSelf.onclick = () => appActions.openChangePassModal();
      actRow.append(bEditSelf, bPassSelf);
    } else {
      if (u.status === "pending") {
        const bApprove = document.createElement("button");
        bApprove.type = "button";
        bApprove.className = "tbl-btn success";
        bApprove.textContent = "✓ Phê duyệt";
        bApprove.onclick = () => {
          void adminUpdateProfile(u.id, { status: "approved" });
        };

        const bReject = document.createElement("button");
        bReject.type = "button";
        bReject.className = "tbl-btn danger";
        bReject.textContent = "Từ chối";
        bReject.onclick = () => {
          void adminUpdateProfile(u.id, { status: "blocked" });
        };
        actRow.append(bApprove, bReject);
      } else {
        const bEditName = document.createElement("button");
        bEditName.type = "button";
        bEditName.className = "tbl-btn";
        bEditName.textContent = "✎ Sửa tên";
        bEditName.title = "Cập nhật họ tên hiển thị";
        bEditName.onclick = () => {
          const nextName = window.prompt(
            `Cập nhật họ tên hiển thị cho @${uname}:`,
            u.display_name || fullName
          );
          if (nextName !== null && nextName.trim()) {
            void adminUpdateProfile(u.id, { display_name: nextName.trim() });
          }
        };

        const bReset = document.createElement("button");
        bReset.type = "button";
        bReset.className = "tbl-btn";
        bReset.textContent = "🔑 Đặt lại MK";
        bReset.title = `Chỉ đặt lại mật khẩu về mặc định ${DEFAULT_RESET_PASSWORD} (giữ nguyên vai trò)`;
        bReset.onclick = () => {
          void adminResetPassword(u);
        };

        const bRole = document.createElement("button");
        bRole.type = "button";
        bRole.className = "tbl-btn";
        bRole.textContent = u.role === "admin" ? "Hạ xuống Thành viên" : "👑 Cấp Admin";
        bRole.onclick = () => {
          if (u.role === "admin" && adminCount <= 1) {
            showSpineToast("Không thể hạ quyền tài khoản Admin duy nhất!");
            return;
          }
          const confirmMsg =
            u.role === "admin"
              ? `Chuyển @${uname} từ Quản trị viên về Thành viên?`
              : `Phân quyền Quản trị viên (Admin) cho @${uname}?`;
          if (window.confirm(confirmMsg)) {
            void adminUpdateProfile(u.id, { role: u.role === "admin" ? "reader" : "admin" });
          }
        };

        actRow.append(bEditName, bReset, bRole);

        if (u.status === "approved") {
          const bLock = document.createElement("button");
          bLock.type = "button";
          bLock.className = "tbl-btn danger";
          bLock.textContent = "Khóa";
          bLock.title = "Tạm khóa quyền truy cập kệ sách";
          bLock.onclick = () => {
            if (u.role === "admin" && adminCount <= 1) {
              showSpineToast("Không thể khóa tài khoản Admin duy nhất!");
              return;
            }
            if (window.confirm(`Tạm khóa tài khoản @${uname}?`)) {
              void adminUpdateProfile(u.id, { status: "blocked" });
            }
          };
          actRow.append(bLock);
        } else if (u.status === "blocked") {
          const bUnlock = document.createElement("button");
          bUnlock.type = "button";
          bUnlock.className = "tbl-btn primary";
          bUnlock.textContent = "🔓 Mở khóa";
          bUnlock.onclick = () => {
            void adminUpdateProfile(u.id, { status: "approved" });
          };
          actRow.append(bUnlock);
        }
      }
    }

    tdAct.append(actRow);
    tr.append(tdMember, tdRole, tdSt, tdContrib, tdDate, tdAct);
    uBody.append(tr);
  });

  uTbl.append(uBody);
  uWrap.append(uTbl);
}

export function setCreateUserAlert(type: string, msg: string): void {
  const box = $opt("createUserAlertBox");
  if (!box) return;
  if (!msg) {
    box.className = "auth-alert-box";
    box.textContent = "";
    return;
  }
  box.className = "auth-alert-box " + (type === "success" ? "success" : "error");
  box.textContent = msg;
}

export function openCreateUserModal(): void {
  $input("admNewUsername").value = "";
  $input("admNewDisplayName").value = "";
  $input("admNewPassword").value = DEFAULT_RESET_PASSWORD;
  const roleSel = $opt("admNewRole") as HTMLSelectElement | null;
  if (roleSel) roleSel.value = "reader";
  setCreateUserAlert("", "");
  $("createUserModalBackdrop").classList.add("open");
}

export function closeCreateUserModal(): void {
  $("createUserModalBackdrop").classList.remove("open");
}

export async function submitAdminCreateUser(e: Event): Promise<void> {
  e.preventDefault();
  if (!appState.sb || !isAdminUser()) {
    setCreateUserAlert("error", "Cần kết nối Supabase với quyền Admin để tạo tài khoản.");
    return;
  }
  const uname = ($input("admNewUsername").value || "").trim().toLowerCase();
  const dname = ($input("admNewDisplayName").value || "").trim() || uname;
  const rawPass = $input("admNewPassword").value || "";
  const role = $select("admNewRole")?.value === "admin" ? "admin" : "reader";

  if (!/^[a-z0-9._-]{3,32}$/.test(uname)) {
    setCreateUserAlert(
      "error",
      "Tên đăng nhập dài 3–32 ký tự, chỉ gồm chữ không dấu, số và dấu . _ -"
    );
    return;
  }
  if (!rawPass) {
    setCreateUserAlert("error", "Vui lòng nhập mật khẩu khởi tạo.");
    return;
  }

  const btn = $("btnSubmitCreateUser") as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = "Đang tạo…";
  try {
    const { data: newUid, error } = await appState.sb.rpc("register_account", {
      p_username: uname,
      p_password: normalizeInternalPassword(rawPass),
      p_display_name: dname
    });
    if (error) {
      const missingRpc = /register_account|could not find the function|schema cache/i.test(
        error.message || ""
      );
      setCreateUserAlert(
        "error",
        missingRpc
          ? "Chưa có hàm register_account trên Supabase. Hãy dán file supabase/schema.sql vào Supabase SQL Editor và bấm Run trước nhé."
          : formatFriendlyAuthError(error.message)
      );
      return;
    }
    if (newUid) {
      await appState.sb
        .from("profiles")
        .update({ status: "approved", role, display_name: dname })
        .eq("id", newUid);
    }
    closeCreateUserModal();
    showSpineToast(`Đã tạo và kích hoạt tài khoản @${uname}!`);
    await renderAdminDashboard();
  } finally {
    btn.disabled = false;
    btn.textContent = "Tạo & Kích hoạt ngay →";
  }
}

export async function adminUpdateBook(
  b: UserBookRecord,
  patch: Partial<UserBookRecord>
): Promise<void> {
  if (appState.sb && b.owner_id !== "local") {
    const { error } = await appState.sb.from("user_books").update(patch).eq("id", b.id);
    if (error) {
      showSpineToast("Lỗi cập nhật: " + error.message);
      return;
    }
    await loadSupabaseBooksAndProgress();
  } else {
    Object.assign(b, patch);
    saveLocalUserBooks();
  }
  showSpineToast(`Đã cập nhật sách '${patch.title || b.title}'!`);
  await renderAdminDashboard();
}

export async function adminUpdateProfile(
  uid: string,
  patch: Partial<UserProfile>
): Promise<void> {
  if (!appState.sb) return;
  const { error } = await appState.sb.from("profiles").update(patch).eq("id", uid);
  if (error) {
    showSpineToast("Lỗi cập nhật tài khoản: " + error.message);
    return;
  }
  showSpineToast("Đã cập nhật tài khoản!");
  await renderAdminDashboard();
}

export async function adminResetPassword(u: UserProfile): Promise<void> {
  if (!appState.sb) return;
  const name = getProfileUsername(u);
  const keepRole = u.role === "admin" ? "admin" : "reader";
  const roleLabel = keepRole === "admin" ? "Quản trị viên" : "Thành viên";
  if (
    !window.confirm(
      `Đặt lại mật khẩu của @${name} về mặc định ${DEFAULT_RESET_PASSWORD}?\n(Vai trò '${roleLabel}' được giữ nguyên, không thay đổi quyền)`
    )
  ) {
    return;
  }
  const { error } = await appState.sb.rpc("admin_reset_user_password", {
    target_user_id: u.id,
    new_pass: DEFAULT_RESET_PASSWORD
  });
  if (error) {
    showSpineToast("Lỗi đặt lại mật khẩu: " + error.message);
    return;
  }
  await appState.sb.from("profiles").update({ role: keepRole }).eq("id", u.id);
  showSpineToast(
    `Đã đặt lại mật khẩu @${name} về ${DEFAULT_RESET_PASSWORD} (giữ nguyên vai trò ${roleLabel}).`
  );
  await renderAdminDashboard();
}
