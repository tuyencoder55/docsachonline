// Mục đích: Tải sách thành viên (PDF.js + clean.ts), lưu trữ đồng bộ và hộp thư góp ý / phản hồi Admin.
import { syncAnnotationsFromSupabase } from "./annotations";
import { convertText, toBookJson } from "./clean";
import { FEEDBACK_SEEN_KEY, LOCAL_FEEDBACKS_KEY, LOCAL_USER_BOOKS_KEY } from "./config";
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
import type { FeedbackItem, UserBookRecord } from "./types";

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
    appState.myUserBooks = typedBooks.filter((x) => x.owner_id === appState.currentUser?.id);
    appState.sharedUserBooks = typedBooks
      .filter((x) => x.shared && x.status === "approved")
      .map((x) => ({
        id: `u:${x.id}`,
        rawId: x.id,
        owner_id: x.owner_id,
        title: x.title,
        author: x.author || "Không rõ",
        chapters: x.chapters || 1,
        chars: x.chars || 0,
        contributor: x.contributor || "Bạn đọc",
        added: (x.created_at || "").slice(0, 10),
        isSupabaseBook: true
      }));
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

export async function handleSelectedBookFile(file: File | null | undefined): Promise<void> {
  if (!file) return;
  const progEl = $("uploadProgressText");
  $("uploadPreviewBox").style.display = "none";
  appState.pendingUploadData = null;

  try {
    let rawText = "";
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (ext === "pdf") {
      progEl.textContent = "Đang khởi tạo bộ đọc PDF…";
      rawText = await extractTextFromPdfFile(file, (p, total) => {
        progEl.textContent = `Đang tách chữ trang ${p} / ${total}…`;
      });
    } else if (ext === "txt") {
      progEl.textContent = "Đang đọc file văn bản…";
      rawText = repairDetachedDropCaps(
        repairBrokenVietnamesePdfSpacing((await file.text()).normalize("NFC"))
      );
    } else {
      throw new Error("Chỉ hỗ trợ file .pdf hoặc .txt");
    }

    const wrapped = !$input("chkNoUnwrap").checked;
    const { chapters } = convertText(rawText, { wrapped });
    if (!chapters.length) {
      throw new Error("Không trích xuất được nội dung chương hợp lệ từ file này.");
    }

    const bookJson = toBookJson(chapters);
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

    const defaultTitle = file.name
      .replace(/\.(pdf|txt)$/i, "")
      .replace(/[_-]+/g, " ")
      .trim();
    $input("upTitleInput").value = defaultTitle;
    $input("upAuthorInput").value = "Không rõ";
    $("upStatsText").textContent = `Đã tách thành công: ${chapters.length} chương · ${totalChars.toLocaleString("vi-VN")} ký tự · ${Math.round(sizeBytes / 1024)} KB`;

    const firstChap = chapters[0];
    $("upSampleText").textContent = `[${firstChap.title}]\n\n${firstChap.body.slice(0, 900)}${firstChap.body.length > 900 ? "…" : ""}`;

    appState.pendingUploadData = {
      chaptersCount: chapters.length,
      chars: totalChars,
      sizeBytes,
      bookJson,
      jsonStr
    };
    progEl.textContent = `Đã đọc xong file ${file.name}. Kiểm tra bản xem trước bên dưới rồi bấm Lưu & Gửi sách.`;
    $("uploadPreviewBox").style.display = "block";
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    progEl.textContent = `Lỗi: ${msg}`;
    showSpineToast(msg);
  }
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
      const filePath = `${appState.currentUser.id}/${bookId}.json`;
      const blob = new Blob([appState.pendingUploadData.jsonStr], { type: "application/json" });

      const { error: upErr } = await appState.sb.storage.from("user-books").upload(filePath, blob, {
        contentType: "application/json",
        upsert: false
      });
      if (upErr) throw new Error("Lỗi tải file chữ lên Storage: " + upErr.message);

      const { error: dbErr } = await appState.sb.from("user_books").insert({
        id: bookId,
        owner_id: appState.currentUser.id,
        title,
        author,
        chapters: appState.pendingUploadData.chaptersCount,
        chars: appState.pendingUploadData.chars,
        size_bytes: appState.pendingUploadData.sizeBytes
      });
      if (dbErr) {
        await appState.sb.storage.from("user-books").remove([filePath]);
        throw new Error(dbErr.message);
      }
      await loadSupabaseBooksAndProgress();
      showSpineToast(`Đã gửi sách '${title}' lên hàng chờ Admin duyệt!`);
    } else {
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
        bookData: appState.pendingUploadData.bookJson
      });
      saveLocalUserBooks();
      showSpineToast(`Đã lưu sách '${title}' (trạng thái Chờ duyệt — vào tab Dashboard để duyệt thử)!`);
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

    if (b.status === "approved") {
      const btnRead = document.createElement("button");
      btnRead.type = "button";
      btnRead.className = "btn-primary";
      btnRead.style.padding = "5px 12px";
      btnRead.style.fontSize = "12.5px";
      btnRead.textContent = "Mở đọc 3D";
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
    const path = `${b.owner_id}/${b.id}.json`;
    await appState.sb.storage.from("user-books").remove([path]);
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
  $("previewModalBody").textContent = "Đang tải nội dung…";
  $("previewModalBackdrop").classList.add("open");

  try {
    const data = await loadBookScript({
      id: b.id.startsWith("u:") ? b.id : `u:${b.id}`,
      rawId: b.id,
      owner_id: b.owner_id,
      title: b.title,
      author: b.author || "Không rõ",
      isSupabaseBook: Boolean(appState.sb && b.owner_id !== "local"),
      localData: b.bookData
    });
    const firstTitle = (data.titles && data.titles["1"]) || "Chương 1";
    const firstBody = (data.texts && data.texts["1"]) || "";
    $("previewModalBody").textContent = `[${firstTitle}]\n\n${firstBody.slice(0, 2500)}`;
  } catch (err) {
    $("previewModalBody").textContent = err instanceof Error ? err.message : String(err);
  }
}
