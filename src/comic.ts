// Mục đích: Xử lý Truyện tranh (Manga/Webtoon) & Truyện chữ có ảnh minh họa — giải nén ZIP/CBZ, nén WebP, trích ảnh PDF và quét kho ảnh GitHub.
import { convertText } from "./clean";
import { DEFAULT_GITHUB_DATA_REPO, GITHUB_DATA_CFG_KEY } from "./config";
import { extractTextFromPdfFile, loadPdfJs } from "./pdf";
import { $opt, appState } from "./state";
import type {
  BookContentData,
  BookItem,
  BookKind,
  ComicQualityPreset,
  PendingUploadBoneImage,
  PendingUploadPayload
} from "./types";

export const IMG_TOKEN_PREFIX = "[[IMG:";
export const IMG_TOKEN_SUFFIX = "]]";
const TRANSPARENT_PIXEL =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const IMAGE_EXT_RX = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const blobObjectUrlCache = new Map<string, string>();
const inflightStorageLoads = new Map<string, Promise<string>>();

export function makeImgToken(key: string): string {
  return `${IMG_TOKEN_PREFIX}${key}${IMG_TOKEN_SUFFIX}`;
}

export function parseImgToken(para: string): string | null {
  const s = para.trim();
  if (s.startsWith(IMG_TOKEN_PREFIX) && s.endsWith(IMG_TOKEN_SUFFIX)) {
    return s.slice(IMG_TOKEN_PREFIX.length, -IMG_TOKEN_SUFFIX.length).trim();
  }
  return null;
}

export function detectBookKindFromData(data: BookContentData | null | undefined): BookKind {
  if (!data) return "text";
  if (data.kind) return data.kind;
  const firstChap = data.texts && data.texts["1"] ? data.texts["1"] : "";
  if (!firstChap.includes(IMG_TOKEN_PREFIX)) return "text";
  const paras = firstChap
    .split("\n\n")
    .map((p) => p.trim())
    .filter(Boolean);
  const imgCount = paras.filter((p) => parseImgToken(p) !== null).length;
  return imgCount > 0 && imgCount >= paras.length * 0.7 ? "comic" : "illustrated";
}

function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

// ================= 1. NÉN ẢNH THÔNG MINH SANG WEBP SIÊU NHẸ (TỰ ĐỘNG GRAYSCALE & KHỬ NHIỄU TRANG MANGA) =================
const COMIC_QUALITY_CONFIG: Record<
  ComicQualityPreset,
  { maxWidth: number; bwQuality: number; colorQuality: number }
> = {
  eco: { maxWidth: 920, bwQuality: 0.56, colorQuality: 0.66 },
  balanced: { maxWidth: 1080, bwQuality: 0.68, colorQuality: 0.75 },
  hd: { maxWidth: 1280, bwQuality: 0.78, colorQuality: 0.82 }
};

async function denoiseCanvasAndEncodeWebp(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  preset: ComicQualityPreset = "eco"
): Promise<Blob> {
  const cfg = COMIC_QUALITY_CONFIG[preset] || COMIC_QUALITY_CONFIG.eco;
  const w = canvas.width;
  const h = canvas.height;
  let quality = cfg.colorQuality;

  try {
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const step = 16 * 4;
    let sampled = 0;
    let colorful = 0;

    for (let i = 0; i < data.length; i += step) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      if (maxC - minC > 26) colorful += 1;
      sampled += 1;
    }

    const isBlackAndWhiteManga = sampled > 0 && colorful / sampled < 0.015;
    if (isBlackAndWhiteManga) {
      // Chuyển sang Grayscale thuần (1 kênh xám) + làm phẳng nhiễu hạt giấy scan trắng để giảm 75–85% dung lượng WebP
      const whiteClip = preset === "hd" ? 240 : 232;
      const blackClip = preset === "hd" ? 20 : 28;
      const span = Math.max(1, whiteClip - blackClip);

      for (let i = 0; i < data.length; i += 4) {
        const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
        const clean =
          lum >= whiteClip
            ? 255
            : lum <= blackClip
              ? 0
              : (((lum - blackClip) * 255 + (span >> 1)) / span) | 0;
        data[i] = clean;
        data[i + 1] = clean;
        data[i + 2] = clean;
      }
      ctx.putImageData(imgData, 0, 0);
      quality = cfg.bwQuality;
    }
  } catch {
    // Bỏ qua bước lọc pixel nếu canvas khác nguồn (CORS)
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Không nén được sang định dạng WebP."))),
      "image/webp",
      quality
    );
  });
}

export async function compressImageBlobToWebp(
  srcBlob: Blob,
  preset: ComicQualityPreset = "eco"
): Promise<{ blob: Blob; width: number; height: number }> {
  const cfg = COMIC_QUALITY_CONFIG[preset] || COMIC_QUALITY_CONFIG.eco;
  const bitmap = await createImageBitmap(srcBlob);
  try {
    const scale = bitmap.width > cfg.maxWidth ? cfg.maxWidth / bitmap.width : 1;
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Không khởi tạo được bộ vẽ nén ảnh.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);

    const outBlob = await denoiseCanvasAndEncodeWebp(canvas, ctx, preset);
    return { blob: outBlob, width: w, height: h };
  } finally {
    bitmap.close();
  }
}

export async function createCoverThumbnailDataUrl(srcBlob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(srcBlob);
  try {
    const maxW = 160;
    const scale = bitmap.width > maxW ? maxW / bitmap.width : 1;
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(bitmap, 0, 0, w, h);
    return canvas.toDataURL("image/webp", 0.74);
  } finally {
    bitmap.close();
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(new Error("Không đọc được dữ liệu ảnh."));
    r.readAsDataURL(blob);
  });
}

