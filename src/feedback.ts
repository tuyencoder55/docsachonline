// Mục đích: Tải sách thành viên (PDF.js + clean.ts), lưu trữ đồng bộ và hộp thư góp ý / phản hồi Admin.
import { syncAnnotationsFromSupabase } from "./annotations";
import { convertText, toBookJson } from "./clean";
import {
  blobToDataUrl,
  buildComicFromImageFiles,
  detectBookKindFromData,
  exportComicPayloadAsZip,
  extractComicFromPdfFile,
  extractIllustratedBookFromPdf,
  hydrateReaderImageElement,
  importComicFromGithubOrUrls,
  loadGithubDataRepoConfig,
  normalizeGithubRepoSlug,
  parseImgToken,
  pushComicImagesToGithubRepo,
  saveGithubDataRepoConfig,
  unpackZipImageEntries,
  verifyAndInitGithubDataRepo
} from "./comic";
import {
  DEFAULT_GITHUB_DATA_REPO,
  FEEDBACK_SEEN_KEY,
  LOCAL_FEEDBACKS_KEY,
  LOCAL_USER_BOOKS_KEY
} from "./config";
import {
  extractTextFromPdfFile,
  repairBrokenVietnamesePdfSpacing,
  repairDetachedDropCaps
} from "./pdf";
import { loadBookScript } from "./reader";
import { updateLibraryHeaderCount } from "./shelf";
import {
  $,
  $input,
  $opt,
  appActions,
  appState,
  formatDateTime,
  formatPrettyName,
  getProfileFullName,
  getProfileUsername,
  isAdminUser,
  isApprovedUser,
  savePrefs,
  showSpineToast
} from "./state";
import type {
  BookContentData,
  ComicQualityPreset,
  FeedbackItem,
  PdfImportMode,
  PendingUploadPayload,
  UserBookRecord
} from "./types";

const COVER_META_CACHE_KEY = "book_reader_kit_v2_cover_meta";

