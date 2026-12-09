import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  GAMETA_BASE_URL,
  WIKI_CATEGORIES,
  WIKI_GROUPS,
  normalizeWikiCategory,
} from "../constants.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const WIKI_SNAPSHOT_PATH = resolve(__dirname, "../../data/encyclopedia-snapshot.json");
const WIKI_DETAIL_CACHE_DIR = resolve(__dirname, "../../data/wiki-details-cache");

const DETAIL_CACHE_TTL_MS =
  Math.max(1, Number(process.env.WIKI_PANEL_TTL_HOURS || 24)) * 60 * 60 * 1000; // 24 hours
const FETCH_TIMEOUT_MS = 15_000;

const FAUNA_CATEGORIES = new Set(["fish", "bug", "shore"]);
const RARITY_ORDER = new Map([["grey", 0], ["blue", 1], ["purple", 2], ["gold", 3]]);

const detailMemCache = new Map();
const detailInFlight = new Map();

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "petit-planet-greenmarket-discord-bot/2.3" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

function indexEntries(entries, syncedAt, source) {
  const byUid = new Map();
  const byCategory = new Map();
  for (const cat of WIKI_CATEGORIES) {
    byCategory.set(cat.id, []);
  }

  entries.forEach((entry, idx) => {
    entry.idx = idx;
    byUid.set(entry.uid, entry);
    byCategory.get("all").push(entry);
    byCategory.get(entry.cat)?.push(entry);
  });

  const counts = {};
  for (const [k, list] of byCategory.entries()) {
    counts[k] = list.length;
  }

  const groupCounts = {};
  for (const grp of WIKI_GROUPS) {
    groupCounts[grp.id] = grp.subIds.reduce((sum, sid) => sum + (counts[sid] ?? 0), 0);
  }

  return {
    source,
    syncedAt,
    entries,
    byUid,
    byCategory,
    counts,
    groupCounts,
  };
}