// ================= 2. BỘ GIẢI NÉN FILE .ZIP / .CBZ THUẦN TYPESCRIPT (DÙNG NATIVE DECOMPRESSIONSTREAM) =================
interface ZipEntryItem {
  name: string;
  blob: Blob;
}

async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Trình duyệt quá cũ không hỗ trợ giải nén ZIP trực tiếp.");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  void writer.write(compressed as unknown as BufferSource);
  void writer.close();

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function unpackZipImageEntries(file: File): Promise<ZipEntryItem[]> {
  const buf = await file.arrayBuffer();
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const decoder = new TextDecoder("utf-8");

  // Tìm End of Central Directory (0x06054b50) ở cuối file
  let eocdPos = -1;
  const minSearch = Math.max(0, buf.byteLength - 65557);
  for (let i = buf.byteLength - 22; i >= minSearch; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error("File .zip / .cbz không hợp lệ hoặc bị hỏng.");
  }

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);

  const items: ZipEntryItem[] = [];
  let ptr = cdOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > buf.byteLength || view.getUint32(ptr, true) !== 0x02014b50) break;

    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    const nameBytes = bytes.subarray(ptr + 46, ptr + 46 + nameLen);
    const entryName = decoder.decode(nameBytes).replace(/\\/g, "/");
    ptr += 46 + nameLen + extraLen + commentLen;

    if (
      entryName.endsWith("/") ||
      entryName.includes("__MACOSX") ||
      entryName.split("/").some((seg) => seg.startsWith("."))
    ) {
      continue;
    }
    if (!IMAGE_EXT_RX.test(entryName)) continue;

    if (localHeaderOffset + 30 > buf.byteLength) continue;
    const lfNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lfExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lfNameLen + lfExtraLen;
    const compSlice = bytes.subarray(dataStart, dataStart + compSize);

    let rawImgBytes: Uint8Array;
    if (method === 0) {
      rawImgBytes = compSlice;
    } else if (method === 8) {
      rawImgBytes = await inflateRawBytes(compSlice);
    } else {
      continue;
    }

    items.push({
      name: entryName,
      blob: new Blob([rawImgBytes as unknown as BlobPart])
    });
  }

  items.sort((a, b) => naturalCompare(a.name, b.name));
  return items;
}

// ================= 3. ĐÓNG GÓI TRUYỆN TRANH TỪ DANH SÁCH ẢNH / FILE ZIP / CBZ =================
export async function buildComicFromImageFiles(
  entries: Array<{ name: string; blob: Blob }>,
  onProgress?: (cur: number, total: number) => void,
  preset: ComicQualityPreset = "eco"
): Promise<PendingUploadPayload> {
  if (!entries.length) {
    throw new Error("Không tìm thấy trang ảnh hợp lệ nào (.jpg, .png, .webp).");
  }
  if (entries.length > 500) {
    throw new Error(`Số lượng ảnh quá lớn (${entries.length} trang, tối đa 500 trang mỗi tập).`);
  }

  // Nhóm ảnh theo thư mục con để tự tách Chương ("chap-1/01.jpg", "chap-2/01.jpg")
  const folderGroups = new Map<string, Array<{ name: string; blob: Blob }>>();
  for (const ent of entries) {
    const parts = ent.name.split("/").filter(Boolean);
    const folder = parts.length >= 2 ? parts[parts.length - 2] : "Tập 1";
    const list = folderGroups.get(folder) || [];
    list.push(ent);
    folderGroups.set(folder, list);
  }

  const sortedFolders = Array.from(folderGroups.keys()).sort(naturalCompare);
  const texts: Record<string, string> = {};
  const titles: Record<string, string> = {};
  const images: Record<string, string> = {};
  const imageBlobs: PendingUploadBoneImage[] = [];

  let processed = 0;
  let totalBytes = 0;
  let coverUrl = "";
  const totalCount = entries.length;

  for (let cIdx = 0; cIdx < sortedFolders.length; cIdx++) {
    const folderName = sortedFolders[cIdx];
    const chapKey = String(cIdx + 1);
    const groupItems = (folderGroups.get(folderName) || []).sort((a, b) =>
      naturalCompare(a.name, b.name)
    );
    titles[chapKey] =
      sortedFolders.length === 1 && folderName === "Tập 1" ? "Chương 1" : folderName;

    const tokens: string[] = [];
    for (const item of groupItems) {
      processed += 1;
      if (onProgress) onProgress(processed, totalCount);

      const imgId = `img-${String(processed).padStart(4, "0")}`;
      const fileName = `${imgId}.webp`;
      const { blob: webpBlob } = await compressImageBlobToWebp(item.blob, preset);

      if (!coverUrl) {
        coverUrl = await createCoverThumbnailDataUrl(webpBlob);
      }

      totalBytes += webpBlob.size;
      imageBlobs.push({ key: imgId, fileName, blob: webpBlob });
      images[imgId] = fileName;
      tokens.push(makeImgToken(imgId));
    }
    texts[chapKey] = tokens.join("\n\n");
  }

  const bookJson: BookContentData = {
    kind: "comic",
    coverUrl,
    texts,
    titles,
    images
  };
  const jsonStr = JSON.stringify(bookJson);
  totalBytes += new Blob([jsonStr]).size;

  return {
    kind: "comic",
    chaptersCount: Object.keys(texts).length,
    chars: Math.max(1, processed),
    sizeBytes: totalBytes,
    bookJson,
    jsonStr,
    imageBlobs
  };
}

