// Mục đích: Module tùy chỉnh chữ đọc sách (tăng/giảm cỡ chữ 14–30px, thanh trượt, giãn dòng, phông chữ) giữ nguyên vị trí đọc.
import {
  $opt,
  applyFontSize,
  applyLineHeight,
  applyReaderFont,
  appState,
  showSpineToast
} from "./state";

export function syncTypographyControlsUI(): void {
  const size = appState.prefs.fontSize || 18;
  const badge = $opt("fontSizeBadge");
  if (badge) badge.textContent = `${size}px`;
  const valText = $opt("typoSizeValue");
  if (valText) valText.textContent = `${size}px`;
  const slider = document.getElementById("fontSizeRange") as HTMLInputElement | null;
  if (slider) slider.value = String(size);

  const decBtn = document.getElementById("btnFontDec") as HTMLButtonElement | null;
  const incBtn = document.getElementById("btnFontInc") as HTMLButtonElement | null;
  if (decBtn) decBtn.disabled = size <= 14;
  if (incBtn) incBtn.disabled = size >= 30;

  document.querySelectorAll("[data-set-lh]").forEach((btn) => {
    const v = Number(btn.getAttribute("data-set-lh") || "1.78");
    btn.classList.toggle("active", Math.abs(v - (appState.prefs.lineHeight || 1.78)) < 0.05);
  });

  document.querySelectorAll("[data-set-font]").forEach((btn) => {
    btn.classList.toggle(
      "active",
      btn.getAttribute("data-set-font") === (appState.prefs.readerFont || "literata")
    );
  });
}

export function toggleTypographyPopover(forceOpen?: boolean): void {
  const pop = $opt("typoPopover");
  const trigger = $opt("btnToggleTypoPanel");
  if (!pop) return;
  const next = forceOpen !== undefined ? forceOpen : !pop.classList.contains("open");
  pop.classList.toggle("open", next);
  if (trigger) trigger.classList.toggle("active", next);
  if (next) syncTypographyControlsUI();
}

export function bindTypographyEvents(
  reopenKeepingOffset: (mutateFn: () => void) => void
): void {
  syncTypographyControlsUI();

  const btnDec = $opt("btnFontDec");
  if (btnDec) {
    btnDec.onclick = () => {
      reopenKeepingOffset(() => applyFontSize((appState.prefs.fontSize || 18) - 1));
      syncTypographyControlsUI();
    };
  }

  const btnInc = $opt("btnFontInc");
  if (btnInc) {
    btnInc.onclick = () => {
      reopenKeepingOffset(() => applyFontSize((appState.prefs.fontSize || 18) + 1));
      syncTypographyControlsUI();
    };
  }

  const btnPanel = $opt("btnToggleTypoPanel");
  if (btnPanel) {
    btnPanel.onclick = (e) => {
      e.stopPropagation();
      toggleTypographyPopover();
    };
  }

  const slider = document.getElementById("fontSizeRange") as HTMLInputElement | null;
  if (slider) {
    slider.addEventListener("input", () => {
      const nextSize = Number(slider.value) || 18;
      reopenKeepingOffset(() => applyFontSize(nextSize));
      syncTypographyControlsUI();
    });
  }

  document.querySelectorAll("[data-set-lh]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lh = Number(btn.getAttribute("data-set-lh") || "1.78");
      reopenKeepingOffset(() => applyLineHeight(lh));
      syncTypographyControlsUI();
    });
  });

  document.querySelectorAll("[data-set-font]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fk = btn.getAttribute("data-set-font") || "literata";
      reopenKeepingOffset(() => applyReaderFont(fk));
      syncTypographyControlsUI();
    });
  });

  const btnReset = $opt("btnResetTypo");
  if (btnReset) {
    btnReset.onclick = () => {
      reopenKeepingOffset(() => {
        applyFontSize(18);
        applyLineHeight(1.78);
        applyReaderFont("literata");
      });
      syncTypographyControlsUI();
      showSpineToast("Đã đặt lại cỡ chữ 18px và giãn dòng tiêu chuẩn.");
    };
  }

  document.addEventListener("pointerdown", (e) => {
    const wrap = $opt("typoControlWrap");
    const pop = $opt("typoPopover");
    if (!pop || !pop.classList.contains("open")) return;
    if (wrap && e.target instanceof Node && wrap.contains(e.target)) return;
    toggleTypographyPopover(false);
  });
}
