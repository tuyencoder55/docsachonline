// Mục đích: Xác thực tài khoản bằng Tên đăng nhập, phân quyền phiên làm việc, đổi mật khẩu và gắn sự kiện hệ thống.
import {
  closeCreateUserModal,
  openCreateUserModal,
  renderAdminDashboard,
  submitAdminCreateUser,
  switchAdminSection
} from "./admin";
import {
  loadGithubDataRepoConfig,
  saveGithubDataRepoConfig
} from "./comic";
import {
  DEFAULT_RESET_PASSWORD,
  INTERNAL_AUTH_DOMAIN,
  LEGACY_AUTH_DOMAIN,
  WEB_CONFIG
} from "./config";
import {
  handleClearGithubDataConfig,
  handleExportPendingComicZip,
  handleSaveGithubDataConfig,
  handleScanGithubComic,
  handleSelectedBookFiles,
  loadMyFeedbacks,
  loadSupabaseBooksAndProgress,
  markFeedbackRepliesSeen,
  renderMyBooksList,
  renderMyFeedbacks,
  submitPendingUserBook,
  submitUserFeedback,
  switchUploadSourceTab,
  syncGithubDataStorageBarUI,
  toggleGithubDataConfigDrawer,
  updateAdminBadgeCount,
  updateUserFeedbackBadge
} from "./feedback";
import { renderBookshelf } from "./shelf";
import {
  $,
  $input,
  $opt,
  $select,
  appState,
  formatFriendlyAuthError,
  getProfileFullName,
  getProfileUsername,
  isAdminUser,
  isApprovedUser,
  isSupabaseConfigured,
  normalizeInternalPassword,
  showSpineToast,
  usernameToInternalEmail
} from "./state";
import type { MainTabKey, UserProfile } from "./types";

export function initSupabaseClient(): void {
  if (!isSupabaseConfigured() || !window.supabase) return;
  appState.sb = window.supabase.createClient(
    WEB_CONFIG.SUPABASE_URL,
    WEB_CONFIG.SUPABASE_ANON_KEY
  );

  window.addEventListener("storage", async (ev) => {
    if (ev.key && ev.key.includes("-auth-token")) {
      await refreshAuthSession();
      if (isApprovedUser() && appState.currentTab === "shelf") renderBookshelf();
    }
  });
}