// ================= 4. TRÍCH XUẤT PDF TRUYỆN TRANH HOẶC SÁCH CÓ TRANH MINH HỌA =================
export async function extractComicFromPdfFile(
  file: File,
  onProgress?: (page: number, total: number) => void,
  preset: ComicQualityPreset = "eco"
): Promise<PendingUploadPayload> {
  if (file.size > 120 * 1024 * 1024) {
    throw new Error("File PDF truyện tranh vượt quá 120 MB. Hãy chia tập hoặc dùng kho GitHub.");
  }
  const cfg = COMIC_QUALITY_CONFIG[preset] || COMIC_QUALITY_CONFIG.eco;
  const pdfjs = await loadPdfJs();
  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: buf }).promise;
  const numPages: number = pdf.numPages;

  if (numPages > 350) {
    throw new Error(`File PDF có ${numPages} trang (tối đa 350 trang tranh mỗi tập).`);
  }

  const PAGES_PER_CHAP = 25;
  const texts: Record<string, string> = {};
  const titles: Record<string, string> = {};
  const images: Record<string, string> = {};
  const imageBlobs: PendingUploadBoneImage[] = [];

  let totalBytes = 0;
  let coverUrl = "";

  for (let p = 1; p <= numPages; p++) {
    if (onProgress) onProgress(p, numPages);
    const page = await pdf.getPage(p);
    const baseVp = page.getViewport({ scale: 1 });
    const targetScale = Math.min(2.0, Math.max(1.0, cfg.maxWidth / Math.max(1, baseVp.width)));
    const vp = page.getViewport({ scale: targetScale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Không tạo được khung vẽ PDF.");

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const webpBlob = await denoiseCanvasAndEncodeWebp(canvas, ctx, preset);

    if (!coverUrl) {
      coverUrl = await createCoverThumbnailDataUrl(webpBlob);
    }

    const imgId = `img-${String(p).padStart(4, "0")}`;
    const fileName = `${imgId}.webp`;
    imageBlobs.push({ key: imgId, fileName, blob: webpBlob });
    images[imgId] = fileName;
    totalBytes += webpBlob.size;

    const chapIdx = Math.floor((p - 1) / PAGES_PER_CHAP) + 1;
    const chapKey = String(chapIdx);
    if (!titles[chapKey]) {
      const endP = Math.min(numPages, chapIdx * PAGES_PER_CHAP);
      titles[chapKey] =
        numPages <= PAGES_PER_CHAP
          ? "Trọn tập"
          : `Phần ${chapIdx} (Trang ${(chapIdx - 1) * PAGES_PER_CHAP + 1}–${endP})`;
      texts[chapKey] = "";
    }
    texts[chapKey] = texts[chapKey]
      ? `${texts[chapKey]}\n\n${makeImgToken(imgId)}`
      : makeImgToken(imgId);
  }

  const bookJson: BookContentData = {
    kind: "comic",
    coverUrl,
    texts,
    titles,
    images
  };
  const jsonStr = JSON.stringify(bookJson);
  totalBytes += new Blob([jsonStr]).size;

  return {
    kind: "comic",
    chaptersCount: Object.keys(texts).length,
    chars: Math.max(1, numPages),
    sizeBytes: totalBytes,
    bookJson,
    jsonStr,
    imageBlobs
  };
}

// Trích xuất Truyện chữ kèm các trang có Tranh minh họa từ PDF (Light Novel / Sách thiếu nhi)
export async function extractIllustratedBookFromPdf(
  file: File,
  wrapped: boolean,
  onProgress?: (page: number, total: number) => void
): Promise<PendingUploadPayload> {
  // Đọc văn bản sạch toàn sách trước
  const cleanFullText = await extractTextFromPdfFile(file, onProgress);
  const { chapters } = convertText(cleanFullText, { wrapped });
  if (!chapters.length) {
    return extractComicFromPdfFile(file, onProgress);
  }

  const pdfjs = await loadPdfJs();
  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: buf }).promise;
  const numPages: number = pdf.numPages;

  const images: Record<string, string> = {};
  const imageBlobs: PendingUploadBoneImage[] = [];
  const pageIllustrationMap = new Map<number, string>();
  let coverUrl = "";
  let totalImgBytes = 0;

  const paintImageOps = new Set<number>([
    pdfjs.OPS?.paintImageXObject ?? 85,
    pdfjs.OPS?.paintInlineImageXObject ?? 86,
    pdfjs.OPS?.paintImageXObjectRepeat ?? 88
  ]);

  for (let p = 1; p <= numPages; p++) {
    const page = await pdf.getPage(p);
    if (p === 1) {
      // Tạo ảnh bìa nhỏ từ trang 1 của PDF
      const vp1 = page.getViewport({ scale: 0.45 });
      const c1 = document.createElement("canvas");
      c1.width = Math.max(1, Math.round(vp1.width));
      c1.height = Math.max(1, Math.round(vp1.height));
      const ctx1 = c1.getContext("2d");
      if (ctx1) {
        await page.render({ canvasContext: ctx1, viewport: vp1 }).promise;
        coverUrl = c1.toDataURL("image/webp", 0.75);
      }
    }

    if (imageBlobs.length >= 60) continue; // tối đa 60 tranh minh họa xen kẽ mỗi cuốn Light Novel
    const opList = await page.getOperatorList();
    const hasImageOp = (opList.fnArray as number[]).some((fn) => paintImageOps.has(fn));
    if (!hasImageOp) continue;

    // Tránh chụp trang bìa 1 lặp lại làm tranh nội dung nếu trang 1 không có chữ
    if (p === 1) continue;

    const baseVp = page.getViewport({ scale: 1 });
    const scale = Math.min(1.6, Math.max(1.0, 960 / Math.max(1, baseVp.width)));
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;

    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/webp", 0.8)
    );
    if (!webpBlob) continue;

    const imgId = `ill-${String(p).padStart(4, "0")}`;
    const fileName = `${imgId}.webp`;
    images[imgId] = fileName;
    imageBlobs.push({ key: imgId, fileName, blob: webpBlob });
    totalImgBytes += webpBlob.size;
    pageIllustrationMap.set(p, imgId);
  }

  // Phân bổ tranh minh họa vào đúng tỷ lệ chương tương ứng trong cuốn sách
  const texts: Record<string, string> = {};
  const titles: Record<string, string> = {};
  chapters.forEach((ch, idx) => {
    const k = String(idx + 1);
    titles[k] = ch.title;
    texts[k] = ch.body;
  });

  if (pageIllustrationMap.size > 0) {
    const chapCount = chapters.length;
    for (const [pageNum, imgId] of pageIllustrationMap.entries()) {
      const targetChap = Math.min(
        chapCount,
        Math.max(1, Math.ceil((pageNum / Math.max(1, numPages)) * chapCount))
      );
      const ck = String(targetChap);
      const paras = (texts[ck] || "").split("\n\n").filter(Boolean);
      const relPos = ((pageNum / Math.max(1, numPages)) * chapCount) - (targetChap - 1);
      const insertAt = Math.min(paras.length, Math.max(1, Math.round(relPos * paras.length)));
      paras.splice(insertAt, 0, makeImgToken(imgId));
      texts[ck] = paras.join("\n\n");
    }
  }

  const finalKind: BookKind = imageBlobs.length > 0 ? "illustrated" : "text";
  const totalChars = chapters.reduce((acc, c) => acc + Array.from(c.body).length, 0);
  const bookJson: BookContentData = {
    kind: finalKind,
    coverUrl: coverUrl || undefined,
    texts,
    titles,
    images: imageBlobs.length > 0 ? images : undefined
  };
  const jsonStr = JSON.stringify(bookJson);

  return {
    kind: finalKind,
    chaptersCount: chapters.length,
    chars: Math.max(1, totalChars),
    sizeBytes: totalImgBytes + new Blob([jsonStr]).size,
    bookJson,
    jsonStr,
    imageBlobs
  };
}

