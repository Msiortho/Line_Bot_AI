// Fetch the FAQ from a published Google Sheet (CSV) and cache it in memory for 60 seconds.

const CACHE_TTL_MS = 60_000;
const FETCH_TIMEOUT_MS = 3_000;

let cache: { csv: string; fetchedAt: number } | null = null;

/** Parse CSV text into rows. Handles quoted fields with commas, newlines and "" escapes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function toCsvField(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Keep only the category/question/answer columns and drop rows without a question or answer. */
function cleanFaqCsv(raw: string): string {
  const rows = parseCsv(raw.replace(/^﻿/, ""));
  if (rows.length === 0) return "";

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const find = (names: string[]) => header.findIndex((h) => names.includes(h));
  const iCat = find(["category", "หมวด", "หมวดหมู่"]);
  const iQ = find(["question", "คำถาม"]);
  const iA = find(["answer", "คำตอบ"]);
  if (iQ === -1 || iA === -1) {
    throw new Error(
      `Sheet needs a question column (question/คำถาม) and an answer column (answer/คำตอบ); found: ${header.join(", ")}`
    );
  }

  const lines = ["category,question,answer"];
  for (const r of rows.slice(1)) {
    const q = (r[iQ] ?? "").trim();
    const a = (r[iA] ?? "").trim();
    if (!q || !a) continue;
    const c = iCat === -1 ? "" : (r[iCat] ?? "").trim();
    lines.push([c, q, a].map(toCsvField).join(","));
  }
  return lines.length > 1 ? lines.join("\n") : "";
}

/**
 * Return the FAQ as CSV text, or null when nothing can be loaded.
 * Uses the cache for 60 s; if a refresh fails, falls back to the last good copy, however old.
 */
export async function getFaqCsv(): Promise<string | null> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) return cache.csv;

  const url = process.env.SHEET_CSV_URL;
  if (!url) {
    console.error("[sheet] SHEET_CSV_URL is not set");
    return cache?.csv ?? null;
  }

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
      redirect: "follow",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const csv = cleanFaqCsv(await res.text());
    if (!csv) throw new Error("Sheet has no usable FAQ rows");
    cache = { csv, fetchedAt: Date.now() };
    return csv;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (cache) {
      console.warn(`[sheet] refresh failed, using stale cache: ${message}`);
      return cache.csv;
    }
    console.error(`[sheet] fetch failed and no cache: ${message}`);
    return null;
  }
}