export async function refreshAuthSession(): Promise<void> {
  const btnAuth = $("btnAuthAction");
  const btnAdmin = $("navBtnAdmin");
  const navTabs = $opt("mainNavTabs");

  if (!appState.sb) {
    btnAuth.textContent = "Tài khoản (Local)";
    btnAdmin.style.display = "inline-flex";
    $("navBtnFeedback").style.display = "none";
    if (navTabs) navTabs.style.display = "inline-flex";
    updateAdminBadgeCount();
    return;
  }

  const { data } = await appState.sb.auth.getSession();
  appState.currentUser = data && data.session ? data.session.user : null;

  if (!appState.currentUser) {
    appState.currentProfile = null;
    appState.currentTab = "shelf";
    appState.myUserBooks = [];
    appState.sharedUserBooks = [];
    appState.myFeedbacks = [];
    updateUserFeedbackBadge();
    $("adminView").classList.remove("open");
    $("btnOpenChangePass").style.display = "none";
    $("navBtnFeedback").style.display = "inline-flex";
    btnAuth.textContent = "Đăng nhập / Đăng ký";
    btnAdmin.style.display = "none";
    if (WEB_CONFIG.REQUIRE_AUTH) {
      if (navTabs) navTabs.style.display = "none";
      $("shelfSearchWrap").style.display = "none";
      showAuthLoginForm("login");
    }
    return;
  }

  const { data: prof, error: profErr } = await appState.sb
    .from("profiles")
    .select("*")
    .eq("id", appState.currentUser.id)
    .maybeSingle();

  if (!prof) {
    appState.currentProfile = {
      id: appState.currentUser.id,
      username:
        (appState.currentUser.user_metadata && appState.currentUser.user_metadata.username) || "",
      email: appState.currentUser.email,
      role: "reader",
      status: "pending"
    };
    if (navTabs) navTabs.style.display = "none";
    $("shelfSearchWrap").style.display = "none";
    btnAuth.textContent = `${getProfileUsername(appState.currentProfile)} · Đăng xuất`;
    showAuthStatusGate(
      "pending",
      "Chưa tìm thấy hồ sơ tài khoản",
      "Đăng nhập đúng nhưng cơ sở dữ liệu chưa có hồ sơ cho tài khoản này" +
        (profErr ? ` (${profErr.message})` : "") +
        ". Admin cần chạy file supabase/schema.sql trong Supabase SQL Editor."
    );
    return;
  }

  appState.currentProfile = prof as UserProfile;
  const uName = getProfileFullName(appState.currentProfile);
  const adminRole = isAdminUser();
  btnAuth.textContent = `${uName} · Đăng xuất`;
  btnAdmin.style.display = adminRole ? "inline-flex" : "none";
  $("navBtnFeedback").style.display = adminRole ? "none" : "inline-flex";
  $("btnOpenChangePass").style.display = "inline-flex";

  if (appState.currentProfile.status === "pending") {
    if (navTabs) navTabs.style.display = "none";
    $("shelfSearchWrap").style.display = "none";
    showAuthStatusGate(
      "pending",
      "Tài khoản đang chờ Admin phê duyệt",
      `Xin chào ${uName}! Tài khoản "${getProfileUsername(appState.currentProfile)}" đã đăng ký thành công và đang ở trạng thái Chờ duyệt.`
    );
    return;
  }
  if (appState.currentProfile.status === "blocked") {
    if (navTabs) navTabs.style.display = "none";
    $("shelfSearchWrap").style.display = "none";
    showAuthStatusGate(
      "blocked",
      "Tài khoản đã bị khóa",
      `Tài khoản "${getProfileUsername(appState.currentProfile)}" hiện đang bị khóa bởi Quản trị viên. Vui lòng liên hệ chủ dự án để mở khóa.`
    );
    return;
  }

  if (!adminRole && appState.currentTab === "admin") {
    appState.currentTab = "shelf";
  }
  if (adminRole && appState.currentTab === "feedback") {
    appState.currentTab = "admin";
    switchAdminSection("feedbacks");
  }
  if (navTabs) navTabs.style.display = "inline-flex";
  $("navBtnShelf").classList.toggle("active", appState.currentTab === "shelf");
  $("navBtnMyBooks").classList.toggle("active", appState.currentTab === "mybooks");
  $("navBtnFeedback").classList.toggle("active", appState.currentTab === "feedback");
  $("navBtnAdmin").classList.toggle("active", appState.currentTab === "admin");

  $("authGateView").classList.remove("open");
  $("shelfView").style.display = appState.currentTab === "shelf" ? "block" : "none";
  $("shelfSearchWrap").style.display = appState.currentTab === "shelf" ? "block" : "none";
  $("myBooksView").classList.toggle("open", appState.currentTab === "mybooks");
  $("feedbackView").classList.toggle("open", appState.currentTab === "feedback");
  $("adminView").classList.toggle("open", adminRole && appState.currentTab === "admin");

  await loadSupabaseBooksAndProgress();
  syncGithubDataStorageBarUI();
  if (!adminRole) {
    await loadMyFeedbacks();
  }
}

export function showAuthLoginForm(mode: "login" | "signup" = "login"): void {
  switchAuthPortalMode(mode);
  $("shelfView").style.display = "none";
  $("myBooksView").classList.remove("open");
  $("feedbackView").classList.remove("open");
  $("adminView").classList.remove("open");
  $("btnOpenChangePass").style.display = "none";
  $("authFormPortal").style.display = "grid";
  $("authStatusCard").style.display = "none";
  $("authGateView").classList.add("open");
}

export function showAuthStatusGate(
  kind: "pending" | "blocked",
  title: string,
  msg: string
): void {
  $("shelfView").style.display = "none";
  $("myBooksView").classList.remove("open");
  $("feedbackView").classList.remove("open");
  $("adminView").classList.remove("open");
  $("authFormPortal").style.display = "none";
  $("authStatusCard").style.display = "block";
  $("gateStatusIcon").textContent = kind === "blocked" ? "🔒" : "⏳";
  $("authGateTitle").textContent = title;
  $("authGateMsg").textContent = msg;
  $("gatePendingGuide").style.display = kind === "pending" ? "block" : "none";
  $("authGateView").classList.add("open");
}