// ================= 5. QUÉT TỰ ĐỘNG KHO TRUYỆN TỪ REPO GITHUB RIÊNG (JSDELIVR CDN — 0 TỐN DUNG LƯỢNG SUPABASE) =================
function encodePathSegments(relPath: string): string {
  return relPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export async function importComicFromGithubOrUrls(
  rawInput: string
): Promise<{ suggestedTitle: string; payload: PendingUploadPayload }> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("Vui lòng dán link thư mục Repo GitHub hoặc danh sách link ảnh.");
  }

  // Trường hợp 1: Người dùng dán nhiều dòng link ảnh trực tiếp (https://.../01.jpg)
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length >= 2 || (lines.length === 1 && IMAGE_EXT_RX.test(lines[0].split("?")[0]))) {
    const validUrls = lines.filter((u) => /^https?:\/\//i.test(u));
    if (!validUrls.length) {
      throw new Error("Không tìm thấy đường dẫn ảnh hợp lệ bắt đầu bằng http:// hoặc https://.");
    }
    const images: Record<string, string> = {};
    const tokens: string[] = [];
    validUrls.forEach((url, idx) => {
      const key = `ext-${String(idx + 1).padStart(4, "0")}`;
      images[key] = url;
      tokens.push(makeImgToken(key));
    });
    const bookJson: BookContentData = {
      kind: "comic",
      coverUrl: validUrls[0],
      texts: { "1": tokens.join("\n\n") },
      titles: { "1": "Chương 1" },
      images
    };
    const jsonStr = JSON.stringify(bookJson);
    return {
      suggestedTitle: "Truyện tranh mới",
      payload: {
        kind: "comic",
        chaptersCount: 1,
        chars: validUrls.length,
        sizeBytes: new Blob([jsonStr]).size,
        bookJson,
        jsonStr
      }
    };
  }

  // Trường hợp 2: Link Repo GitHub (ví dụ: https://github.com/owner/repo hoặc https://github.com/owner/repo/tree/main/ten-truyen)
  const ghMatch = trimmed.match(
    /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)(?:\/tree\/([^/\s]+)(?:\/(.+))?)?\/?$/i
  );
  if (!ghMatch) {
    throw new Error(
      "Định dạng link chưa đúng. Hãy dán link GitHub dạng: https://github.com/ten-acc/ten-repo/tree/main/thu-muc-truyen (hoặc dán mỗi dòng 1 link ảnh)."
    );
  }

  const owner = ghMatch[1];
  const repo = ghMatch[2].replace(/\.git$/i, "");
  let branch = ghMatch[3] || "";
  const subFolder = decodeURIComponent(ghMatch[4] || "").replace(/^\/+|\/+$/g, "");

  if (!branch) {
    const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`);
    if (!repoRes.ok) {
      throw new Error(
        "Không truy cập được Repo GitHub này (hãy chắc chắn Repo để chế độ Public công khai)."
      );
    }
    const repoInfo = (await repoRes.json()) as { default_branch?: string };
    branch = repoInfo.default_branch || "main";
  }

  const treeRes = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`
  );
  if (!treeRes.ok) {
    throw new Error("Không đọc được danh sách file từ nhánh '" + branch + "' trên GitHub.");
  }
  const treeData = (await treeRes.json()) as {
    tree?: Array<{ path: string; type: string }>;
  };

  const prefix = subFolder ? `${subFolder}/` : "";
  const matchedFiles = (treeData.tree || [])
    .filter(
      (node) =>
        node.type === "blob" &&
        (!prefix || node.path.startsWith(prefix)) &&
        IMAGE_EXT_RX.test(node.path)
    )
    .map((node) => node.path)
    .sort(naturalCompare);

  if (!matchedFiles.length) {
    throw new Error(
      subFolder
        ? `Không tìm thấy file ảnh (.jpg, .png, .webp) nào trong thư mục '${subFolder}'.`
        : "Không tìm thấy file ảnh (.jpg, .png, .webp) nào trong Repo GitHub này."
    );
  }

  // Nhóm thành các chương theo thư mục con bên trong subFolder
  const chapMap = new Map<string, string[]>();
  for (const fullPath of matchedFiles) {
    const rel = prefix ? fullPath.slice(prefix.length) : fullPath;
    const parts = rel.split("/").filter(Boolean);
    const chapName = parts.length >= 2 ? parts[0] : "Chương 1";
    const arr = chapMap.get(chapName) || [];
    arr.push(fullPath);
    chapMap.set(chapName, arr);
  }

  const sortedChapNames = Array.from(chapMap.keys()).sort(naturalCompare);
  const texts: Record<string, string> = {};
  const titles: Record<string, string> = {};
  const images: Record<string, string> = {};
  let imgCounter = 0;
  let firstCdnUrl = "";

  sortedChapNames.forEach((cName, idx) => {
    const ck = String(idx + 1);
    titles[ck] = cName;
    const files = (chapMap.get(cName) || []).sort(naturalCompare);
    const tokens: string[] = [];

    for (const fp of files) {
      imgCounter += 1;
      const key = `gh-${String(imgCounter).padStart(4, "0")}`;
      const cdnUrl = `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${encodeURIComponent(branch)}/${encodePathSegments(fp)}`;
      if (!firstCdnUrl) firstCdnUrl = cdnUrl;
      images[key] = cdnUrl;
      tokens.push(makeImgToken(key));
    }
    texts[ck] = tokens.join("\n\n");
  });

  const rawFolderTitle = subFolder ? subFolder.split("/").pop() || repo : repo;
  const suggestedTitle = rawFolderTitle.replace(/[_-]+/g, " ").trim();

  const bookJson: BookContentData = {
    kind: "comic",
    coverUrl: firstCdnUrl,
    texts,
    titles,
    images
  };
  const jsonStr = JSON.stringify(bookJson);

  return {
    suggestedTitle,
    payload: {
      kind: "comic",
      chaptersCount: sortedChapNames.length,
      chars: imgCounter,
      sizeBytes: new Blob([jsonStr]).size,
      bookJson,
      jsonStr
    }
  };
}

