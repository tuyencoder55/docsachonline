// Mục đích: Chuyển văn bản thô (PDF/TXT) thành các chương sạch ngay trên trình duyệt (bản TypeScript khớp tools/clean.py).
import type { BookContentData } from "./types";

const TERMINAL = [".", "!", "?", "…", ":", '"', "”", "’", ")", "»", "]"];
const DIALOGUE_START = ["-", "–", "—", "“", '"', "‘"];
const DEFAULT_CHAPTER_PATTERN =
  "^(chương|chuong|hồi|phần|chapter|book|part)\\s+(\\d+|[ivxlc]+)\\b[^\\n]{0,70}$" +
  "|^(prologue|epilogue|lời nói đầu|lời tựa|lời kết)\\b[^\\n]{0,40}$";

const charLen = (s: string): number => Array.from(s).length;

function median(nums: number[]): number {
  const a = [...nums].sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export function normalize(text: string): string {
  let t = text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u00ad/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\u200b/g, "");
  const mEnd = t.match(/\n\s*M\s*Ụ\s*C\s+L\s*Ụ\s*C\s*\n|\nIn\s+\d[\d.]*\s+cuöën/);
  if (mEnd && mEnd.index !== undefined && mEnd.index > t.length * 0.8) {
    t = t.slice(0, mEnd.index);
  }
  const mStart = t.match(/\n\s*LỜI GIỚI THIỆU\s*\n/);
  if (mStart && mStart.index !== undefined && mStart.index > 0 && mStart.index < 3000) {
    t = t.slice(mStart.index);
  }
  t = t.replace(/\bB?elieve that you will succeed/g, "Believe that you will succeed");
  const lines = t.split("\n").filter((line) => {
    const s = line.trim();
    if (/^\d{1,4}$/.test(s)) return false;
    if (s === "Đ Ắ C   N H Â N   T Â M" || s === "Đ Ắ C N H Â N T Â M" || s === "HOW TO WIN FRIENDS & INFLUENCE PEOPLE") {
      return false;
    }
    return true;
  });
  return lines
    .join("\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, "\n\n")
    .trim();
}

export function unwrap(text: string): string {
  const lines = normalize(text).split("\n").map((l) => l.trim());
  const lens = lines.filter(Boolean).map(charLen);
  if (!lens.length) return "";
  const med = median(lens);
  const paras: string[] = [];
  let cur: string[] = [];
  const flush = () => {
    if (cur.length) {
      paras.push(cur.join(" "));
      cur = [];
    }
  };

  for (const l of lines) {
    if (!l) {
      flush();
      continue;
    }
    if (cur.length && DIALOGUE_START.some((c) => l.startsWith(c))) flush();
    cur.push(l);
    if (TERMINAL.some((c) => l.endsWith(c)) && charLen(l) < 0.7 * med) flush();
  }
  flush();
  return paras.join("\n\n");
}

export function splitChapters(
  raw: string,
  pattern: string | null = null,
  minChars = 200
): { chapters: Array<[string, string]>; dropped: number } {
  const rx = new RegExp(pattern || DEFAULT_CHAPTER_PATTERN, "iu");
  const lines = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const all: Array<[string, string]> = [];
  let title = "Mở đầu";
  let buf: string[] = [];
  for (const line of lines) {
    const s = line.trim();
    if (s && charLen(s) <= 90 && rx.test(s)) {
      all.push([title, buf.join("\n")]);
      title = s;
      buf = [];
    } else {
      buf.push(line);
    }
  }
  all.push([title, buf.join("\n")]);
  const kept = all.filter(([, b]) => b.trim().length >= minChars);
  return { chapters: kept, dropped: all.length - kept.length };
}

export function chunkBySize(text: string, target = 12000): Array<[string, string]> {
  const chunks: string[] = [];
  let cur: string[] = [];
  let size = 0;
  for (const p of text.split("\n\n")) {
    if (cur.length && size + charLen(p) > target) {
      chunks.push(cur.join("\n\n"));
      cur = [];
      size = 0;
    }
    cur.push(p);
    size += charLen(p) + 2;
  }
  if (cur.length) chunks.push(cur.join("\n\n"));
  return chunks.map((c, i) => [`Phần ${i + 1}`, c]);
}

export interface CleanChapter {
  title: string;
  body: string;
}

function isEssayHeadingLine(s: string): boolean {
  const len = charLen(s);
  if (len < 6 || len > 96) return false;
  if (/\p{Ll}/u.test(s)) return false;
  const uppers = s.match(/\p{Lu}/gu);
  if (!uppers || uppers.length < 5) return false;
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

export function splitEssayChapters(raw: string, minChars = 500): Array<[string, string]> {
  const blocks = raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  const all: Array<[string, string]> = [];
  let title = "Mở đầu";
  let buf: string[] = [];

  for (const blk of blocks) {
    const oneLine = blk.replace(/\s*\n\s*/g, " ").trim();
    if (blk.split("\n").length <= 3 && isEssayHeadingLine(oneLine)) {
      all.push([title, buf.join("\n\n")]);
      title = oneLine;
      buf = [];
    } else {
      buf.push(blk);
    }
  }
  all.push([title, buf.join("\n\n")]);
  return all.filter(([, b]) => b.trim().length >= minChars);
}

export function convertText(
  raw: string,
  opts: { wrapped?: boolean; pattern?: string | null } = {}
): { chapters: CleanChapter[]; dropped: number } {
  let wrapped = opts.wrapped ?? true;
  const pattern = opts.pattern ?? null;
  const { chapters: found, dropped } = splitChapters(raw, pattern);
  let chapters: Array<[string, string]>;
  if (found.length >= 2) {
    chapters = found;
  } else {
    const essayChaps = !pattern ? splitEssayChapters(raw) : [];
    if (essayChaps.length >= 3 && essayChaps.length <= 180) {
      chapters = essayChaps;
    } else {
      chapters = chunkBySize(wrapped ? unwrap(raw) : normalize(raw));
      wrapped = false;
    }
  }
  const cleaned: CleanChapter[] = [];
  for (const [title, body0] of chapters) {
    const body = wrapped ? unwrap(body0) : normalize(body0);
    if (body) cleaned.push({ title: title.trim(), body });
  }
  return { chapters: cleaned, dropped };
}

export function toBookJson(chapters: CleanChapter[]): BookContentData {
  const texts: Record<string, string> = {};
  const titles: Record<string, string> = {};
  chapters.forEach((c, i) => {
    texts[String(i + 1)] = c.body;
    titles[String(i + 1)] = c.title;
  });
  return { texts, titles };
}