export function switchAuthPortalMode(mode: string): void {
  appState.authMode = mode === "signup" ? "signup" : "login";
  $("tabSwitchLogin").classList.toggle("active", appState.authMode === "login");
  $("tabSwitchSignup").classList.toggle("active", appState.authMode === "signup");
  $("signupNameField").style.display = appState.authMode === "signup" ? "block" : "none";
  $("signupConfirmField").style.display = appState.authMode === "signup" ? "block" : "none";

  $("authPortalHeading").textContent =
    appState.authMode === "login" ? "Chào mừng bạn quay lại" : "Tạo tài khoản thành viên mới";
  $("authPortalSub").textContent =
    appState.authMode === "login"
      ? "Đăng nhập bằng Tên tài khoản đã được duyệt để mở kệ sách."
      : "Chỉ cần Tên tài khoản và Mật khẩu. Sau khi đăng ký, tài khoản sẽ chờ Admin duyệt.";
  $("btnSubmitAuth").textContent =
    appState.authMode === "login" ? "Đăng nhập vào thư viện →" : "Đăng ký tài khoản →";
  setAuthAlert("", "");
}

export function setAuthAlert(type: string, msg: string): void {
  const box = $opt("authAlertBox");
  if (!box) return;
  if (!msg) {
    box.className = "auth-alert-box";
    box.textContent = "";
    return;
  }
  box.className = "auth-alert-box " + (type === "success" ? "success" : "error");
  box.textContent = msg;
}

export function switchMainTab(rawTab: MainTabKey): void {
  let tab = rawTab;
  if (tab === "admin" && appState.sb && !isAdminUser()) {
    tab = "shelf";
  }
  if (tab === "feedback" && (!appState.sb || isAdminUser())) {
    tab = "admin";
    switchAdminSection("feedbacks");
  }
  appState.currentTab = tab;
  $("navBtnShelf").classList.toggle("active", tab === "shelf");
  $("navBtnMyBooks").classList.toggle("active", tab === "mybooks");
  $("navBtnFeedback").classList.toggle("active", tab === "feedback");
  $("navBtnAdmin").classList.toggle("active", tab === "admin");

  $("authGateView").classList.remove("open");
  $("shelfView").style.display = tab === "shelf" ? "block" : "none";
  $("shelfSearchWrap").style.display = tab === "shelf" ? "block" : "none";
  $("myBooksView").classList.toggle("open", tab === "mybooks");
  $("feedbackView").classList.toggle("open", tab === "feedback");
  $("adminView").classList.toggle("open", tab === "admin");

  if (tab === "shelf") renderBookshelf();
  if (tab === "mybooks") {
    syncGithubDataStorageBarUI();
    renderMyBooksList();
  }
  if (tab === "feedback") {
    markFeedbackRepliesSeen();
    renderMyFeedbacks();
  }
  if (tab === "admin") void renderAdminDashboard();
}

export function setChangePassAlert(type: string, msg: string): void {
  const box = $opt("changePassAlertBox");
  if (!box) return;
  if (!msg) {
    box.className = "auth-alert-box";
    box.textContent = "";
    return;
  }
  box.className = "auth-alert-box " + (type === "success" ? "success" : "error");
  box.textContent = msg;
}

export function openChangePassModal(): void {
  $input("newPassInput").value = "";
  $input("newPassConfirmInput").value = "";
  setChangePassAlert("", "");
  $("changePassUserSub").textContent =
    `Tài khoản: ${getProfileUsername(appState.currentProfile)}. Nhập mật khẩu mới (nên đổi ngay sau khi được Admin reset về mật khẩu mặc định).`;
  $("changePassModalBackdrop").classList.add("open");
}

export function closeChangePassModal(): void {
  $("changePassModalBackdrop").classList.remove("open");
}

export async function submitChangePassword(e: Event): Promise<void> {
  e.preventDefault();
  if (!appState.sb || !appState.currentUser) return;
  const p1 = $input("newPassInput").value || "";
  const p2 = $input("newPassConfirmInput").value || "";
  if (!p1) {
    setChangePassAlert("error", "Vui lòng nhập mật khẩu mới.");
    return;
  }
  if (p1 !== p2) {
    setChangePassAlert("error", "Mật khẩu nhập lại chưa khớp.");
    return;
  }
  if (p1 === DEFAULT_RESET_PASSWORD) {
    setChangePassAlert(
      "error",
      `Hãy chọn mật khẩu khác mật khẩu mặc định ${DEFAULT_RESET_PASSWORD}.`
    );
    return;
  }
  const btn = $("btnSubmitChangePass") as HTMLButtonElement;
  btn.disabled = true;
  btn.textContent = "Đang lưu…";
  try {
    const { error } = await appState.sb.auth.updateUser({
      password: normalizeInternalPassword(p1)
    });
    if (error) {
      setChangePassAlert("error", "Không đổi được mật khẩu: " + error.message);
      return;
    }
    setChangePassAlert(
      "success",
      "Đã đổi mật khẩu thành công! Lần sau hãy đăng nhập bằng mật khẩu mới."
    );
    setTimeout(closeChangePassModal, 1400);
  } finally {
    btn.disabled = false;
    btn.textContent = "Lưu mật khẩu mới →";
  }
}