// ================= 6. TẢI & GIẢI MÃ ĐƯỜNG DẪN ẢNH TRONG TRÌNH ĐỌC (HỖ TRỢ CDN, LOCAL & SUPABASE STORAGE) =================
function resolveBookImageTarget(
  imgKey: string,
  targetBook?: BookItem | null
): { directUrl: string; storagePath: string } {
  if (/^(https?:\/\/|data:image\/|blob:)/i.test(imgKey)) {
    return { directUrl: imgKey, storagePath: "" };
  }

  const b = targetBook || appState.activeBook;
  if (!b) return { directUrl: "", storagePath: "" };

  const cachedData = appState.bookCache[String(b.id)];
  let mapped = cachedData?.images?.[imgKey] || imgKey;

  if (/^(https?:\/\/|data:image\/|blob:)/i.test(mapped)) {
    return { directUrl: mapped, storagePath: "" };
  }

  // Phòng hộ: nếu thiếu đuôi mở rộng (ví dụ "img-0001"), tự bổ sung ".webp"
  if (!/\.[a-z0-9]{2,5}$/i.test(mapped)) {
    mapped = `${mapped}.webp`;
  }

  const cleanRawId = String(b.rawId || b.id || "").replace(/^u:/, "");
  if (b.isSupabaseBook && appState.sb && b.owner_id && cleanRawId) {
    const storagePath = `${b.owner_id}/${cleanRawId}.json/${mapped}`;
    const cachedBlobUrl = blobObjectUrlCache.get(storagePath);
    if (cachedBlobUrl) {
      return { directUrl: cachedBlobUrl, storagePath };
    }
    return { directUrl: "", storagePath };
  }

  return { directUrl: mapped, storagePath: "" };
}

export async function resolveBookImageSrc(
  imgKey: string,
  targetBook?: BookItem | null
): Promise<string> {
  const { directUrl, storagePath } = resolveBookImageTarget(imgKey, targetBook);
  if (directUrl) return directUrl;
  if (!storagePath || !appState.sb) return "";

  if (inflightStorageLoads.has(storagePath)) {
    return inflightStorageLoads.get(storagePath)!;
  }

  const loadPromise = (async () => {
    try {
      const { data, error } = await appState.sb.storage.from("user-books").download(storagePath);
      if (!error && data) {
        const objUrl = URL.createObjectURL(data);
        blobObjectUrlCache.set(storagePath, objUrl);
        return objUrl;
      }
      // Dự phòng Signed URL nếu trình duyệt chặn Blob download
      const { data: signed } = await appState.sb.storage
        .from("user-books")
        .createSignedUrl(storagePath, 3600);
      if (signed?.signedUrl) {
        blobObjectUrlCache.set(storagePath, signed.signedUrl);
        return signed.signedUrl;
      }
      return "";
    } finally {
      inflightStorageLoads.delete(storagePath);
    }
  })();

  inflightStorageLoads.set(storagePath, loadPromise);
  return loadPromise;
}

export function prefetchComicImages(imgKeys: string[]): void {
  for (const key of imgKeys) {
    if (!key) continue;
    void resolveBookImageSrc(key);
  }
}