function decodeHtmlEntities(str) {
  return String(str ?? "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function stripTags(html) {
  return decodeHtmlEntities(String(html ?? "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses ALL structured sections from a live gameta.gg detail HTML page:
 * - Hero summary / lore / sparkle quotes
 * - Key-value tables (.frow -> .fk / .fv) such as "ที่อยู่และราคา", "วิธีปลูก", "วิธีได้รับ"
 * - Omni-Gallery quests (.tkrow -> <b>num</b> text)
 * - Data tables (<table> -> headers & rows) such as "ผลผลิตและราคา", "สีของดอกไม้", "คุณภาพการทำอาหาร"
 * - Text blocks / item lists (e.g. "ชิ้นส่วนชุด", "เรื่องราวของ...", "วิธีได้รับสูตร")
 * Automatically skips the trailing "เพิ่มเติม" / "อื่น ๆ" related-items carousel!
 */
export function parseWebDetailHtml(html, entry) {
  const main = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1] || "";
  if (!main) return null;

  const sectionMatches = [
    ...main.matchAll(/<section[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/section>/gi),
  ];
  if (sectionMatches.length === 0) return null;

  const heroHtml = sectionMatches[0][2];
  // Extract hero paragraphs (intro, lore, quote, sparkle)
  const heroParagraphs = [...heroHtml.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => stripTags(m[1]))
    .filter((t) => t.length > 0 && !t.startsWith("หน้าแรก /"));

  // Extract inline hero key-value facts if present (used on recipes/clothes/furniture/outfits hero)
  const heroFacts = [...heroHtml.matchAll(/<div[^>]*class="frow"[^>]*>([\s\S]*?)<\/div>/gi)]
    .map((m) => {
      const k = stripTags(m[1].match(/<span[^>]*class="fk"[^>]*>([\s\S]*?)<\/span>/i)?.[1]);
      const v = stripTags(m[1].match(/<span[^>]*class="fv"[^>]*>([\s\S]*?)<\/span>/i)?.[1]);
      return k && v ? { k, v } : null;
    })
    .filter(Boolean);

  // Extract active day/night flags directly from `.dn` when present on fauna pages
  let dayActive = null;
  let nightActive = null;
  const dnBlock = heroHtml.match(/<div[^>]*class="dn"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/i)?.[1];
  if (dnBlock) {
    const dnDivs = [...dnBlock.matchAll(/<div([^>]*)>([\s\S]*?)<\/div>/gi)];
    for (const d of dnDivs) {
      const isOn = /class="[^"]*\bon\b[^"]*"/.test(d[1]);
      const label = stripTags(d[2]);
      if (label.includes("กลางวัน")) dayActive = isOn;
      if (label.includes("กลางคืน")) nightActive = isOn;
    }
  }

  const pages = [
    {
      kind: "hero",
      tabTitle: "ภาพรวม",
      title: entry.nameTh,
      paragraphs: heroParagraphs.slice(0, 4),
      facts: heroFacts.slice(0, 6),
      dayActive,
      nightActive,
    },
  ];

  // Parse every subsequent content panel (skip "เพิ่มเติม" / "อื่น ๆ" related items panels)
  for (let i = 1; i < sectionMatches.length; i += 1) {
    const secHtml = sectionMatches[i][2];
    const h2Raw = secHtml.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1];
    const heading = stripTags(h2Raw);
    if (!heading) continue;
    if (heading.includes("เพิ่มเติม") || heading.includes("อื่น ๆ")) continue;

    // 1) Omni-Gallery quests (.tkrow)
    const tkRows = [...secHtml.matchAll(/<div[^>]*class="tkrow"[^>]*>([\s\S]*?)<\/div>/gi)].map(
      (m) => {
        const num = stripTags(m[1].match(/<b[^>]*>([\s\S]*?)<\/b>/i)?.[1]);
        const text = stripTags(m[1].replace(/<b[^>]*>[\s\S]*?<\/b>/i, ""));
        return { num: num || "•", text };
      },
    );
    if (tkRows.length > 0) {
      pages.push({
        kind: "tasks",
        tabTitle: "ภารกิจแกลลอรีโอมนิ",
        title: heading,
        tasks: tkRows,
      });
      continue;
    }

    // 2) Key-value rows (.frow) — e.g. "ที่อยู่และราคา", "วิธีปลูก"
    const fRows = [...secHtml.matchAll(/<div[^>]*class="frow"[^>]*>([\s\S]*?)<\/div>/gi)]
      .map((m) => {
        const k = stripTags(m[1].match(/<span[^>]*class="fk"[^>]*>([\s\S]*?)<\/span>/i)?.[1]);
        const v = stripTags(m[1].match(/<span[^>]*class="fv"[^>]*>([\s\S]*?)<\/span>/i)?.[1]);
        return k && v ? { k, v } : null;
      })
      .filter(Boolean);
    if (fRows.length > 0) {
      const shortTab = heading.includes("ที่อยู่และราคา")
        ? "ที่อยู่และราคา"
        : heading.includes("วิธีปลูก")
          ? "วิธีปลูก"
          : heading.slice(0, 18);
      pages.push({
        kind: "facts",
        tabTitle: shortTab,
        title: heading,
        rows: fRows,
      });
      continue;
    }

    // 3) HTML Table (<table>) — e.g. "ผลผลิตและราคา", "สีของลิลลี่", "คุณภาพการทำอาหาร"
    const tableHtml = secHtml.match(/<table[^>]*>([\s\S]*?)<\/table>/i)?.[1];
    if (tableHtml) {
      const headers = [...tableHtml.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) =>
        stripTags(m[1]),
      );
      const trMatches = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
      const rows = [];
      for (const tr of trMatches) {
        const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
          stripTags(m[1]),
        );
        if (cells.length > 0) rows.push(cells);
      }
      if (rows.length > 0) {
        const shortTab = heading.includes("ผลผลิต")
          ? "ผลผลิตและราคา"
          : heading.includes("คุณภาพ")
            ? "คุณภาพการทำอาหาร"
            : heading.includes("สีของ")
              ? "สีและสีย้อมผม"
              : heading.slice(0, 18);
        pages.push({
          kind: "table",
          tabTitle: shortTab,
          title: heading,
          headers,
          rows: rows.slice(0, 10),
        });
        continue;
      }
    }

    // 4) Structured cards/paragraphs (e.g. "ชิ้นส่วนชุด", "วิธีได้รับ", "เรื่องราว", "ราชาพืชผลประกายแสง")
    const bodyWithoutHeading = secHtml.replace(/<div[^>]*class="band"[^>]*>[\s\S]*?<\/div>/i, "").replace(/<h2[^>]*>[\s\S]*?<\/h2>/i, "");
    const paragraphs = [];

    // Check sub-blocks (<h3/h4>, <p>, <li>, or card links)
    const subItems = [
      ...bodyWithoutHeading.matchAll(/<(?:p|li|h3|h4)[^>]*>([\s\S]*?)<\/(?:p|li|h3|h4)>/gi),
    ]
      .map((m) => stripTags(m[1]))
      .filter((t) => t.length > 1 && !t.endsWith("›"));

    if (subItems.length > 0) {
      paragraphs.push(...subItems.slice(0, 8));
    } else {
      const plain = stripTags(bodyWithoutHeading);
      if (plain.length > 1) paragraphs.push(plain);
    }

    if (paragraphs.length > 0) {
      const shortTab = heading.includes("วิธีได้รับ")
        ? "วิธีได้รับ"
        : heading.includes("ชิ้นส่วนชุด")
          ? "ชิ้นส่วนชุด"
          : heading.includes("เรื่องราว")
            ? "เรื่องราว"
            : heading.includes("วัตถุดิบ")
              ? "วัตถุดิบ"
              : heading.includes("ราชาพืชผล")
                ? "ราชาประกายแสง"
                : heading.includes("ผสมพันธุ์")
                  ? "วิธีผสมพันธุ์"
                  : heading.slice(0, 18);
      pages.push({
        kind: "text",
        tabTitle: shortTab,
        title: heading,
        paragraphs,
      });
    }
  }

  return { pages };
}

function buildFallbackDetailPages(entry) {
  const pages = [
    {
      kind: "hero",
      tabTitle: "ภาพรวม",
      title: entry.nameTh,
      paragraphs: entry.details?.desc ? [entry.details.desc] : [],
      facts: [],
      dayActive: entry.timeKey === "all" || entry.timeKey === "day",
      nightActive: entry.timeKey === "all" || entry.timeKey === "night",
    },
  ];

  if (entry.cat === "materials" && Array.isArray(entry.details?.furn) && entry.details.furn.length > 0) {
    pages.push({
      kind: "text",
      tabTitle: "ใช้คราฟต์",
      title: `เฟอร์นิเจอร์ที่ใช้ ${entry.nameTh} (${entry.details.furn.length} ชิ้น)`,
      paragraphs: [entry.details.furn.join(" • ")],
    });
  }

  return { pages };
}

/**
 * Fetches & caches ALL detail sections for an Encyclopedia entry directly from gameta.gg!
 * Cached in RAM + disk (data/wiki-details-cache/) so repeated views take <0.1ms.
 */
export async function getEncyclopediaItemDetail(entry, { forceRefresh = false } = {}) {
  if (!entry) return { pages: [] };
  if (!entry.webUrl) return buildFallbackDetailPages(entry);

  const key = entry.uid;
  const isDetailExpired = (doc) =>
    !Number.isFinite(doc?.cachedAt) || Date.now() - doc.cachedAt >= DETAIL_CACHE_TTL_MS;

  if (!forceRefresh && detailMemCache.has(key)) {
    const hit = detailMemCache.get(key);
    if (isDetailExpired(hit)) {
      void getEncyclopediaItemDetail(entry, { forceRefresh: true }).catch(() => {});
    }
    return hit;
  }
  if (!forceRefresh && detailInFlight.has(key)) {
    return detailInFlight.get(key);
  }

  const task = (async () => {
    const safeFile = resolve(
      WIKI_DETAIL_CACHE_DIR,
      `${key.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`,
    );

    if (!forceRefresh) {
      try {
        const disk = JSON.parse(await readFile(safeFile, "utf8"));
        if (Array.isArray(disk?.pages) && disk.pages.length > 0) {
          detailMemCache.set(key, disk);
          if (isDetailExpired(disk)) {
            void getEncyclopediaItemDetail(entry, { forceRefresh: true }).catch(() => {});
          }
          return disk;
        }
      } catch {
        // Cache miss -> fetch live HTML
      }
    }

    try {
      const html = await fetchText(entry.webUrl);
      const parsed = {
        ...(parseWebDetailHtml(html, entry) ?? buildFallbackDetailPages(entry)),
        cachedAt: Date.now(),
      };
      detailMemCache.set(key, parsed);
      await mkdir(WIKI_DETAIL_CACHE_DIR, { recursive: true });
      await writeFile(safeFile, JSON.stringify(parsed), "utf8").catch(() => {});
      return parsed;
    } catch {
      const fallback = { ...buildFallbackDetailPages(entry), cachedAt: Date.now() };
      detailMemCache.set(key, fallback);
      return fallback;
    } finally {
      detailInFlight.delete(key);
    }
  })();

  detailInFlight.set(key, task);
  return task;
}

function isAllowedDetailUrl(value) {
  if (value === "") return true; // Some records only have local detail metadata.
  if (typeof value !== "string") return false;
  try {
    const base = new URL(GAMETA_BASE_URL);
    const url = new URL(value);
    const root = base.pathname.replace(/\/$/, "") + "/";
    return url.origin === base.origin && url.pathname.startsWith(root)
      && !url.username && !url.password;
  } catch {
    return false;
  }
}

function parseEncyclopediaSnapshot(raw) {
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed?.entries) || !parsed.entries.length
      || !Number.isFinite(parsed.syncedAt) || parsed.syncedAt <= 0) {
    throw new Error("Invalid encyclopedia snapshot");
  }
  const categories = new Set(WIKI_CATEGORIES.map(({ id }) => id).filter((id) => id !== "all"));
  const ids = new Set();
  for (const entry of parsed.entries) {
    if (!entry || typeof entry.uid !== "string" || !entry.uid || ids.has(entry.uid)
        || !categories.has(entry.cat) || typeof entry.nameTh !== "string" || !entry.nameTh
        || !isAllowedDetailUrl(entry.webUrl)) {
      throw new Error("Invalid encyclopedia snapshot entry");
    }
    ids.add(entry.uid);
  }
  return indexEntries(parsed.entries, parsed.syncedAt, "snapshot");
}