function loadCachedBookMetaMap(): Record<string, { cover?: string; kind?: string }> {
  try {
    return JSON.parse(localStorage.getItem(COVER_META_CACHE_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveCachedBookMeta(rawId: string, meta: { cover?: string; kind?: string }): void {
  try {
    const map = loadCachedBookMetaMap();
    map[rawId] = meta;
    localStorage.setItem(COVER_META_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Bỏ qua nếu bộ nhớ đầy
  }
}

export function updateAdminBadgeCount(): void {
  const pendingCount = appState.myUserBooks.filter((x) => x.status === "pending").length;
  const badge = $opt("adminPendingBadge");
  if (!badge) return;
  badge.textContent = String(pendingCount);
  badge.style.display = pendingCount > 0 ? "inline-block" : "none";
}

export async function loadSupabaseBooksAndProgress(): Promise<void> {
  if (!appState.sb || !isApprovedUser()) return;

  const { data: uBooks } = await appState.sb
    .from("user_books")
    .select("*")
    .order("created_at", { ascending: false });

  if (Array.isArray(uBooks)) {
    const typedBooks = uBooks as UserBookRecord[];
    const metaCache = loadCachedBookMetaMap();
    appState.myUserBooks = typedBooks.filter((x) => x.owner_id === appState.currentUser?.id);
    appState.sharedUserBooks = typedBooks
      .filter((x) => x.shared && x.status === "approved")
      .map((x) => {
        const cached = metaCache[x.id] || {};
        return {
          id: `u:${x.id}`,
          rawId: x.id,
          owner_id: x.owner_id,
          kind: (cached.kind as "text" | "illustrated" | "comic" | undefined) || undefined,
          cover: cached.cover || "",
          title: x.title,
          author: x.author || "Không rõ",
          chapters: x.chapters || 1,
          chars: x.chars || 0,
          contributor: x.contributor || "Bạn đọc",
          added: (x.created_at || "").slice(0, 10),
          isSupabaseBook: true
        };
      });
    void enrichSharedBookCoversInBackground();
  }

  const { data: progs } = await appState.sb
    .from("reading_progress")
    .select("*")
    .eq("user_id", appState.currentUser?.id);

  if (Array.isArray(progs)) {
    progs.forEach((p: { book_key: string; chapter?: number; position?: number }) => {
      const localKey = p.book_key.startsWith("lib:") ? p.book_key.slice(4) : p.book_key;
      appState.prefs.progress[String(localKey)] = {
        chapter: p.chapter || 1,
        page: 0,
        position: p.position || 0,
        updatedAt: Date.now()
      };
    });
    savePrefs();
  }
  await syncAnnotationsFromSupabase();
  updateAdminBadgeCount();
}

export function loadLocalUserBooks(): void {
  try {
    const raw = localStorage.getItem(LOCAL_USER_BOOKS_KEY);
    if (raw) {
      const list = JSON.parse(raw) as UserBookRecord[];
      if (Array.isArray(list)) {
        appState.myUserBooks = list;
        appState.sharedUserBooks = list
          .filter((x) => x.shared && x.status === "approved")
          .map((x) => ({
            id: x.id,
            kind: detectBookKindFromData(x.bookData),
            cover: x.bookData?.coverUrl || "",
            title: x.title,
            author: x.author || "Không rõ",
            chapters: x.chapters || 1,
            chars: x.chars || 0,
            contributor: x.contributor || "Bạn đọc",
            added: (x.created_at || "2026").slice(0, 10),
            localData: x.bookData
          }));
      }
    }
  } catch {
    // Bỏ qua lỗi đọc localStorage
  }
  updateAdminBadgeCount();
}

export function saveLocalUserBooks(): void {
  try {
    localStorage.setItem(LOCAL_USER_BOOKS_KEY, JSON.stringify(appState.myUserBooks));
  } catch {
    showSpineToast("Bộ nhớ trình duyệt đã đầy, hãy xóa bớt sách cũ.");
  }
  loadLocalUserBooks();
  updateLibraryHeaderCount();
}

// Tải nhẹ thông tin ảnh bìa & loại truyện (comic / illustrated) cho các cuốn trên kệ chung chưa có cache
async function enrichSharedBookCoversInBackground(): Promise<void> {
  if (!appState.sb) return;
  const metaCache = loadCachedBookMetaMap();
  let anyUpdated = false;

  for (const sbBook of appState.sharedUserBooks) {
    if (!sbBook.rawId || !sbBook.owner_id || metaCache[sbBook.rawId] !== undefined) continue;
    try {
      const { data, error } = await appState.sb.storage
        .from("user-books")
        .download(`${sbBook.owner_id}/${sbBook.rawId}.json`);
      if (error || !data) continue;
      // Chỉ đọc nhanh các file manifest nhẹ (< 600 KB) để lấy bìa truyện tranh / sách minh họa
      if (data.size > 600 * 1024) {
        saveCachedBookMeta(sbBook.rawId, { kind: "text", cover: "" });
        continue;
      }
      const parsed = JSON.parse(await data.text()) as BookContentData;
      const kind = detectBookKindFromData(parsed);
      const cover = parsed.coverUrl || "";
      saveCachedBookMeta(sbBook.rawId, { kind, cover });
      sbBook.kind = kind;
      if (cover) sbBook.cover = cover;
      anyUpdated = true;
    } catch {
      // Bỏ qua lỗi mạng nền
    }
  }

  if (anyUpdated && appState.currentTab === "shelf") {
    appActions.renderBookshelf();
  }
}

async function renderUploadPreviewUI(
  defaultTitle: string,
  payload: PendingUploadPayload
): Promise<void> {
  $input("upTitleInput").value = defaultTitle;
  $input("upAuthorInput").value = "Không rõ";

  const strip = $opt("upComicPreviewStrip");
  const sampleBox = $("upSampleText");

  if (payload.kind === "comic" || payload.kind === "illustrated") {
    const kindLabel =
      payload.kind === "comic" ? "🎨 Truyện tranh / Manga" : "🖼 Sách chữ kèm Tranh minh họa";
    const imgTotal = payload.imageBlobs?.length || Object.keys(payload.bookJson.images || {}).length;
    $("upStatsText").textContent = `${kindLabel}: ${payload.chaptersCount} chương · ${imgTotal} khung tranh · ~${Math.max(1, Math.round(payload.sizeBytes / 1024)).toLocaleString("vi-VN")} KB`;

    if (strip) {
      strip.textContent = "";
      strip.style.display = "flex";
      const previewSources: string[] = [];

      if (payload.imageBlobs && payload.imageBlobs.length > 0) {
        for (const item of payload.imageBlobs.slice(0, 6)) {
          previewSources.push(await blobToDataUrl(item.blob));
        }
      } else if (payload.bookJson.images) {
        previewSources.push(...Object.values(payload.bookJson.images).slice(0, 6));
      }

      previewSources.forEach((src) => {
        const img = document.createElement("img");
        img.src = src;
        img.alt = "Xem trước trang truyện";
        strip.append(img);
      });
    }

    if (payload.kind === "comic") {
      const chapList = Object.values(payload.bookJson.titles).slice(0, 8).join(" · ");
      sampleBox.textContent = `Danh sách chương đã nhận diện: ${chapList}`;
    } else {
      const firstTitle = payload.bookJson.titles["1"] || "Chương 1";
      const firstBody = (payload.bookJson.texts["1"] || "").slice(0, 700);
      sampleBox.textContent = `[${firstTitle}]\n\n${firstBody}…`;
    }
  } else {
    if (strip) {
      strip.textContent = "";
      strip.style.display = "none";
    }
    $("upStatsText").textContent = `Đã tách thành công: ${payload.chaptersCount} chương · ${payload.chars.toLocaleString("vi-VN")} ký tự · ${Math.round(payload.sizeBytes / 1024)} KB`;
    const firstTitle = payload.bookJson.titles["1"] || "Chương 1";
    const firstBody = payload.bookJson.texts["1"] || "";
    sampleBox.textContent = `[${firstTitle}]\n\n${firstBody.slice(0, 900)}${firstBody.length > 900 ? "…" : ""}`;
  }

  const exportZipBtn = $opt("btnExportWebpZip");
  if (exportZipBtn) {
    exportZipBtn.style.display =
      payload.imageBlobs && payload.imageBlobs.length > 0 ? "inline-flex" : "none";
  }

  appState.pendingUploadData = payload;
  $("uploadPreviewBox").style.display = "block";
}

function getSelectedComicQuality(): ComicQualityPreset {
  const raw = ($opt("comicQualitySelect") as HTMLSelectElement | null)?.value;
  if (raw === "balanced" || raw === "hd") return raw;
  return "eco";
}

export async function handleExportPendingComicZip(): Promise<void> {
  if (!appState.pendingUploadData || !appState.pendingUploadData.imageBlobs?.length) return;
  const title = ($input("upTitleInput").value || "").trim() || "truyen-tranh";
  const btn = $opt("btnExportWebpZip") as HTMLButtonElement | null;
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Đang đóng gói .zip…";
  }
  try {
    const { zipBlob, folderSlug } = await exportComicPayloadAsZip(
      title,
      appState.pendingUploadData
    );
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${folderSlug}-webp.zip`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showSpineToast(
      `Đã tải '${folderSlug}-webp.zip'! Hãy giải nén đưa lên Repo GitHub Public rồi dán link vào tab GitHub để tốn 0 MB Supabase.`
    );
  } catch (err) {
    showSpineToast(err instanceof Error ? err.message : String(err));
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "📦 Tải gói .webp nhẹ (.zip) đưa lên GitHub (0 MB Cloud)";
    }
  }
}

export async function handleSelectedBookFiles(
  fileList: FileList | File[] | null | undefined
): Promise<void> {
  const files = fileList ? Array.from(fileList) : [];
  if (!files.length) return;

  const progEl = $("uploadProgressText");
  $("uploadPreviewBox").style.display = "none";
  appState.pendingUploadData = null;
  const qualityPreset = getSelectedComicQuality();

  try {
    // Nếu người dùng chọn nhiều file ảnh (.jpg, .png, .webp) cùng lúc -> gom thành bộ truyện tranh
    if (files.length > 1 || /\.(jpe?g|png|webp|gif|bmp)$/i.test(files[0].name)) {
      const entries = files
        .filter((f) => /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name))
        .map((f) => ({ name: f.webkitRelativePath || f.name, blob: f }));
      progEl.textContent = `Đang tối ưu & nén ${entries.length} trang ảnh sang WebP siêu nhẹ…`;
      const payload = await buildComicFromImageFiles(
        entries,
        (cur, total) => {
          progEl.textContent = `Đang tối ưu & nén trang ảnh ${cur} / ${total} sang WebP…`;
        },
        qualityPreset
      );
      const baseTitle = files[0].name.replace(/\.[^.]+$/, "").replace(/[_-\d]+$/g, "").trim() || "Truyện tranh mới";
      await renderUploadPreviewUI(baseTitle, payload);
      progEl.textContent = `Đã nén xong ${entries.length} trang tranh! Kiểm tra dung lượng bên dưới.`;
      return;
    }

    const file = files[0];
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    const defaultTitle = file.name
      .replace(/\.(pdf|txt|zip|cbz)$/i, "")
      .replace(/[_-]+/g, " ")
      .trim();

    if (ext === "zip" || ext === "cbz") {
      progEl.textContent = `Đang giải nén kho ảnh từ file ${file.name}…`;
      const entries = await unpackZipImageEntries(file);
      const payload = await buildComicFromImageFiles(
        entries,
        (cur, total) => {
          progEl.textContent = `Đang khử nhiễu & nén trang tranh ${cur} / ${total} sang WebP…`;
        },
        qualityPreset
      );
      await renderUploadPreviewUI(defaultTitle, payload);
      progEl.textContent = `Đã giải nén & tối ưu xong ${file.name}!`;
      return;
    }

    const importMode = (($opt("pdfImportModeSelect") as HTMLSelectElement | null)?.value ||
      "auto-text") as PdfImportMode;
    const wrapped = !$input("chkNoUnwrap").checked;

    if (ext === "pdf") {
      if (importMode === "comic") {
        progEl.textContent = "Đang khử nhiễu & nén trang truyện tranh siêu nhẹ từ PDF…";
        const payload = await extractComicFromPdfFile(
          file,
          (p, total) => {
            progEl.textContent = `Đang tối ưu trang tranh ${p} / ${total} sang WebP siêu nhẹ…`;
          },
          qualityPreset
        );
        await renderUploadPreviewUI(defaultTitle, payload);
        progEl.textContent = `Đã chuyển đổi xong ${file.name} sang Truyện tranh siêu nhẹ!`;
        return;
      }

      if (importMode === "illustrated") {
        progEl.textContent = "Đang tách chữ và trích xuất tranh minh họa từ PDF…";
        const payload = await extractIllustratedBookFromPdf(file, wrapped, (p, total) => {
          progEl.textContent = `Đang đọc chữ & quét tranh trang ${p} / ${total}…`;
        });
        await renderUploadPreviewUI(defaultTitle, payload);
        progEl.textContent = `Đã xử lý xong sách minh họa ${file.name}!`;
        return;
      }

      // Chế độ auto-text: ưu tiên tách chữ 2D, nếu phát hiện PDF toàn trang ảnh (truyện tranh / bản scan) thì tự động chuyển sang chế độ Truyện tranh!
      progEl.textContent = "Đang khởi tạo bộ đọc PDF…";
      try {
        const rawText = await extractTextFromPdfFile(file, (p, total) => {
          progEl.textContent = `Đang tách chữ trang ${p} / ${total}…`;
        });
        const { chapters } = convertText(rawText, { wrapped });
        if (!chapters.length) throw new Error("PDF không có chương chữ");

        const bookJson = toBookJson(chapters);
        bookJson.kind = "text";
        const jsonStr = JSON.stringify(bookJson);
        const sizeBytes = new Blob([jsonStr]).size;
        const totalChars = chapters.reduce((acc, c) => acc + Array.from(c.body).length, 0);

        if (totalChars > 3_000_000) {
          throw new Error(
            `Sách vượt quá giới hạn 3.000.000 ký tự (${totalChars.toLocaleString("vi-VN")} ký tự).`
          );
        }
        if (sizeBytes > 10 * 1024 * 1024) {
          throw new Error("Dữ liệu chữ sau khi xử lý vượt quá 10 MB.");
        }

        await renderUploadPreviewUI(defaultTitle, {
          kind: "text",
          chaptersCount: chapters.length,
          chars: Math.max(1, totalChars),
          sizeBytes,
          bookJson,
          jsonStr
        });
        progEl.textContent = `Đã đọc xong file ${file.name}. Kiểm tra bản xem trước bên dưới rồi bấm Lưu.`;
        return;
      } catch (pdfErr) {
        const errMsg = pdfErr instanceof Error ? pdfErr.message : String(pdfErr);
        if (/ảnh scan|không trích xuất|không có chương/i.test(errMsg)) {
          progEl.textContent =
            "Phát hiện PDF dạng trang ảnh — đang tự động khử nhiễu & chuyển sang Truyện tranh WebP siêu nhẹ…";
          const comicPayload = await extractComicFromPdfFile(
            file,
            (p, total) => {
              progEl.textContent = `Đang tối ưu trang ảnh ${p} / ${total} sang WebP siêu nhẹ…`;
            },
            qualityPreset
          );
          await renderUploadPreviewUI(defaultTitle, comicPayload);
          progEl.textContent = `Đã chuyển PDF ảnh ${file.name} thành Truyện tranh siêu nhẹ!`;
          return;
        }
        throw pdfErr;
      }
    }

    if (ext === "txt") {
      progEl.textContent = "Đang đọc file văn bản…";
      const rawText = repairDetachedDropCaps(
        repairBrokenVietnamesePdfSpacing((await file.text()).normalize("NFC"))
      );
      const { chapters } = convertText(rawText, { wrapped });
      if (!chapters.length) {
        throw new Error("Không trích xuất được nội dung chương hợp lệ từ file này.");
      }
      const bookJson = toBookJson(chapters);
      bookJson.kind = "text";
      const jsonStr = JSON.stringify(bookJson);
      const sizeBytes = new Blob([jsonStr]).size;
      const totalChars = chapters.reduce((acc, c) => acc + Array.from(c.body).length, 0);
      await renderUploadPreviewUI(defaultTitle, {
        kind: "text",
        chaptersCount: chapters.length,
        chars: Math.max(1, totalChars),
        sizeBytes,
        bookJson,
        jsonStr
      });
      progEl.textContent = `Đã đọc xong file ${file.name}.`;
      return;
    }

    throw new Error("Chỉ hỗ trợ file .pdf, .zip, .cbz, ảnh (.jpg/.png/.webp) hoặc .txt");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    progEl.textContent = `Lỗi: ${msg}`;
    showSpineToast(msg);
  }
}

export async function handleSelectedBookFile(file: File | null | undefined): Promise<void> {
  await handleSelectedBookFiles(file ? [file] : []);
}

export async function handleScanGithubComic(): Promise<void> {
  const area = document.getElementById("githubRepoUrlInput") as HTMLTextAreaElement | null;
  const statusEl = $opt("githubScanStatus");
  const btn = $opt("btnScanGithubComic") as HTMLButtonElement | null;
  if (!area) return;

  if (btn) {
    btn.disabled = true;
    btn.textContent = "Đang quét kho ảnh…";
  }
  if (statusEl) statusEl.textContent = "Đang kết nối GitHub API để lấy danh sách chương & ảnh…";
  $("uploadPreviewBox").style.display = "none";

  try {
    const { suggestedTitle, payload } = await importComicFromGithubOrUrls(area.value);
    await renderUploadPreviewUI(suggestedTitle, payload);
    if (statusEl) {
      statusEl.textContent = `✓ Đã tìm thấy ${payload.chaptersCount} chương (${payload.chars} trang tranh qua CDN)!`;
    }
    showSpineToast(`Đã quét thành công bộ truyện '${suggestedTitle}' từ GitHub!`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (statusEl) statusEl.textContent = `Lỗi: ${msg}`;
    showSpineToast(msg);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "🔍 Quét chương & ảnh tự động →";
    }
  }
}

export function switchUploadSourceTab(mode: "file" | "github"): void {
  appState.uploadSourceTab = mode;
  $opt("btnUploadTabFile")?.classList.toggle("active", mode === "file");
  $opt("btnUploadTabGithub")?.classList.toggle("active", mode === "github");
  const pFile = $opt("uploadPaneFile");
  const pGh = $opt("uploadPaneGithub");
  if (pFile) pFile.style.display = mode === "file" ? "block" : "none";
  if (pGh) pGh.style.display = mode === "github" ? "block" : "none";
}

export function syncGithubDataStorageBarUI(): void {
  const bar = $opt("ghDataStorageBar");
  if (!bar) return;
  const canConfigure = !appState.sb || isAdminUser();
  bar.style.display = canConfigure ? "block" : "none";
  if (!canConfigure) return;

  const cfg = loadGithubDataRepoConfig();
  const badge = $opt("ghDataStatusBadge");
  const repoLbl = $opt("ghDataRepoLabel");
  const autoWrap = $opt("ghAutoPushWrap");
  const autoChk = $opt("chkAutoPushGithub") as HTMLInputElement | null;
  const btnToggle = $opt("btnToggleGhConfig");
  const repoIn = $opt("ghDataRepoInput") as HTMLInputElement | null;
  const tokIn = $opt("ghDataTokenInput") as HTMLInputElement | null;

  if (repoLbl) repoLbl.textContent = cfg.repo || DEFAULT_GITHUB_DATA_REPO;
  if (repoIn && !repoIn.value) {
    repoIn.value = `https://github.com/${cfg.repo || DEFAULT_GITHUB_DATA_REPO}.git`;
  }
  if (tokIn && cfg.token && !tokIn.value) {
    tokIn.value = cfg.token;
  }

  if (cfg.token) {
    if (badge) {
      badge.className = "gh-data-pill connected";
      badge.textContent = cfg.enabled
        ? "🟢 Đã kết nối · Tự đẩy ảnh sang GitHub (0 MB Supabase)"
        : "⚪ Đã lưu Token (Đang tạm tắt tự đẩy)";
    }
    if (autoWrap) autoWrap.style.display = "inline-flex";
    if (autoChk) autoChk.checked = cfg.enabled;
    if (btnToggle) btnToggle.textContent = "⚙️ Đổi Token / Kho";
  } else {
    if (badge) {
      badge.className = "gh-data-pill";
      badge.textContent = "🟡 Chưa gắn Token (Ảnh đang lưu trên Supabase)";
    }
    if (autoWrap) autoWrap.style.display = "none";
    if (btnToggle) btnToggle.textContent = "🔑 Gắn Token tự động đẩy ảnh";
  }
}

export function toggleGithubDataConfigDrawer(): void {
  const drawer = $opt("ghDataConfigDrawer");
  if (!drawer) return;
  const isOpen = drawer.style.display !== "none";
  drawer.style.display = isOpen ? "none" : "block";
}

export async function handleSaveGithubDataConfig(): Promise<void> {
  const repoIn = $opt("ghDataRepoInput") as HTMLInputElement | null;
  const tokIn = $opt("ghDataTokenInput") as HTMLInputElement | null;
  const msgEl = $opt("ghDataTestMsg");
  const btn = $opt("btnSaveGhConfig") as HTMLButtonElement | null;
  if (!repoIn || !tokIn) return;

  if (btn) {
    btn.disabled = true;
    btn.textContent = "Đang kiểm tra & khởi tạo kho…";
  }
  if (msgEl) {
    msgEl.style.color = "var(--fg-muted)";
    msgEl.textContent = "Đang kết nối GitHub API và chuẩn bị nhánh main…";
  }

  try {
    const { slug, branch } = await verifyAndInitGithubDataRepo(repoIn.value, tokIn.value);
    saveGithubDataRepoConfig({ repo: slug, token: tokIn.value.trim(), enabled: true });
    syncGithubDataStorageBarUI();
    if (msgEl) {
      msgEl.style.color = "#1e8449";
      msgEl.textContent = `✓ Đã kết nối '${slug}' (nhánh ${branch})! Từ giờ bấm Lưu truyện là ảnh tự bắn thẳng sang GitHub (0 MB Supabase).`;
    }
    showSpineToast(`Đã kích hoạt kho lưu trữ ảnh '${slug}' thành công!`);
    setTimeout(() => {
      const drawer = $opt("ghDataConfigDrawer");
      if (drawer) drawer.style.display = "none";
    }, 1800);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    if (msgEl) {
      msgEl.style.color = "#c0392b";
      msgEl.textContent = `✕ ${errMsg}`;
    }
    showSpineToast(errMsg);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "🔌 Kiểm tra & Kích hoạt Kho GitHub →";
    }
  }
}

export function handleClearGithubDataConfig(): void {
  const repoIn = $opt("ghDataRepoInput") as HTMLInputElement | null;
  const tokIn = $opt("ghDataTokenInput") as HTMLInputElement | null;
  const msgEl = $opt("ghDataTestMsg");
  const keepSlug = normalizeGithubRepoSlug(repoIn?.value || DEFAULT_GITHUB_DATA_REPO);
  saveGithubDataRepoConfig({ repo: keepSlug, token: "", enabled: false });
  if (tokIn) tokIn.value = "";
  if (msgEl) {
    msgEl.style.color = "var(--fg-muted)";
    msgEl.textContent = "Đã xóa Token khỏi trình duyệt.";
  }
  syncGithubDataStorageBarUI();
  showSpineToast("Đã ngắt kết nối Token GitHub trên trình duyệt này.");
}

export async function submitPendingUserBook(): Promise<void> {
  if (!appState.pendingUploadData) return;
  const title = ($input("upTitleInput").value || "").trim() || "Sách chưa đặt tên";
  const author = ($input("upAuthorInput").value || "").trim() || "Không rõ";

  const myPendingCount = appState.myUserBooks.filter((x) => x.status === "pending").length;
  if (appState.myUserBooks.length >= 50) {
    showSpineToast("Đã đạt giới hạn 50 sách của bạn. Hãy xóa bớt sách cũ.");
    return;
  }
  if (myPendingCount >= 10) {
    showSpineToast("Bạn đang có 10 sách chờ duyệt. Hãy đợi Admin duyệt bớt rồi gửi tiếp.");
    return;
  }

  const btn = $("btnSubmitBook") as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = "Đang gửi…";

  try {
    if (appState.sb && appState.currentUser && isApprovedUser()) {
      const bookId = crypto.randomUUID();
      const uploadedPaths: string[] = [];
      const imgBlobs = appState.pendingUploadData.imageBlobs || [];
      const ghCfg = loadGithubDataRepoConfig();
      const useGithubStorage =
        imgBlobs.length > 0 && Boolean(ghCfg.token) && ghCfg.enabled && isAdminUser();

      let finalJsonStr = appState.pendingUploadData.jsonStr;
      let finalSizeBytes = appState.pendingUploadData.sizeBytes;
      let finalCoverUrl = appState.pendingUploadData.bookJson.coverUrl || "";

      if (useGithubStorage) {
        // Đẩy toàn bộ trang ảnh .webp sang Repo GitHub riêng (tuyenvibecode/data-truyen) chỉ trong 1 Commit -> tốn 0 MB ảnh trên Supabase!
        btn.textContent = `Đang kết nối kho ${ghCfg.repo}…`;
        const { cdnImages, firstCoverUrl } = await pushComicImagesToGithubRepo(
          title,
          bookId,
          imgBlobs,
          ghCfg,
          (done, total) => {
            btn.textContent = `Đang đẩy ảnh lên GitHub ${done}/${total}…`;
          }
        );

        const ghBookJson: BookContentData = {
          ...appState.pendingUploadData.bookJson,
          coverUrl: finalCoverUrl || firstCoverUrl,
          images: {
            ...(appState.pendingUploadData.bookJson.images || {}),
            ...cdnImages
          }
        };
        finalCoverUrl = ghBookJson.coverUrl || "";
        finalJsonStr = JSON.stringify(ghBookJson);
        finalSizeBytes = new Blob([finalJsonStr]).size;
      } else if (imgBlobs.length > 0) {
        // Nếu chưa gắn Token GitHub: tải song song theo lô 4 ảnh vào Supabase Storage <uid>/<bookId>.json/<img.webp>
        const BATCH = 4;
        for (let i = 0; i < imgBlobs.length; i += BATCH) {
          const slice = imgBlobs.slice(i, i + BATCH);
          btn.textContent = `Đang tải ảnh ${Math.min(i + BATCH, imgBlobs.length)}/${imgBlobs.length}…`;
          await Promise.all(
            slice.map(async (imgItem) => {
              const imgPath = `${appState.currentUser.id}/${bookId}.json/${imgItem.fileName}`;
              const { error: imgErr } = await appState.sb.storage
                .from("user-books")
                .upload(imgPath, imgItem.blob, {
                  contentType: "image/webp",
                  upsert: true
                });
              if (imgErr) {
                throw new Error(`Lỗi tải trang ảnh ${imgItem.fileName}: ${imgErr.message}`);
              }
              uploadedPaths.push(imgPath);
            })
          );
        }
      }

      btn.textContent = "Đang lưu mục lục…";
      const filePath = `${appState.currentUser.id}/${bookId}.json`;
      const blob = new Blob([finalJsonStr], { type: "application/json" });

      const { error: upErr } = await appState.sb.storage.from("user-books").upload(filePath, blob, {
        contentType: "application/json",
        upsert: false
      });
      if (upErr) {
        if (uploadedPaths.length) {
          await appState.sb.storage.from("user-books").remove(uploadedPaths);
        }
        throw new Error("Lỗi tải dữ liệu lên Storage: " + upErr.message);
      }
      uploadedPaths.push(filePath);

      const { error: dbErr } = await appState.sb.from("user_books").insert({
        id: bookId,
        owner_id: appState.currentUser.id,
        title,
        author,
        chapters: appState.pendingUploadData.chaptersCount,
        chars: Math.max(1, appState.pendingUploadData.chars),
        size_bytes: finalSizeBytes
      });
      if (dbErr) {
        await appState.sb.storage.from("user-books").remove(uploadedPaths);
        throw new Error(dbErr.message);
      }

      saveCachedBookMeta(bookId, {
        kind: appState.pendingUploadData.kind,
        cover: finalCoverUrl
      });
      await loadSupabaseBooksAndProgress();
      showSpineToast(
        useGithubStorage
          ? `Đã đẩy ${imgBlobs.length} trang tranh sang GitHub (${ghCfg.repo}) — chỉ tốn ${Math.max(1, Math.round(finalSizeBytes / 1024))} KB trên Supabase!`
          : `Đã gửi '${title}' lên hàng chờ Admin duyệt!`
      );
    } else {
      // Chế độ lưu cục bộ trên trình duyệt: nhúng DataURL cho ảnh để xem offline
      const localBookJson: BookContentData = {
        ...appState.pendingUploadData.bookJson,
        images: { ...(appState.pendingUploadData.bookJson.images || {}) }
      };
      if (appState.pendingUploadData.imageBlobs?.length) {
        for (const item of appState.pendingUploadData.imageBlobs) {
          localBookJson.images![item.key] = await blobToDataUrl(item.blob);
        }
      }

      const localId = `u:local-${Date.now()}`;
      appState.myUserBooks.unshift({
        id: localId,
        owner_id: "local",
        title,
        author,
        chapters: appState.pendingUploadData.chaptersCount,
        chars: appState.pendingUploadData.chars,
        size_bytes: appState.pendingUploadData.sizeBytes,
        status: "pending",
        shared: false,
        contributor: "",
        reject_reason: "",
        created_at: new Date().toISOString(),
        bookData: localBookJson
      });
      saveLocalUserBooks();
      showSpineToast(`Đã lưu '${title}' (vào tab Dashboard để duyệt thử)!`);
    }

    $("uploadPreviewBox").style.display = "none";
    $("uploadProgressText").textContent =
      "Hỗ trợ PDF có lớp chữ (tối đa 30 MB) hoặc file văn bản .txt";
    appState.pendingUploadData = null;
    renderMyBooksList();
  } catch (err) {
    showSpineToast(err instanceof Error ? err.message : String(err));
  } finally {
    btn.disabled = false;
    btn.textContent = "Lưu & Gửi sách →";
  }
}

export function renderMyBooksList(): void {
  const box = $("myBooksListContainer");
  box.textContent = "";

  if (!appState.myUserBooks.length) {
    const p = document.createElement("p");
    p.style.color = "var(--fg-muted)";
    p.textContent =
      "Bạn chưa tải lên cuốn sách nào. Hãy chọn một file PDF hoặc TXT ở khung phía trên.";
    box.append(p);
    return;
  }

  const table = document.createElement("table");
  table.className = "table-list";
  const thead = document.createElement("thead");
  const hRow = document.createElement("tr");
  ["Tên sách", "Tác giả", "Số chương / Ký tự", "Trạng thái", "Thao tác"].forEach((h) => {
    const th = document.createElement("th");
    th.textContent = h;
    hRow.append(th);
  });
  thead.append(hRow);
  table.append(thead);

  const tbody = document.createElement("tbody");
  appState.myUserBooks.forEach((b) => {
    const tr = document.createElement("tr");

    const tdTitle = document.createElement("td");
    const strong = document.createElement("strong");
    strong.textContent = b.title;
    tdTitle.append(strong);

    const tdAuthor = document.createElement("td");
    tdAuthor.textContent = b.author || "Không rõ";

    const tdMeta = document.createElement("td");
    tdMeta.textContent = `${b.chapters || 1} chương · ${(b.chars || 0).toLocaleString("vi-VN")} ký tự`;

    const tdStatus = document.createElement("td");
    const pill = document.createElement("span");
    if (b.shared && b.status === "approved") {
      pill.className = "status-pill status-shared";
      pill.textContent = "Trên kệ chung";
    } else if (b.status === "approved") {
      pill.className = "status-pill status-approved";
      pill.textContent = "Đã duyệt";
    } else if (b.status === "rejected") {
      pill.className = "status-pill status-rejected";
      pill.textContent = "Bị từ chối";
    } else {
      pill.className = "status-pill status-pending";
      pill.textContent = "Chờ duyệt";
    }
    tdStatus.append(pill);

    if (b.status === "rejected" && b.reject_reason) {
      const reason = document.createElement("div");
      reason.style.fontSize = "12px";
      reason.style.color = "#c0392b";
      reason.style.marginTop = "4px";
      reason.textContent = `Lý do: ${b.reject_reason}`;
      tdStatus.append(reason);
    }

    const tdAct = document.createElement("td");
    const actWrap = document.createElement("div");
    actWrap.style.display = "flex";
    actWrap.style.gap = "8px";
    actWrap.style.flexWrap = "wrap";

    if (b.status !== "rejected") {
      const btnRead = document.createElement("button");
      btnRead.type = "button";
      btnRead.className = "btn-primary";
      btnRead.style.padding = "5px 12px";
      btnRead.style.fontSize = "12.5px";
      btnRead.textContent = b.status === "approved" ? "Mở đọc 3D" : "Đọc thử 3D";
      btnRead.onclick = () => {
        void appActions.openBook({
          id: b.id.startsWith("u:") ? b.id : `u:${b.id}`,
          rawId: b.id,
          owner_id: b.owner_id,
          title: b.title,
          author: b.author,
          chapters: b.chapters,
          isSupabaseBook: Boolean(appState.sb && b.owner_id !== "local"),
          localData: b.bookData
        });
      };
      actWrap.append(btnRead);
    }

    if (!b.shared) {
      const btnDel = document.createElement("button");
      btnDel.type = "button";
      btnDel.className = "icon-btn";
      btnDel.textContent = "Xóa";
      btnDel.onclick = () => {
        void deleteUserBook(b, false);
      };
      actWrap.append(btnDel);
    }

    tdAct.append(actWrap);
    tr.append(tdTitle, tdAuthor, tdMeta, tdStatus, tdAct);
    tbody.append(tr);
  });

  table.append(tbody);
  box.append(table);
}

export async function deleteUserBook(b: UserBookRecord, byAdmin: boolean): Promise<void> {
  if (b.shared && !byAdmin) {
    showSpineToast("Sách đã lên kệ chung, hãy nhờ Admin gỡ hoặc xóa giúp bạn.");
    return;
  }
  if (appState.sb && b.owner_id !== "local") {
    const folderPrefix = `${b.owner_id}/${b.id}.json`;
    const pathsToRemove = [folderPrefix];
    const { data: subFiles } = await appState.sb.storage.from("user-books").list(folderPrefix, {
      limit: 600
    });
    if (Array.isArray(subFiles)) {
      subFiles.forEach((f: { name?: string }) => {
        if (f && f.name) pathsToRemove.push(`${folderPrefix}/${f.name}`);
      });
    }
    await appState.sb.storage.from("user-books").remove(pathsToRemove);
    const { error } = await appState.sb.from("user_books").delete().eq("id", b.id);
    if (error) {
      showSpineToast("Không xóa được: " + error.message);
      return;
    }
    await loadSupabaseBooksAndProgress();
  } else {
    appState.myUserBooks = appState.myUserBooks.filter((x) => x.id !== b.id);
    saveLocalUserBooks();
  }
  showSpineToast(`Đã xóa sách '${b.title}'.`);
  if (appState.currentTab === "mybooks") renderMyBooksList();
  if (appState.currentTab === "admin") await appActions.renderAdminDashboard();
}

export function loadLocalFeedbacks(): FeedbackItem[] {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_FEEDBACKS_KEY) || "[]");
    return Array.isArray(list) ? (list as FeedbackItem[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalFeedbacks(list: FeedbackItem[]): void {
  try {
    localStorage.setItem(LOCAL_FEEDBACKS_KEY, JSON.stringify(list));
  } catch {
    // Bỏ qua lỗi ghi localStorage
  }
}

export function getSeenReplyIds(): string[] {
  try {
    const arr = JSON.parse(localStorage.getItem(FEEDBACK_SEEN_KEY) || "[]");
    return Array.isArray(arr) ? (arr as string[]) : [];
  } catch {
    return [];
  }
}

export function updateUserFeedbackBadge(): void {
  const badge = $opt("userFeedbackBadge");
  if (!badge) return;
  if (isAdminUser()) {
    badge.style.display = "none";
    return;
  }
  const seen = getSeenReplyIds();
  const unseen = appState.myFeedbacks.filter(
    (f) => f.status === "replied" && !seen.includes(f.id)
  ).length;
  badge.textContent = String(unseen);
  badge.style.display = unseen > 0 ? "inline-block" : "none";
}

export function markFeedbackRepliesSeen(): void {
  const ids = appState.myFeedbacks.filter((f) => f.status === "replied").map((f) => f.id);
  try {
    localStorage.setItem(FEEDBACK_SEEN_KEY, JSON.stringify(ids));
  } catch {
    // Bỏ qua lỗi ghi localStorage
  }
  updateUserFeedbackBadge();
}

export async function loadMyFeedbacks(): Promise<void> {
  if (appState.sb && appState.currentUser && isApprovedUser()) {
    const { data } = await appState.sb
      .from("user_feedbacks")
      .select("*")
      .eq("user_id", appState.currentUser.id)
      .order("created_at", { ascending: false });
    appState.myFeedbacks = Array.isArray(data) ? (data as FeedbackItem[]) : [];
  } else if (!appState.sb) {
    appState.myFeedbacks = loadLocalFeedbacks();
  }
  updateUserFeedbackBadge();
  if (appState.currentTab === "feedback") renderMyFeedbacks();
}

export async function submitUserFeedback(e: Event): Promise<void> {
  e.preventDefault();
  const subjectInput = $input("fbSubjectInput");
  const messageInput = document.getElementById("fbMessageInput") as HTMLTextAreaElement;
  const subject = (subjectInput.value || "").trim();
  const message = (messageInput.value || "").trim();

  if (!subject || !message) {
    showSpineToast("Vui lòng nhập đủ Tiêu đề và Nội dung góp ý.");
    return;
  }
  if (subject.length > 200 || message.length > 4000) {
    showSpineToast("Góp ý quá dài (tiêu đề tối đa 200, nội dung tối đa 4000 ký tự).");
    return;
  }

  const btn = $("btnSubmitFeedback") as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = "Đang gửi…";
  try {
    if (appState.sb && appState.currentUser) {
      const { error } = await appState.sb.from("user_feedbacks").insert({
        user_id: appState.currentUser.id,
        username: getProfileUsername(appState.currentProfile),
        display_name: getProfileFullName(appState.currentProfile),
        subject,
        message
      });
      if (error) {
        showSpineToast("Không gửi được góp ý: " + error.message);
        return;
      }
    } else {
      const list = loadLocalFeedbacks();
      list.unshift({
        id: `local-${Date.now()}`,
        user_id: "local",
        username: "admin",
        display_name: "Bạn (trên máy)",
        subject,
        message,
        status: "pending",
        admin_reply: null,
        created_at: new Date().toISOString()
      });
      saveLocalFeedbacks(list);
    }
    subjectInput.value = "";
    messageInput.value = "";
    showSpineToast("Đã gửi góp ý! Admin sẽ phản hồi sớm.");
    await loadMyFeedbacks();
    renderMyFeedbacks();
  } finally {
    btn.disabled = false;
    btn.textContent = "Gửi góp ý →";
  }
}

export function buildFeedbackCard(
  f: FeedbackItem,
  opts: { showSender: boolean; adminActions: boolean; onRerender?: () => void }
): HTMLElement {
  const isReplied = f.status === "replied" || Boolean(f.admin_reply);
  const card = document.createElement("div");
  card.className = "fb-card " + (isReplied ? "replied" : "pending-ticket");

  const top = document.createElement("div");
  top.className = "fb-ticket-top";

  const senderRow = document.createElement("div");
  senderRow.className = "fb-sender-row";

  const senderName = formatPrettyName(f.display_name || f.username || "Thành viên");
  const av = document.createElement("div");
  av.className = "fb-avatar-sm";
  const avColors = ["#8C583A", "#355C7D", "#2E6B56", "#6D3D6E", "#9C4A3B"];
  av.style.setProperty("--av-bg", avColors[(senderName.charCodeAt(0) || 0) % avColors.length]);
  av.textContent = (senderName.charAt(0) || "U").toUpperCase();

  const headText = document.createElement("div");
  headText.style.minWidth = "0";
  const subjLine = document.createElement("div");
  subjLine.className = "fb-subject-line";
  const title = document.createElement("span");
  title.textContent = f.subject;
  subjLine.append(title);

  const meta = document.createElement("div");
  meta.className = "fb-card-meta";
  meta.textContent = opts.showSender
    ? `${senderName} (@${f.username || "user"}) · ${formatDateTime(f.created_at)}`
    : `Đã gửi lúc ${formatDateTime(f.created_at)}`;
  headText.append(subjLine, meta);
  senderRow.append(av, headText);

  const rightBox = document.createElement("div");
  rightBox.className = "fb-top-right";

  const pill = document.createElement("span");
  pill.className = "status-pill " + (isReplied ? "status-approved" : "status-pending");
  const dot = document.createElement("span");
  dot.className = "status-dot-ind";
  const pTxt = document.createElement("span");
  pTxt.textContent = isReplied ? "Đã phản hồi" : "Chờ phản hồi";
  pill.append(dot, pTxt);
  rightBox.append(pill);

  if (opts.adminActions) {
    if (isReplied && appState.editingFeedbackId !== f.id) {
      const btnEdit = document.createElement("button");
      btnEdit.type = "button";
      btnEdit.className = "tbl-btn";
      btnEdit.textContent = "✎ Sửa trả lời";
      btnEdit.onclick = () => {
        appState.editingFeedbackId = f.id;
        if (opts.onRerender) opts.onRerender();
      };
      rightBox.append(btnEdit);
    }
    const btnDel = document.createElement("button");
    btnDel.type = "button";
    btnDel.className = "tbl-btn danger";
    btnDel.textContent = "Xóa";
    btnDel.onclick = () => {
      void adminDeleteFeedback(f);
    };
    rightBox.append(btnDel);
  }

  top.append(senderRow, rightBox);
  card.append(top);

  const thread = document.createElement("div");
  thread.className = "fb-thread-indent";

  const body = document.createElement("div");
  body.className = "fb-card-body";
  body.textContent = f.message;
  thread.append(body);

  if (f.admin_reply) {
    const reply = document.createElement("div");
    reply.className = "fb-reply-box";
    const rl = document.createElement("div");
    rl.className = "fb-reply-label";
    rl.textContent =
      "🛡 Phản hồi từ Quản trị viên" + (f.replied_at ? ` · ${formatDateTime(f.replied_at)}` : "");
    const rt = document.createElement("div");
    rt.textContent = f.admin_reply;
    reply.append(rl, rt);
    thread.append(reply);
  }

  if (opts.adminActions && (!isReplied || appState.editingFeedbackId === f.id)) {
    const composer = document.createElement("div");
    composer.className = "fb-inline-composer";

    const replyArea = document.createElement("textarea");
    replyArea.className = "text-input";
    replyArea.rows = 1;
    replyArea.style.fontFamily = "inherit";
    replyArea.placeholder = isReplied
      ? "Nhập nội dung phản hồi mới…"
      : `Nhập phản hồi nhanh cho ${senderName}…`;
    replyArea.value = isReplied && appState.editingFeedbackId === f.id ? f.admin_reply || "" : "";

    const btnSend = document.createElement("button");
    btnSend.type = "button";
    btnSend.className = "btn-primary";
    btnSend.style.padding = "8px 16px";
    btnSend.style.fontSize = "13px";
    btnSend.style.whiteSpace = "nowrap";
    btnSend.textContent = isReplied ? "Lưu cập nhật →" : "Gửi phản hồi →";
    btnSend.onclick = async () => {
      const ok = await adminReplyFeedback(f, replyArea.value);
      if (ok) {
        replyArea.value = "";
        appState.editingFeedbackId = null;
      }
    };

    composer.append(replyArea, btnSend);

    if (isReplied && appState.editingFeedbackId === f.id) {
      const btnCancel = document.createElement("button");
      btnCancel.type = "button";
      btnCancel.className = "tbl-btn";
      btnCancel.style.height = "36px";
      btnCancel.textContent = "Hủy";
      btnCancel.onclick = () => {
        appState.editingFeedbackId = null;
        if (opts.onRerender) opts.onRerender();
      };
      composer.append(btnCancel);
    }

    thread.append(composer);
  }

  card.append(thread);
  return card;
}

export function renderMyFeedbacks(): void {
  const box = $("userFeedbackListWrap");
  box.textContent = "";
  if (!appState.myFeedbacks.length) {
    const p = document.createElement("p");
    p.style.color = "var(--fg-muted)";
    p.textContent = "Bạn chưa gửi góp ý nào.";
    box.append(p);
    return;
  }
  appState.myFeedbacks.forEach((f) =>
    box.append(buildFeedbackCard(f, { showSender: false, adminActions: false }))
  );
}

export function renderAdminFeedbacks(list: FeedbackItem[]): void {
  const wrap = $opt("adminFeedbacksTableWrap");
  const kpiBox = $opt("adminFeedbackKpiStrip");
  if (!wrap) return;
  wrap.textContent = "";
  if (kpiBox) kpiBox.textContent = "";

  const totalCnt = list.length;
  const pendingCnt = list.filter((f) => f.status !== "replied").length;
  const repliedCnt = list.filter((f) => f.status === "replied").length;

  const cntAll = $opt("fbCntAll");
  const cntPending = $opt("fbCntPending");
  const cntReplied = $opt("fbCntReplied");
  if (cntAll) cntAll.textContent = `(${totalCnt})`;
  if (cntPending) cntPending.textContent = `(${pendingCnt})`;
  if (cntReplied) cntReplied.textContent = `(${repliedCnt})`;

  if (kpiBox) {
    const kpis = [
      { key: "all", num: totalCnt, lbl: "Tổng thư góp ý", icon: "💬" },
      { key: "pending", num: pendingCnt, lbl: "Chờ phản hồi", icon: "⏳" },
      { key: "replied", num: repliedCnt, lbl: "Đã giải quyết", icon: "✅" }
    ];
    kpis.forEach((k) => {
      const card = document.createElement("div");
      card.className = "user-kpi-card" + (appState.adminFeedbackFilter === k.key ? " active" : "");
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
        appState.adminFeedbackFilter = k.key;
        document.querySelectorAll("[data-fb-filter]").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-fb-filter") === k.key);
        });
        renderAdminFeedbacks(list);
      };
      kpiBox.append(card);
    });
  }

  const q = ($input("adminFeedbackSearch")?.value || "").trim().toLowerCase();
  const filtered = list.filter((f) => {
    if (appState.adminFeedbackFilter === "pending" && f.status === "replied") return false;
    if (appState.adminFeedbackFilter === "replied" && f.status !== "replied") return false;
    if (q) {
      const hay = `${f.username || ""} ${f.display_name || ""} ${f.subject || ""} ${f.message || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (a.status !== "replied" && b.status === "replied") return -1;
    if (a.status === "replied" && b.status !== "replied") return 1;
    return String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });

  if (!filtered.length) {
    const p = document.createElement("p");
    p.style.color = "var(--fg-muted)";
    p.style.padding = "18px 0";
    p.style.textAlign = "center";
    p.textContent = list.length
      ? "Không có góp ý nào khớp bộ lọc."
      : "Hộp thư trống — chưa có góp ý nào từ thành viên.";
    wrap.append(p);
    return;
  }

  filtered.forEach((f) => {
    wrap.append(
      buildFeedbackCard(f, {
        showSender: true,
        adminActions: true,
        onRerender: () => renderAdminFeedbacks(list)
      })
    );
  });
}

export async function adminReplyFeedback(f: FeedbackItem, text: string): Promise<boolean> {
  const reply = (text || "").trim();
  if (!reply) {
    showSpineToast("Vui lòng nhập nội dung phản hồi.");
    return false;
  }
  const patch = { admin_reply: reply, status: "replied", replied_at: new Date().toISOString() };
  if (appState.sb) {
    const { error } = await appState.sb.from("user_feedbacks").update(patch).eq("id", f.id);
    if (error) {
      showSpineToast("Lỗi gửi phản hồi: " + error.message);
      return false;
    }
  } else {
    const list = loadLocalFeedbacks().map((x) => (x.id === f.id ? Object.assign(x, patch) : x));
    saveLocalFeedbacks(list);
  }
  showSpineToast(`Đã gửi phản hồi cho ${f.display_name || f.username}!`);
  await appActions.renderAdminDashboard();
  return true;
}

export async function adminDeleteFeedback(f: FeedbackItem): Promise<void> {
  if (!window.confirm(`Xóa góp ý '${f.subject}'?`)) return;
  if (appState.sb) {
    const { error } = await appState.sb.from("user_feedbacks").delete().eq("id", f.id);
    if (error) {
      showSpineToast("Lỗi xóa góp ý: " + error.message);
      return;
    }
  } else {
    saveLocalFeedbacks(loadLocalFeedbacks().filter((x) => x.id !== f.id));
  }
  showSpineToast("Đã xóa góp ý.");
  await appActions.renderAdminDashboard();
}

export async function previewUserBookContent(b: UserBookRecord): Promise<void> {
  $("previewModalTitle").textContent = `Xem trước: ${b.title}`;
  $("previewModalMeta").textContent = `Tác giả: ${b.author || "Không rõ"} · ${b.chapters || 1} chương`;
  const bodyEl = $("previewModalBody");
  bodyEl.textContent = "Đang tải nội dung…";
  $("previewModalBackdrop").classList.add("open");

  const tempBookItem = {
    id: b.id.startsWith("u:") ? b.id : `u:${b.id}`,
    rawId: b.id,
    owner_id: b.owner_id,
    title: b.title,
    author: b.author || "Không rõ",
    chapters: b.chapters || 1,
    isSupabaseBook: Boolean(appState.sb && b.owner_id !== "local"),
    localData: b.bookData
  };

  try {
    const data = await loadBookScript(tempBookItem);
    const kind = detectBookKindFromData(data);
    const firstTitle = (data.titles && data.titles["1"]) || "Chương 1";
    const firstBody = (data.texts && data.texts["1"]) || "";

    if (kind === "comic") {
      bodyEl.textContent = "";
      const topRow = document.createElement("div");
      topRow.style.display = "flex";
      topRow.style.justifyContent = "space-between";
      topRow.style.alignItems = "center";
      topRow.style.gap = "10px";
      topRow.style.marginBottom = "12px";

      const chapLbl = document.createElement("strong");
      chapLbl.textContent = `🎨 Truyện tranh — ${firstTitle}`;

      const btnOpenFull = document.createElement("button");
      btnOpenFull.type = "button";
      btnOpenFull.className = "btn-primary";
      btnOpenFull.style.padding = "6px 14px";
      btnOpenFull.style.fontSize = "13px";
      btnOpenFull.textContent = "📖 Mở trong Trình đọc 3D / Webtoon";
      btnOpenFull.onclick = () => {
        $("previewModalBackdrop").classList.remove("open");
        void appActions.openBook(tempBookItem);
      };
      topRow.append(chapLbl, btnOpenFull);

      const strip = document.createElement("div");
      strip.className = "preview-comic-strip";
      const tokens = firstBody
        .split("\n\n")
        .map((p) => parseImgToken(p))
        .filter((x): x is string => Boolean(x))
        .slice(0, 6);
      tokens.forEach((imgKey) => {
        const img = document.createElement("img");
        hydrateReaderImageElement(img, imgKey, tempBookItem);
        strip.append(img);
      });

      bodyEl.append(topRow, strip);
      return;
    }

    bodyEl.textContent = `[${firstTitle}]\n\n${firstBody.slice(0, 2500)}`;
  } catch (err) {
    bodyEl.textContent = err instanceof Error ? err.message : String(err);
  }
}