export function hydrateReaderImageElement(
  imgEl: HTMLImageElement,
  imgKey: string,
  targetBook?: BookItem | null
): void {
  imgEl.alt = "";
  imgEl.draggable = false;
  imgEl.decoding = "async";

  const attachFallbackOnError = (el: HTMLImageElement) => {
    el.onerror = () => {
      const cur = el.src || "";
      // Nếu mạng chặn jsDelivr, tự động chuyển sang raw.githubusercontent.com tức thì
      const m = cur.match(/^https:\/\/cdn\.jsdelivr\.net\/gh\/([^/]+)\/([^/@]+)@([^/]+)\/(.+)$/i);
      if (m && !el.dataset.triedRawFallback) {
        el.dataset.triedRawFallback = "1";
        const rawUrl = `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${m[4]}`;
        el.dataset.loadedSrc = rawUrl;
        el.src = rawUrl;
        return;
      }
      el.classList.remove("is-loading");
      el.classList.add("is-broken");
    };
  };

  attachFallbackOnError(imgEl);
  const { directUrl } = resolveBookImageTarget(imgKey, targetBook);
  if (directUrl) {
    imgEl.src = directUrl;
    imgEl.dataset.loadedSrc = directUrl;
    imgEl.alt = "Trang tranh";
  } else {
    imgEl.src = TRANSPARENT_PIXEL;
    imgEl.classList.add("is-loading");
    void resolveBookImageSrc(imgKey, targetBook).then((src) => {
      if (src) {
        imgEl.onload = () => {
          imgEl.classList.remove("is-loading");
          imgEl.alt = "Trang tranh";
        };
        imgEl.dataset.loadedSrc = src;
        imgEl.src = src;
      } else {
        imgEl.classList.remove("is-loading");
        imgEl.classList.add("is-broken");
      }
    });
  }

  imgEl.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    const realSrc = imgEl.dataset.loadedSrc || "";
    if (realSrc) openImageLightbox(realSrc);
  });
}

// ================= 7. KHUNG PHÓNG TO XEM NÉT VẼ (IMAGE LIGHTBOX) =================
export function openImageLightbox(src: string): void {
  const backdrop = $opt("imageLightboxBackdrop");
  const img = document.getElementById("imageLightboxImg") as HTMLImageElement | null;
  if (!backdrop || !img || !src) return;
  img.src = src;
  backdrop.classList.add("open");
}

export function closeImageLightbox(): void {
  const backdrop = $opt("imageLightboxBackdrop");
  if (backdrop) backdrop.classList.remove("open");
}

export function bindComicLightboxEvents(): void {
  const backdrop = $opt("imageLightboxBackdrop");
  const closeBtn = $opt("btnCloseImageLightbox");
  if (closeBtn) closeBtn.onclick = closeImageLightbox;
  if (backdrop) {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeImageLightbox();
    });
  }
}

// ================= 8. ĐÓNG GÓI CÁC TRANG .WEBP ĐÃ NÉN RA FILE .ZIP ĐỂ ĐẨY LÊN GITHUB (0 MB SUPABASE) =================
const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32Bytes(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function slugifyFolderName(raw: string): string {
  return (
    raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[đĐ]/g, "d")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "truyen-tranh"
  );
}

export async function exportComicPayloadAsZip(
  rawTitle: string,
  payload: PendingUploadPayload
): Promise<{ zipBlob: Blob; folderSlug: string }> {
  const blobMap = new Map<string, Blob>();
  for (const it of payload.imageBlobs || []) {
    blobMap.set(it.key, it.blob);
  }
  if (!blobMap.size) {
    throw new Error("Không có dữ liệu ảnh WebP cục bộ để đóng gói.");
  }

  const folderSlug = slugifyFolderName(rawTitle);
  const encoder = new TextEncoder();
  const entries: Array<{ pathBytes: Uint8Array; data: Uint8Array; crc: number }> = [];

  const chapKeys = Object.keys(payload.bookJson.texts).sort((a, b) => Number(a) - Number(b));
  for (const ck of chapKeys) {
    const chapPrefix = `chap-${String(ck).padStart(2, "0")}`;
    const paras = (payload.bookJson.texts[ck] || "").split("\n\n").filter(Boolean);
    let pageInChap = 0;
    for (const p of paras) {
      const imgKey = parseImgToken(p);
      if (!imgKey) continue;
      const b = blobMap.get(imgKey);
      if (!b) continue;
      pageInChap += 1;
      const data = new Uint8Array(await b.arrayBuffer());
      const relPath = `${folderSlug}/${chapPrefix}/${String(pageInChap).padStart(4, "0")}.webp`;
      entries.push({
        pathBytes: encoder.encode(relPath),
        data,
        crc: crc32Bytes(data)
      });
    }
  }

  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;
  let cdSize = 0;

  for (const ent of entries) {
    const nLen = ent.pathBytes.byteLength;
    const dLen = ent.data.byteLength;

    const lh = new Uint8Array(30 + nLen);
    const lhv = new DataView(lh.buffer);
    lhv.setUint32(0, 0x04034b50, true);
    lhv.setUint16(4, 20, true);
    lhv.setUint16(6, 0x0800, true); // UTF-8
    lhv.setUint16(8, 0, true); // STORE (WebP đã nén tối đa sẵn)
    lhv.setUint32(14, ent.crc, true);
    lhv.setUint32(18, dLen, true);
    lhv.setUint32(22, dLen, true);
    lhv.setUint16(26, nLen, true);
    lh.set(ent.pathBytes, 30);

    localParts.push(lh, ent.data);

    const cd = new Uint8Array(46 + nLen);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint32(16, ent.crc, true);
    cdv.setUint32(20, dLen, true);
    cdv.setUint32(24, dLen, true);
    cdv.setUint16(28, nLen, true);
    cdv.setUint32(42, offset, true);
    cd.set(ent.pathBytes, 46);

    cdParts.push(cd);
    cdSize += cd.byteLength;
    offset += lh.byteLength + dLen;
  }

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const zipBlob = new Blob(
    [...localParts, ...cdParts, eocd] as unknown as BlobPart[],
    { type: "application/zip" }
  );
  return { zipBlob, folderSlug };
}