export function createEncyclopediaSnapshotLoader(
  readSnapshot = () => readFile(WIKI_SNAPSHOT_PATH, "utf8"),
) {
  let cached = null;
  let pending = null;
  return async function getSnapshot({ forceRefresh = false } = {}) {
    if (!forceRefresh && cached) return cached;
    if (!pending) {
      pending = Promise.resolve()
        .then(readSnapshot)
        .then(parseEncyclopediaSnapshot)
        .then((dataset) => { cached = dataset; return dataset; })
        .catch((cause) => {
          throw new Error("ไม่พบหรืออ่าน data/encyclopedia-snapshot.json ไม่ได้", { cause });
        })
        .finally(() => { pending = null; });
    }
    return pending;
  };
}

// Read local JSON only. Refresh rereads the file; it does not fetch or execute site code.
export const getEncyclopediaData = createEncyclopediaSnapshotLoader();

export async function loadEncyclopediaSnapshotSafe() {
  try {
    return await getEncyclopediaData({ forceRefresh: true });
  } catch {
    return null;
  }
}

export function queryEncyclopedia(
  dataset,
  { category = "all", search = "", page = 1, pageSize = 6 } = {},
) {
  const cat = normalizeWikiCategory(category);
  const q = String(search ?? "").trim().toLowerCase();
  const baseList = dataset.byCategory.get(cat) ?? dataset.entries;

  const filtered =
    q.length === 0
      ? baseList
      : baseList.filter((entry) => {
          const hay = `${entry.nameTh} ${entry.nameEn} ${entry.subGroup} ${entry.catLabel}`.toLowerCase();
          return hay.includes(q);
        });

  const ordered = FAUNA_CATEGORIES.has(cat)
    ? [...filtered].sort(
        (a, b) => (RARITY_ORDER.get(a.rarity) ?? RARITY_ORDER.size)
          - (RARITY_ORDER.get(b.rarity) ?? RARITY_ORDER.size),
      )
    : filtered;

  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const start = (safePage - 1) * pageSize;
  const items = ordered.slice(start, start + pageSize);

  return {
    category: cat,
    search: String(search ?? "").trim(),
    page: safePage,
    pageSize,
    totalItems,
    totalPages,
    startIndex: start,
    items,
  };
}