export function bindStep4Events(): void {
  $("navBtnShelf").onclick = () => switchMainTab("shelf");
  $("navBtnMyBooks").onclick = () => switchMainTab("mybooks");
  $("navBtnFeedback").onclick = () => switchMainTab("feedback");
  $("navBtnAdmin").onclick = () => switchMainTab("admin");

  $("userFeedbackForm").onsubmit = (e) => {
    void submitUserFeedback(e);
  };
  $("btnRefreshUserFeedback").onclick = async () => {
    await loadMyFeedbacks();
    renderMyFeedbacks();
  };
  document.querySelectorAll("[data-fb-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.adminFeedbackFilter = btn.getAttribute("data-fb-filter") || "all";
      document
        .querySelectorAll("[data-fb-filter]")
        .forEach((b) => b.classList.toggle("active", b === btn));
      void renderAdminDashboard();
    });
  });
  $("adminFeedbackSearch").addEventListener("input", () => {
    void renderAdminDashboard();
  });

  $("btnOpenChangePass").onclick = openChangePassModal;
  $("btnCloseChangePassModal").onclick = closeChangePassModal;
  $("btnCancelChangePass").onclick = closeChangePassModal;
  $("changePassForm").onsubmit = (e) => {
    void submitChangePassword(e);
  };

  document.querySelectorAll("[data-admin-sec]").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchAdminSection(btn.getAttribute("data-admin-sec"));
    });
  });

  const btnQuickUpload = $opt("btnSideQuickUpload");
  if (btnQuickUpload) btnQuickUpload.onclick = () => switchMainTab("mybooks");
  const btnBackShelf = $opt("btnSideBackShelf");
  if (btnBackShelf) btnBackShelf.onclick = () => switchMainTab("shelf");
  const btnGoMod = $opt("btnGoToModeration");
  if (btnGoMod) btnGoMod.onclick = () => switchAdminSection("catalog");
  const btnAdmRefresh = $opt("btnAdminRefresh");
  if (btnAdmRefresh) {
    btnAdmRefresh.onclick = async () => {
      await refreshAuthSession();
      await renderAdminDashboard();
      showSpineToast("Đã làm mới dữ liệu thống kê Dashboard!");
    };
  }

  document.querySelectorAll("[data-catalog-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.adminCatalogFilter = btn.getAttribute("data-catalog-filter") || "all";
      appState.adminCatalogPage = 1;
      document.querySelectorAll("[data-catalog-filter]").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      void renderAdminDashboard();
    });
  });
  const catSearch = $opt("adminCatalogSearch");
  if (catSearch) {
    catSearch.addEventListener("input", () => {
      appState.adminCatalogPage = 1;
      void renderAdminDashboard();
    });
  }
  const catSort = $opt("adminCatalogSort");
  if (catSort) {
    catSort.addEventListener("change", () => {
      appState.adminCatalogPage = 1;
      void renderAdminDashboard();
    });
  }

  document.querySelectorAll("[data-book-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.adminBookFilter = btn.getAttribute("data-book-filter") || "all";
      document.querySelectorAll("[data-book-filter]").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      void renderAdminDashboard();
    });
  });
  const bookSearch = $opt("adminBookSearch");
  if (bookSearch) {
    bookSearch.addEventListener("input", () => {
      void renderAdminDashboard();
    });
  }

  document.querySelectorAll("[data-user-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.adminUserFilter = btn.getAttribute("data-user-filter") || "all";
      document.querySelectorAll("[data-user-filter]").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      void renderAdminDashboard();
    });
  });
  const roleSel = $opt("adminUserRoleFilter");
  if (roleSel) {
    roleSel.addEventListener("change", () => {
      appState.adminUserRoleFilter = $select("adminUserRoleFilter").value || "all";
      void renderAdminDashboard();
    });
  }
  const uSearch = $opt("adminUserSearch");
  if (uSearch) {
    uSearch.addEventListener("input", () => {
      void renderAdminDashboard();
    });
  }
  const btnOpenCreateUser = $opt("btnOpenCreateUserModal");
  if (btnOpenCreateUser) btnOpenCreateUser.onclick = openCreateUserModal;
  const btnCloseCreateUser = $opt("btnCloseCreateUserModal");
  if (btnCloseCreateUser) btnCloseCreateUser.onclick = closeCreateUserModal;
  const btnCancelCreateUser = $opt("btnCancelCreateUser");
  if (btnCancelCreateUser) btnCancelCreateUser.onclick = closeCreateUserModal;
  const createUserForm = $opt("createUserForm");
  if (createUserForm) {
    createUserForm.onsubmit = (e) => {
      void submitAdminCreateUser(e);
    };
  }

  const btnTabFile = $opt("btnUploadTabFile");
  if (btnTabFile) btnTabFile.onclick = () => switchUploadSourceTab("file");
  const btnTabGh = $opt("btnUploadTabGithub");
  if (btnTabGh) btnTabGh.onclick = () => switchUploadSourceTab("github");
  const btnScanGh = $opt("btnScanGithubComic");
  if (btnScanGh) {
    btnScanGh.onclick = () => {
      void handleScanGithubComic();
    };
  }

  const btnToggleGhCfg = $opt("btnToggleGhConfig");
  if (btnToggleGhCfg) btnToggleGhCfg.onclick = toggleGithubDataConfigDrawer;
  const btnSaveGhCfg = $opt("btnSaveGhConfig");
  if (btnSaveGhCfg) {
    btnSaveGhCfg.onclick = () => {
      void handleSaveGithubDataConfig();
    };
  }
  const btnClearGhCfg = $opt("btnClearGhConfig");
  if (btnClearGhCfg) btnClearGhCfg.onclick = handleClearGithubDataConfig;
  const chkAutoGh = $opt("chkAutoPushGithub") as HTMLInputElement | null;
  if (chkAutoGh) {
    chkAutoGh.onchange = () => {
      const cur = loadGithubDataRepoConfig();
      saveGithubDataRepoConfig({ ...cur, enabled: chkAutoGh.checked });
      syncGithubDataStorageBarUI();
    };
  }
  syncGithubDataStorageBarUI();

  const dropzone = $("pdfDropzone");
  const fileIn = $input("bookFileInput");
  dropzone.onclick = () => fileIn.click();
  fileIn.onchange = () => {
    if (fileIn.files && fileIn.files.length > 0) {
      void handleSelectedBookFiles(fileIn.files);
      fileIn.value = "";
    }
  };
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleSelectedBookFiles(e.dataTransfer.files);
    }
  });

  $("btnCancelUpload").onclick = () => {
    appState.pendingUploadData = null;
    $("uploadPreviewBox").style.display = "none";
  };
  const btnExportZip = $opt("btnExportWebpZip");
  if (btnExportZip) {
    btnExportZip.onclick = () => {
      void handleExportPendingComicZip();
    };
  }
  $("btnSubmitBook").onclick = () => {
    void submitPendingUserBook();
  };

  $("tabSwitchLogin").onclick = () => switchAuthPortalMode("login");
  $("tabSwitchSignup").onclick = () => switchAuthPortalMode("signup");

  $("btnTogglePassVis").onclick = () => {
    const inp = $input("authPassInput");
    const isPass = inp.type === "password";
    inp.type = isPass ? "text" : "password";
    $("btnTogglePassVis").textContent = isPass ? "Ẩn" : "Hiện";
  };

  $("btnAuthAction").onclick = async () => {
    if (appState.sb && appState.currentUser) {
      await appState.sb.auth.signOut();
      appState.currentUser = null;
      appState.currentProfile = null;
      appState.currentTab = "shelf";
      appState.activeAdminSection = "overview";
      if (window.location.hash === "#admin") {
        history.replaceState(null, "", window.location.pathname);
      }
      await refreshAuthSession();
      showSpineToast("Đã đăng xuất khỏi hệ thống.");
      return;
    }
    showAuthLoginForm("login");
  };

  $("btnRecheckStatus").onclick = async () => {
    $("btnRecheckStatus").textContent = "Đang kiểm tra…";
    await refreshAuthSession();
    $("btnRecheckStatus").textContent = "↻ Kiểm tra lại trạng thái";
    if (isApprovedUser()) {
      renderBookshelf();
      showSpineToast("Tài khoản đã được duyệt! Chào mừng bạn vào thư viện.");
    } else {
      showSpineToast(
        "Trạng thái hiện tại: " + (appState.currentProfile ? appState.currentProfile.status : "chưa duyệt")
      );
    }
  };

  $("btnGateSignOut").onclick = async () => {
    if (appState.sb) await appState.sb.auth.signOut();
    appState.currentUser = null;
    appState.currentProfile = null;
    await refreshAuthSession();
  };

  const btnClosePreview = $opt("btnClosePreviewModal");
  if (btnClosePreview) {
    btnClosePreview.onclick = () => $("previewModalBackdrop").classList.remove("open");
  }

  $("authPortalForm").onsubmit = async (e) => {
    e.preventDefault();
    if (!appState.sb) {
      showSpineToast("Chưa khởi tạo kết nối Supabase.");
      return;
    }

    const username = ($input("authUsernameInput").value || "").trim();
    const rawPassword = $input("authPassInput").value || "";
    const confirmPass = $input("authPassConfirmInput").value || "";
    const displayName = ($input("authNameInput").value || "").trim() || username;
    const btn = $("btnSubmitAuth") as HTMLButtonElement;

    setAuthAlert("", "");

    if (!username || !rawPassword) {
      setAuthAlert("error", "Vui lòng nhập Tên tài khoản và Mật khẩu.");
      return;
    }
    if (appState.authMode === "signup") {
      if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
        setAuthAlert(
          "error",
          "Tên tài khoản dài 3–32 ký tự, chỉ gồm chữ không dấu, số và dấu . _ -"
        );
        return;
      }
      if (rawPassword !== confirmPass) {
        setAuthAlert("error", "Mật khẩu nhập lại chưa khớp. Vui lòng kiểm tra lại.");
        return;
      }
    }

    const email = usernameToInternalEmail(username, INTERNAL_AUTH_DOMAIN);
    const legacyEmail = usernameToInternalEmail(username, LEGACY_AUTH_DOMAIN);
    const password = normalizeInternalPassword(rawPassword);

    btn.disabled = true;
    btn.textContent =
      appState.authMode === "login" ? "Đang đăng nhập…" : "Đang tạo tài khoản…";

    try {
      if (appState.authMode === "login") {
        let authRes = await appState.sb.auth.signInWithPassword({ email, password });
        if (authRes.error && !username.includes("@") && legacyEmail !== email) {
          const legacyRes = await appState.sb.auth.signInWithPassword({
            email: legacyEmail,
            password
          });
          if (!legacyRes.error) authRes = legacyRes;
        }
        if (authRes.error) {
          setAuthAlert("error", formatFriendlyAuthError(authRes.error.message));
          return;
        }
        appState.currentTab = "shelf";
        await refreshAuthSession();
        if (isApprovedUser()) {
          switchMainTab("shelf");
          showSpineToast(`Đăng nhập thành công! Chào ${getProfileFullName(appState.currentProfile)}.`);
        }
      } else {
        const rpcRes = await appState.sb.rpc("register_account", {
          p_username: username.toLowerCase(),
          p_password: password,
          p_display_name: displayName
        });

        if (!rpcRes.error) {
          const loginRes = await appState.sb.auth.signInWithPassword({ email, password });
          if (!loginRes.error) {
            await refreshAuthSession();
            return;
          }
          setAuthAlert(
            "success",
            `Đăng ký tài khoản "${username.toLowerCase()}" thành công! Chờ Admin duyệt tài khoản để vào kệ sách.`
          );
          return;
        }

        const rpcMissing = /register_account|could not find the function|schema cache/i.test(
          rpcRes.error.message || ""
        );
        if (!rpcMissing) {
          setAuthAlert("error", "Không thể đăng ký: " + formatFriendlyAuthError(rpcRes.error.message));
          return;
        }

        const { data, error } = await appState.sb.auth.signUp({
          email,
          password,
          options: { data: { username: username.toLowerCase(), display_name: displayName } }
        });
        if (error) {
          setAuthAlert("error", "Không thể đăng ký: " + formatFriendlyAuthError(error.message));
          return;
        }
        if (data && data.session) {
          await refreshAuthSession();
        } else {
          setAuthAlert(
            "success",
            `Đăng ký tài khoản "${username.toLowerCase()}" thành công! Hãy chờ Admin duyệt tài khoản rồi đăng nhập.`
          );
        }
      }
    } finally {
      btn.disabled = false;
      btn.textContent =
        appState.authMode === "login" ? "Đăng nhập vào thư viện →" : "Đăng ký tài khoản →";
    }
  };
}