// ================= 9. KẾT NỐI KHO DỮ LIỆU GITHUB RIÊNG (ĐẨY TỰ ĐỘNG TRANG WEBP LÊN GITHUB CHỈ TRONG 1 COMMIT) =================
export interface GithubDataRepoConfig {
  repo: string;
  token: string;
  enabled: boolean;
}

export function normalizeGithubRepoSlug(raw: string): string {
  const s = (raw || "").trim();
  if (!s) return DEFAULT_GITHUB_DATA_REPO;
  const urlMatch = s.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
  if (urlMatch) {
    return `${urlMatch[1]}/${urlMatch[2].replace(/\.git$/i, "")}`;
  }
  const clean = s.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  if (/^[^/\s]+\/[^/\s]+$/.test(clean)) return clean;
  return DEFAULT_GITHUB_DATA_REPO;
}

export function loadGithubDataRepoConfig(): GithubDataRepoConfig {
  try {
    const parsed = JSON.parse(localStorage.getItem(GITHUB_DATA_CFG_KEY) || "{}") as Partial<GithubDataRepoConfig>;
    return {
      repo: normalizeGithubRepoSlug(parsed.repo || DEFAULT_GITHUB_DATA_REPO),
      token: (parsed.token || "").trim(),
      enabled: parsed.enabled !== false
    };
  } catch {
    return { repo: DEFAULT_GITHUB_DATA_REPO, token: "", enabled: true };
  }
}

export function saveGithubDataRepoConfig(cfg: GithubDataRepoConfig): void {
  const clean: GithubDataRepoConfig = {
    repo: normalizeGithubRepoSlug(cfg.repo),
    token: (cfg.token || "").trim(),
    enabled: cfg.enabled !== false
  };
  try {
    localStorage.setItem(GITHUB_DATA_CFG_KEY, JSON.stringify(clean));
  } catch {
    // Bỏ qua nếu bộ nhớ đầy
  }
}

async function ghApiFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init?.headers || {})
    }
  });
}

async function blobToBase64Raw(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

async function ensureGithubRepoMainBranchReady(
  owner: string,
  repo: string,
  token: string
): Promise<{ branch: string; headCommitSha: string; baseTreeSha: string }> {
  const repoRes = await ghApiFetch(`https://api.github.com/repos/${owner}/${repo}`, token);
  if (!repoRes.ok) {
    if (repoRes.status === 401) {
      throw new Error("GitHub Token không hợp lệ hoặc đã hết hạn.");
    }
    throw new Error(`Không truy cập được Repo '${owner}/${repo}' (mã ${repoRes.status}).`);
  }
  const repoData = (await repoRes.json()) as {
    private?: boolean;
    default_branch?: string;
    permissions?: { push?: boolean };
  };
  if (repoData.private) {
    throw new Error(
      `Repo '${owner}/${repo}' đang để Private. Hãy đổi sang Public để mạng CDN jsDelivr phát ảnh miễn phí.`
    );
  }
  if (repoData.permissions && repoData.permissions.push === false) {
    throw new Error(
      `Token này chưa có quyền ghi (Contents: Read and write) vào Repo '${owner}/${repo}'.`
    );
  }

  const branch = repoData.default_branch || "main";
  let refRes = await ghApiFetch(
    `https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
    token
  );

  // Nếu Repo mới tạo hoàn toàn trống (chưa có commit nào -> lỗi 404/409), tự động tạo README.md mở nhánh main!
  if (refRes.status === 404 || refRes.status === 409) {
    const readmeText = `# 📚 Kho dữ liệu ảnh Truyện tranh (${owner}/${repo})\n\nKho lưu trữ ảnh chuẩn \`.webp\` phục vụ Tủ Sách 3D qua mạng CDN toàn cầu.\n`;
    const b64Readme = btoa(unescape(encodeURIComponent(readmeText)));
    const initRes = await ghApiFetch(
      `https://api.github.com/repos/${owner}/${repo}/contents/README.md`,
      token,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: "Khởi tạo tự động kho dữ liệu ảnh truyện tranh",
          content: b64Readme,
          branch
        })
      }
    );
    if (!initRes.ok) {
      const errTxt = await initRes.text();
      throw new Error(
        `Chưa khởi tạo được nhánh '${branch}' trên '${owner}/${repo}'. Hãy kiểm tra quyền 'Contents: Read and write' của Token (${initRes.status}: ${errTxt.slice(0, 120)}).`
      );
    }
    refRes = await ghApiFetch(
      `https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`,
      token
    );
  }

  if (!refRes.ok) {
    throw new Error(`Không đọc được nhánh '${branch}' trên GitHub (mã ${refRes.status}).`);
  }
  const refJson = (await refRes.json()) as { object?: { sha?: string } };
  const headCommitSha = refJson.object?.sha || "";
  if (!headCommitSha) {
    throw new Error("Không xác định được mã Commit hiện tại của Repo GitHub.");
  }

  const commitRes = await ghApiFetch(
    `https://api.github.com/repos/${owner}/${repo}/git/commits/${headCommitSha}`,
    token
  );
  if (!commitRes.ok) {
    throw new Error("Không đọc được cây thư mục gốc của Repo GitHub.");
  }
  const commitJson = (await commitRes.json()) as { tree?: { sha?: string } };
  const baseTreeSha = commitJson.tree?.sha || "";
  return { branch, headCommitSha, baseTreeSha };
}

