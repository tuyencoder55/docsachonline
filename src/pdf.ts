// Mục đích: Trích xuất chữ PDF chuẩn tọa độ 2D, ghép chữ cái lớn Drop-Cap và khôi phục âm tiết tiếng Việt bị rời.
import type { BookContentData } from "./types";

const VN_VOWEL_CHARS =
  "aăâeêioôơuưyáàảãạắằẳẵặấầẩẫậéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ";
const SINGLE_VOWEL_RX = new RegExp(`^[${VN_VOWEL_CHARS}]$`, "iu");
const HAS_VOWEL_RX = new RegExp(`[${VN_VOWEL_CHARS}]`, "iu");
const STARTS_WITH_VOWEL_RX = new RegExp(`^[${VN_VOWEL_CHARS}]`, "iu");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfjsLibPromise: Promise<any> | null = null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function loadPdfJs(): Promise<any> {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (pdfjsLibPromise) return pdfjsLibPromise;
  pdfjsLibPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js";
    s.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
      resolve(window.pdfjsLib);
    };
    s.onerror = () => reject(new Error("Không tải được thư viện đọc PDF (pdfjs-dist)."));
    document.head.append(s);
  });
  return pdfjsLibPromise;
}

function numericMedian(nums: number[]): number {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Ghép chữ cái lớn đầu chương (Drop-Cap, ví dụ "D" + "ạo trước" -> "Dạo trước", "Ở" + "đó" -> "Ở đó")
export function attachDropCap(dropRaw: string, targetLine: string): string {
  const dc = dropRaw.trim();
  const rest = targetLine.trimStart();
  if (!dc) return rest;
  if (!rest) return dc;

  if (/^[A-ZÀ-ỸĐ]/u.test(rest)) {
    return `${dc} ${rest}`;
  }

  const letter = dc.replace(/^[“"‘'([{]+/, "");
  if (!SINGLE_VOWEL_RX.test(letter)) {
    return `${dc}${rest}`;
  }

  const firstWord = (rest.split(/\s+/)[0] || "").replace(/[.,?!:;”"’)\]…]+$/g, "");
  if (!HAS_VOWEL_RX.test(firstWord) || STARTS_WITH_VOWEL_RX.test(firstWord)) {
    return `${dc}${rest}`;
  }
  return `${dc} ${rest}`;
}

export function isAllCapsEssayHeading(line: string): boolean {
  const s = line.trim();
  const len = Array.from(s).length;
  if (len < 6 || len > 96) return false;
  if (/\p{Ll}/u.test(s)) return false;
  const upperMatches = s.match(/\p{Lu}/gu);
  if (!upperMatches || upperMatches.length < 5) return false;
  if (s.split(/\s+/).length < 2) return false;
  if (/[,;]$/.test(s)) return false;
  if (
    /^(MỤC LỤC|NHÀ XUẤT BẢN|CHỊU TRÁCH NHIỆM|BIÊN TẬP|TRÌNH BÀY|VẼ BÌA|THIẾT KẾ BÌA|SỬA BẢN IN|IN TẠI|GIẤY PHÉP|ISBN|COPYRIGHT)\b/iu.test(
      s
    )
  ) {
    return false;
  }
  return true;
}

// Khôi phục các âm tiết tiếng Việt bị tách rời do font phụ trong PDF (ví dụ "Ti ể u R đang là m ộ t ng ườ i" -> "Tiểu R đang là một người")
export function repairBrokenVietnamesePdfSpacing(text: string): string {
  const probe = text.match(
    /(?<![\p{L}\p{N}])(?:ngh|ng|nh|tr|ch|gh|kh|ph|th|qu|gi|[bcdđghklmnpqrstvx])[ \t]+(?=[ăơưĂƠƯ\u1ea0-\u1ef9])/giu
  );
  if (!probe || probe.length < 3) {
    return text;
  }

  let s = text.normalize("NFC");

  // 0. Gộp cặp nguyên âm đôi ư + ơ bị tách rời
  s = s.replace(/([ưƯ])[ \t\n]+([ờớởỡợỜỚỞỠỢ])/gu, "$1$2");

  // 1. Phụ âm đầu không thể đứng độc lập + khoảng trắng/xuống dòng đơn + nguyên âm mở rộng
  s = s.replace(
    /(?<![\p{L}\p{N}])(ngh|ng|nh|tr|ch|gh|kh|ph|th|qu|gi|[bcdđghklmnpqrstvx]|Ngh|Ng|Nh|Tr|Ch|Gh|Kh|Ph|Th|Qu|Gi)[ \t]*(?:\n[ \t]*)?(?=[ăơư\u1ea0-\u1ef9])/gu,
    "$1"
  );
  s = s.replace(
    /(^|[\n.!?…:—"“‘(\[])(\s*)([BCDĐGHKLMNPQRSTVX])[ \t]*(?:\n[ \t]*)?(?=[ăơư\u1ea0-\u1ef9])/gu,
    "$1$2$3"
  );

  // 2. Âm đệm tiếng Việt theo luật ngữ âm (không gộp nhầm từ riêng như "Khi ấy", "cho ở")
  s = s.replace(
    /(?<![\p{L}\p{N}])((?:ngh|ng|nh|tr|ch|gh|kh|ph|th|[bcdđghklmnpqrstvx])i)[ \t]*(?:\n[ \t]*)?(?=[ếềểễệẾỀỂỄỆ])/giu,
    "$1"
  );
  s = s.replace(
    /(?<![\p{L}\p{N}])((?:ch|kh|ng|nh|th|tr|[dhlqst])uy)[ \t]*(?:\n[ \t]*)?(?=[ếềểễệấầẩẫậẾỀỂỄỆẤẦẨẪẬ])/giu,
    "$1"
  );
  s = s.replace(
    /(?<![\p{L}\p{N}])((?:ch|kh|ng|nh|th|tr|[bcdđghklmnprstvx])u)[ \t]*(?:\n[ \t]*)?(?=[ốồổỗộệỐỒỔỖỘỆ])/giu,
    "$1"
  );
  s = s.replace(
    /(?<![\p{L}\p{N}])((?:ch|kh|ng|nh|th|tr|[bcdđghklmnprstvx])u)[ \t]*(?:\n[ \t]*)?([ấầẩẫậẤẦẨẪẬ])(?=[ \t]*(?:\n[ \t]*)?(?:ch|ng|nh|[cmnpt])(?![\p{L}\p{N}]))/giu,
    "$1$2"
  );
  s = s.replace(
    /(?<![\p{L}\p{N}])((?:ch|kh|ng|nh|th|tr|[cdđghklmnprstvx])o)[ \t]*(?:\n[ \t]*)?(?=[ảạắằẳẵặẻẹẢẠẮẰẲẴẶẺẸ])/giu,
    "$1"
  );

  // 3. Nguyên âm mở rộng + phụ âm cuối (ch, ng, nh, c, m, n, p, t)
  s = s.replace(
    /([ăơưĂƠƯ\u1ea0-\u1ef9])[ \t]*(?:\n[ \t]*)?(ch|ng|nh|[cmnpt])(?![\p{L}\p{N}])/giu,
    "$1$2"
  );

  // 4. Nguyên âm mở rộng + bán nguyên âm cuối (i, y, u, a, o)
  s = s.replace(
    /([ảạỏọẻẹăắằẳẵặâấầẩẫậơớờởỡợôốồổỗộưứừửữự])[ \t]*(?:\n[ \t]*)?(i)(?![\p{L}\p{N}])/giu,
    "$1$2"
  );
  s = s.replace(
    /([ăắằẳẵặâấầẩẫậảạ])[ \t]*(?:\n[ \t]*)?(y)(?![\p{L}\p{N}])/giu,
    "$1$2"
  );
  s = s.replace(
    /([ểễệếềẩẫậấầỉĩịửữựứừưảạ])[ \t]*(?:\n[ \t]*)?(u)(?![\p{L}\p{N}])/giu,
    "$1$2"
  );
  s = s.replace(
    /([ủũụửữựứừưỉĩị])[ \t]*(?:\n[ \t]*)?(a)(?![\p{L}\p{N}])/giu,
    "$1$2"
  );
  s = s.replace(
    /([ảạẻẽẹ])[ \t]*(?:\n[ \t]*)?(o)(?![\p{L}\p{N}])/giu,
    "$1$2"
  );

  // 5. Dọn khoảng trắng thừa quanh dấu câu
  s = s.replace(/[ \t]+([.,?!:;])/g, "$1");
  s = s.replace(/([“‘(\[])[ \t]+/g, "$1");
  s = s.replace(/[ \t]+([”’)\]])/g, "$1");
  s = s.replace(/(^|[\s(\[])"[ \t]+/gm, '$1"');
  s = s.replace(/[ \t]+"(?=$|[\s.,?!:;)\]])/gm, '"');

  return s;
}

// Khôi phục chữ cái lớn Drop-Cap bị nhảy lên trước tiêu đề hoặc tách thành dòng riêng ("D\n\nĐỪNG GỬI GẮM...\n\nạo trước")
export function repairDetachedDropCaps(text: string): string {
  const paras = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paras.length < 2) return text;

  const singleDropRx = /^[“"‘']?[A-ZÀ-ỸĐ]$/u;
  const startsLowerRx = /^\p{Ll}/u;
  const out: string[] = [];
  let i = 0;

  while (i < paras.length) {
    const cur = paras[i];
    const next1 = paras[i + 1] || "";
    const next2 = paras[i + 2] || "";

    // Mẫu A: "D" -> "TIÊU ĐỀ IN HOA" -> "ạo trước..."
    if (singleDropRx.test(cur) && isAllCapsEssayHeading(next1) && startsLowerRx.test(next2)) {
      out.push(next1);
      out.push(attachDropCap(cur, next2));
      i += 3;
      continue;
    }

    // Mẫu B: "D" -> "ạo trước..."
    if (singleDropRx.test(cur) && startsLowerRx.test(next1)) {
      out.push(attachDropCap(cur, next1));
      i += 2;
      continue;
    }

    // Mẫu C: "D TIÊU ĐỀ IN HOA" -> "ạo trước..."
    const mLeadDrop = cur.match(/^([“"‘']?[A-ZÀ-ỸĐ])\s+(.+)$/u);
    if (mLeadDrop && isAllCapsEssayHeading(mLeadDrop[2]) && startsLowerRx.test(next1)) {
      out.push(mLeadDrop[2].trim());
      out.push(attachDropCap(mLeadDrop[1], next1));
      i += 2;
      continue;
    }

    // Mẫu D: Đầu đoạn có phụ âm đơn viết hoa bị cách khỏi phần vần viết thường ("D ạo trước...")
    const fixedInlineDrop = cur.replace(
      /^([“"‘']?[BCDĐGHKLMNPQRSTVX])\s+(?=\p{Ll})/u,
      "$1"
    );
    out.push(fixedInlineDrop);
    i += 1;
  }

  return out.join("\n\n");
}

// Tự động làm sạch dữ liệu sách người dùng đã tải lên trước đó ngay khi mở đọc
export function healUserBookContent(data: BookContentData): BookContentData {
  if (!data || !data.texts) return data;

  // Tuyệt đối giữ nguyên cấu trúc & bảng ánh xạ ảnh (images, coverUrl, kind) của Truyện tranh / Sách minh họa
  if (
    data.kind === "comic" ||
    data.kind === "illustrated" ||
    (data.images && Object.keys(data.images).length > 0)
  ) {
    return data;
  }
  const sampleText = Object.values(data.texts).slice(0, 2).join("\n");
  if (sampleText.includes("[[IMG:")) {
    return data;
  }

  const keys = Object.keys(data.texts).sort((a, b) => Number(a) - Number(b));
  if (!keys.length) return data;

  const healedTexts: Record<string, string> = {};
  const healedTitles: Record<string, string> = {};

  for (const k of keys) {
    const rawBody = data.texts[k] || "";
    const rawTitle = (data.titles && data.titles[k]) || `Chương ${k}`;
    healedTexts[k] = repairDetachedDropCaps(repairBrokenVietnamesePdfSpacing(rawBody));
    healedTitles[k] = repairBrokenVietnamesePdfSpacing(rawTitle);
  }

  // Nếu sách tản văn cũ bị gộp thành ít phần ("Mở đầu" / "Phần 1..N") nhưng bên trong có nhiều tiêu đề bài viết IN HOA rõ ràng -> tách mục lục tự động
  const genericOrFewChapters =
    keys.length <= 5 ||
    keys.every((k) => /^(Phần\s+\d+|Mở đầu)$/i.test((healedTitles[k] || "").trim()));

  if (genericOrFewChapters) {
    const combinedParas: string[] = [];
    for (const k of keys) {
      const t = (healedTitles[k] || "").trim();
      if (t && !/^(Phần\s+\d+|Mở đầu)$/i.test(t)) {
        combinedParas.push(t);
      }
      const bodyParas = healedTexts[k]
        .split(/\n\s*\n/)
        .map((p) => p.trim())
        .filter(Boolean);
      combinedParas.push(...bodyParas);
    }

    const essays: Array<{ title: string; paras: string[] }> = [];
    let curTitle = (healedTitles[keys[0]] || "Mở đầu").trim();
    let curParas: string[] = [];

    for (const p of combinedParas) {
      if (isAllCapsEssayHeading(p)) {
        if (curParas.join("\n\n").trim().length >= 400) {
          essays.push({ title: curTitle, paras: curParas });
          curTitle = p;
          curParas = [];
        } else {
          curTitle = p;
        }
      } else {
        curParas.push(p);
      }
    }
    if (curParas.join("\n\n").trim().length >= 300) {
      essays.push({ title: curTitle, paras: curParas });
    }

    if (essays.length >= 4 && essays.length <= 180) {
      const newTexts: Record<string, string> = {};
      const newTitles: Record<string, string> = {};
      essays.forEach((es, idx) => {
        const key = String(idx + 1);
        newTitles[key] = es.title;
        newTexts[key] = es.paras.join("\n\n");
      });
      return { ...data, texts: newTexts, titles: newTitles };
    }
  }

  return { ...data, texts: healedTexts, titles: healedTitles };
}

interface PositionedGlyph {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

interface VisualLine {
  items: PositionedGlyph[];
  avgY: number;
  maxFont: number;
  avgFont: number;
  x: number;
  text: string;
  besideDropCap: boolean;
  hasDropCap: boolean;
  isHeading: boolean;
}

function joinGlyphsOnLine(items: PositionedGlyph[]): string {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let out = "";
  let prev: PositionedGlyph | null = null;
  let pendingSpace = false;

  for (const item of sorted) {
    if (/^\s+$/.test(item.str)) {
      pendingSpace = true;
      continue;
    }

    if (!prev) {
      out += item.str.trimStart();
      prev = item;
      pendingSpace = false;
      continue;
    }

    const refFont = Math.min(prev.fontSize, item.fontSize);
    const gap = item.x - (prev.x + prev.width);
    const startsWithCombining = /^\p{M}/u.test(item.str);
    const alreadySpaced = /\s$/.test(out) || /^\s/.test(item.str);

    if (!startsWithCombining && !alreadySpaced && (pendingSpace || gap > refFont * 0.16)) {
      out += " ";
    }
    out += item.str;
    prev = item;
    pendingSpace = false;
  }

  return out.normalize("NFC").replace(/[ \t]+/g, " ").trim();
}

// Đọc chữ từng trang PDF chuẩn tọa độ 2D (xử lý Drop-Cap, không chèn khoảng trắng giả giữa âm tiết, giữ ngắt đoạn)
export async function extractTextFromPdfFile(
  file: File,
  onProgress?: (page: number, total: number) => void
): Promise<string> {
  if (file.size > 30 * 1024 * 1024) {
    throw new Error("File PDF vượt quá giới hạn 30 MB. Hãy chọn file nhỏ hơn.");
  }
  const pdfjs = await loadPdfJs();
  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: buf }).promise;
  const numPages: number = pdf.numPages;
  const rawPagesLines: VisualLine[][] = [];
  let totalChars = 0;

  for (let p = 1; p <= numPages; p++) {
    if (onProgress) onProgress(p, numPages);
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();

    const glyphs: PositionedGlyph[] = [];
    const fontSamples: number[] = [];

    for (const raw of content.items as Array<{
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
    }>) {
      if (typeof raw.str !== "string") continue;
      const cleanStr = raw.str
        .replace(/[\u00ad\u200b\ufeff]/g, "")
        .replace(/\u00a0/g, " ")
        .normalize("NFC");
      if (!cleanStr) continue;

      const tr = raw.transform || [12, 0, 0, 12, 0, 0];
      const x = Number(tr[4]) || 0;
      const y = Number(tr[5]) || 0;
      const fontSize = Math.max(
        4,
        Math.hypot(Number(tr[0]) || 0, Number(tr[1]) || 0) ||
          Math.abs(Number(tr[3]) || 0) ||
          Number(raw.height) ||
          12
      );
      const charCount = Math.max(1, Array.from(cleanStr).length);
      const rawWidth = typeof raw.width === "number" && raw.width > 0 ? raw.width : 0;
      // Phòng ngừa font phụ thiếu bảng Widths khiến PDF.js trả về width = 0 hoặc quá nhỏ
      const minExpectedW = /^\s+$/.test(cleanStr) ? fontSize * 0.2 : fontSize * 0.26 * charCount;
      const width = rawWidth >= minExpectedW ? rawWidth : fontSize * 0.48 * charCount;

      glyphs.push({ str: cleanStr, x, y, width, fontSize });

      const nonSpaceLen = cleanStr.trim().length;
      if (nonSpaceLen > 0) {
        for (let k = 0; k < Math.min(8, nonSpaceLen); k++) fontSamples.push(fontSize);
      }
    }

    if (!glyphs.length) {
      rawPagesLines.push([]);
      continue;
    }

    const bodyFontSize = numericMedian(fontSamples) || 12;
    const dropCaps: PositionedGlyph[] = [];
    const normalGlyphs: PositionedGlyph[] = [];

    for (const g of glyphs) {
      const trimmed = g.str.trim();
      if (trimmed && /^[“"‘']?[A-ZÀ-ỸĐ]$/u.test(trimmed) && g.fontSize >= bodyFontSize * 1.72) {
        dropCaps.push(g);
      } else {
        normalGlyphs.push(g);
      }
    }

    // Sắp xếp từ trên xuống dưới (Y giảm dần), cùng dòng thì trái sang phải (X tăng dần)
    normalGlyphs.sort((a, b) => {
      const tol = Math.min(a.fontSize, b.fontSize) * 0.45;
      if (Math.abs(b.y - a.y) <= tol) return a.x - b.x;
      return b.y - a.y;
    });

    const lineGroups: VisualLine[] = [];
    for (const g of normalGlyphs) {
      const last = lineGroups[lineGroups.length - 1];
      if (
        last &&
        Math.abs(g.y - last.avgY) <= Math.max(last.maxFont, g.fontSize) * 0.48
      ) {
        const n = last.items.length;
        last.avgY = (last.avgY * n + g.y) / (n + 1);
        last.avgFont = (last.avgFont * n + g.fontSize) / (n + 1);
        last.maxFont = Math.max(last.maxFont, g.fontSize);
        last.items.push(g);
      } else {
        lineGroups.push({
          items: [g],
          avgY: g.y,
          maxFont: g.fontSize,
          avgFont: g.fontSize,
          x: g.x,
          text: "",
          besideDropCap: false,
          hasDropCap: false,
          isHeading: false
        });
      }
    }

    const validLines: VisualLine[] = [];
    for (const lg of lineGroups) {
      lg.items.sort((a, b) => a.x - b.x);
      const firstNonSpace = lg.items.find((it) => it.str.trim().length > 0);
      lg.x = firstNonSpace ? firstNonSpace.x : lg.items[0].x;
      lg.text = joinGlyphsOnLine(lg.items);
      if (lg.text) {
        lg.isHeading = lg.avgFont >= bodyFontSize * 1.16 && Array.from(lg.text).length <= 100;
        validLines.push(lg);
      }
    }

    // Ghép từng chữ cái lớn Drop-Cap vào đúng dòng đầu tiên nằm bên phải nó
    for (const dc of dropCaps) {
      const dcTop = dc.y + dc.fontSize * 0.92;
      const overlapping = validLines.filter(
        (ln) =>
          !ln.isHeading &&
          ln.x >= dc.x + dc.width * 0.3 &&
          ln.avgY >= dc.y - bodyFontSize * 0.65 &&
          ln.avgY <= dcTop + bodyFontSize * 0.65
      );
      overlapping.forEach((ln) => {
        ln.besideDropCap = true;
      });

      let target = overlapping[0] || null;
      if (!target && validLines.length) {
        let bestDist = Infinity;
        for (const ln of validLines) {
          if (ln.isHeading) continue;
          const dist = Math.abs(ln.avgY + ln.avgFont - dcTop);
          if (dist < bestDist && dist <= dc.fontSize * 1.2) {
            bestDist = dist;
            target = ln;
          }
        }
      }

      if (target) {
        target.text = attachDropCap(dc.str, target.text);
        target.x = Math.min(target.x, dc.x);
        target.hasDropCap = true;
        target.besideDropCap = true;
      }
    }

    for (const ln of validLines) {
      totalChars += ln.text.length;
    }
    rawPagesLines.push(validLines);
  }

  if (totalChars < 200) {
    throw new Error("PDF này là ảnh scan, chưa đọc được (cần PDF có lớp chữ).");
  }

  // Phát hiện tiêu đề chạy (running header / footer) lặp lại ở mép trên / dưới nhiều trang
  const headerCounts = new Map<string, number>();
  const footerCounts = new Map<string, number>();
  const normHeaderKey = (s: string): string => s.replace(/\d+/g, "#").trim().toLowerCase();

  if (numPages >= 5) {
    for (const lines of rawPagesLines) {
      if (!lines.length) continue;
      const first = lines[0].text;
      if (first.length <= 75) {
        const k = normHeaderKey(first);
        headerCounts.set(k, (headerCounts.get(k) || 0) + 1);
      }
      if (lines.length >= 2) {
        const last = lines[lines.length - 1].text;
        if (last.length <= 75) {
          const k = normHeaderKey(last);
          footerCounts.set(k, (footerCounts.get(k) || 0) + 1);
        }
      }
    }
  }

  const repeatThreshold = Math.max(3, Math.floor(numPages * 0.15));
  const barePageNumRx = /^(?:trang\s*)?\d{1,4}(?:\s*\/\s*\d{1,4})?$/i;

  const pageBlocks: string[] = [];
  for (const rawLines of rawPagesLines) {
    const lines = rawLines.slice();
    if (lines.length > 1) {
      const fk = normHeaderKey(lines[0].text);
      if (
        barePageNumRx.test(lines[0].text) ||
        (numPages >= 5 && (headerCounts.get(fk) || 0) >= repeatThreshold)
      ) {
        lines.shift();
      }
    }
    if (lines.length > 1) {
      const lk = normHeaderKey(lines[lines.length - 1].text);
      if (
        barePageNumRx.test(lines[lines.length - 1].text) ||
        (numPages >= 5 && (footerCounts.get(lk) || 0) >= repeatThreshold)
      ) {
        lines.pop();
      }
    }
    if (!lines.length) continue;

    const bodyFonts = lines.filter((l) => !l.isHeading).map((l) => l.avgFont);
    const pageBodyFont = numericMedian(bodyFonts) || lines[0].avgFont || 12;

    const dySamples: number[] = [];
    for (let i = 1; i < lines.length; i++) {
      const dy = lines[i - 1].avgY - lines[i].avgY;
      if (dy > pageBodyFont * 0.8 && dy < pageBodyFont * 2.6) {
        dySamples.push(dy);
      }
    }
    const lineStep = numericMedian(dySamples) || pageBodyFont * 1.45;

    const leftCandidates = lines
      .filter((l) => !l.isHeading && !l.besideDropCap)
      .map((l) => l.x)
      .sort((a, b) => a - b);
    const bodyLeftX = leftCandidates.length
      ? leftCandidates[Math.floor(leftCandidates.length * 0.15)]
      : lines[0].x;

    let pageStr = lines[0].text;
    for (let i = 1; i < lines.length; i++) {
      const prev = lines[i - 1];
      const curr = lines[i];
      const dy = prev.avgY - curr.avgY;

      // Gộp tiêu đề dài bị ngắt làm 2–3 dòng có cùng cỡ chữ lớn trên đầu trang
      if (
        prev.isHeading &&
        curr.isHeading &&
        Math.abs(prev.avgFont - curr.avgFont) <= 1.6 &&
        dy < curr.avgFont * 2.0
      ) {
        pageStr += " " + curr.text;
        continue;
      }

      const isIndentedNewPara =
        !curr.besideDropCap &&
        !curr.isHeading &&
        curr.x - bodyLeftX >= pageBodyFont * 0.95 &&
        curr.x - bodyLeftX <= pageBodyFont * 4.5;

      if (
        prev.isHeading ||
        curr.isHeading ||
        curr.hasDropCap ||
        dy > lineStep * 1.36 ||
        isIndentedNewPara
      ) {
        pageStr += "\n\n" + curr.text;
      } else {
        pageStr += "\n" + curr.text;
      }
    }
    pageBlocks.push(pageStr);
  }

  // Nối các trang: nếu trang trước chưa kết thúc câu và trang sau bắt đầu bằng chữ thường -> nối liền đoạn
  let fullText = "";
  for (let i = 0; i < pageBlocks.length; i++) {
    const blk = pageBlocks[i].trim();
    if (!blk) continue;
    if (!fullText) {
      fullText = blk;
      continue;
    }
    const prevEndsSentence = /[.!?…:"”’)\]»]$/.test(fullText);
    const nextStartsLower = /^\p{Ll}/u.test(blk);
    fullText += !prevEndsSentence && nextStartsLower ? "\n" + blk : "\n\n" + blk;
  }

  return repairDetachedDropCaps(repairBrokenVietnamesePdfSpacing(fullText));
}