export async function verifyAndInitGithubDataRepo(
  rawRepo: string,
  rawToken: string
): Promise<{ slug: string; branch: string }> {
  const slug = normalizeGithubRepoSlug(rawRepo);
  const token = (rawToken || "").trim();
  if (!token) {
    throw new Error("Vui lòng dán mã GitHub Personal Access Token trước khi kiểm tra.");
  }
  const [owner, repo] = slug.split("/");
  const { branch } = await ensureGithubRepoMainBranchReady(owner, repo, token);
  return { slug, branch };
}

export async function pushComicImagesToGithubRepo(
  bookTitle: string,
  bookId: string,
  imageBlobs: PendingUploadBoneImage[],
  cfg: GithubDataRepoConfig,
  onProgress?: (done: number, total: number) => void
): Promise<{ cdnImages: Record<string, string>; firstCoverUrl: string; commitSha: string }> {
  const slug = normalizeGithubRepoSlug(cfg.repo);
  const [owner, repo] = slug.split("/");
  const token = cfg.token.trim();
  if (!token) {
    throw new Error("Chưa cấu hình GitHub Token cho kho ảnh.");
  }

  const { branch, headCommitSha, baseTreeSha } = await ensureGithubRepoMainBranchReady(
    owner,
    repo,
    token
  );

  const shortId = bookId.replace(/[^a-z0-9]/gi, "").slice(0, 8) || String(Date.now()).slice(-6);
  const folderPath = `books/${slugifyFolderName(bookTitle)}-${shortId}`;

  // 1. Tải song song các file .webp lên Git Blob API (6 ảnh / lượt)
  const treeEntries: Array<{ path: string; mode: "100644"; type: "blob"; sha: string }> = [];
  let doneCount = 0;
  const BATCH = 6;

  for (let i = 0; i < imageBlobs.length; i += BATCH) {
    const slice = imageBlobs.slice(i, i + BATCH);
    const batchResults = await Promise.all(
      slice.map(async (item) => {
        const b64 = await blobToBase64Raw(item.blob);
        const blobRes = await ghApiFetch(
          `https://api.github.com/repos/${owner}/${repo}/git/blobs`,
          token,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content: b64, encoding: "base64" })
          }
        );
        if (!blobRes.ok) {
          throw new Error(`Lỗi đẩy trang ${item.fileName} lên GitHub (mã ${blobRes.status}).`);
        }
        const blobJson = (await blobRes.json()) as { sha?: string };
        if (!blobJson.sha) {
          throw new Error(`GitHub không trả về mã SHA cho trang ${item.fileName}.`);
        }
        doneCount += 1;
        if (onProgress) onProgress(doneCount, imageBlobs.length);
        return {
          path: `${folderPath}/${item.fileName}`,
          mode: "100644" as const,
          type: "blob" as const,
          sha: blobJson.sha
        };
      })
    );
    treeEntries.push(...batchResults);
  }

  // 2. Gom toàn bộ trang ảnh vào 1 cây Git Tree duy nhất (chia chặng 200 file nếu tập rất dày)
  let currentTreeSha = baseTreeSha;
  const TREE_CHUNK = 200;
  for (let i = 0; i < treeEntries.length; i += TREE_CHUNK) {
    const part = treeEntries.slice(i, i + TREE_CHUNK);
    const treeRes = await ghApiFetch(
      `https://api.github.com/repos/${owner}/${repo}/git/trees`,
      token,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base_tree: currentTreeSha, tree: part })
      }
    );
    if (!treeRes.ok) {
      throw new Error(`Lỗi đóng gói cây thư mục GitHub (mã ${treeRes.status}).`);
    }
    const treeJson = (await treeRes.json()) as { sha?: string };
    currentTreeSha = treeJson.sha || currentTreeSha;
  }

  // 3. Tạo đúng 1 Commit gọn sạch và cập nhật nhánh chính
  const commitRes = await ghApiFetch(
    `https://api.github.com/repos/${owner}/${repo}/git/commits`,
    token,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `Thêm truyện: ${bookTitle} (${imageBlobs.length} trang WebP)`,
        tree: currentTreeSha,
        parents: [headCommitSha]
      })
    }
  );
  if (!commitRes.ok) {
    throw new Error(`Lỗi tạo Commit trên kho GitHub (mã ${commitRes.status}).`);
  }
  const newCommitJson = (await commitRes.json()) as { sha?: string };
  const newCommitSha = newCommitJson.sha || "";

  const refPatchRes = await ghApiFetch(
    `https://api.github.com/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`,
    token,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sha: newCommitSha, force: false })
    }
  );
  if (!refPatchRes.ok) {
    throw new Error(`Lỗi cập nhật nhánh '${branch}' trên GitHub (mã ${refPatchRes.status}).`);
  }

  // 4. Gắn cố định mã @commitSha trên CDN jsDelivr để ảnh có hiệu lực tức thì 0 giây chờ cache!
  const cdnImages: Record<string, string> = {};
  let firstCoverUrl = "";
  for (const item of imageBlobs) {
    const cdnUrl = `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${newCommitSha}/${encodePathSegments(folderPath)}/${encodeURIComponent(item.fileName)}`;
    if (!firstCoverUrl) firstCoverUrl = cdnUrl;
    cdnImages[item.key] = cdnUrl;
  }

  return { cdnImages, firstCoverUrl, commitSha: newCommitSha };
}
