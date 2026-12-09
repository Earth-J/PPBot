import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ASIA_SERVER,
  EN_DICT_URL,
  FALLBACK_CROP_NAMES_TH,
  GREENMARKET_CROPS,
  PLANETS_API_URL,
  TH_DICT_URL,
  classifyGlennCategory,
  classifyGlennSubcategory,
  itemIconUrl,
  normalizeGlennCategory,
  normalizeGlennSubcategory,
} from "../constants.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const SNAPSHOT_PATH = resolve(__dirname, "../../data/greenmarket-snapshot.json");

const DEFAULT_CACHE_TTL_MS =
  Math.max(15, Number(process.env.CACHE_TTL_SECONDS || 60)) * 1000;
const DICT_TTL_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 14_000;

let asiaCache = null;
let dictCache = {
  fetchedAt: 0,
  thCrops: { ...FALLBACK_CROP_NAMES_TH },
  enCrops: {},
  thItems: {},
  enItems: {},
  thKinds: {},
  thHeads: {},
};

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "petit-planet-greenmarket-discord-bot/2.1",
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${url}`);
  }
  return response.json();
}

export async function getDictionary(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && dictCache.fetchedAt > 0 && now - dictCache.fetchedAt < DICT_TTL_MS) {
    return dictCache;
  }

  try {
    const [thData, enData] = await Promise.all([
      fetchJson(TH_DICT_URL),
      fetchJson(EN_DICT_URL).catch(() => ({ crops: {}, items: {} })),
    ]);
    dictCache = {
      fetchedAt: now,
      thCrops: { ...FALLBACK_CROP_NAMES_TH, ...(thData?.crops ?? {}) },
      enCrops: enData?.crops ?? {},
      thItems: thData?.items ?? {},
      enItems: enData?.items ?? {},
      thKinds: thData?.kinds ?? {},
      thHeads: thData?.heads ?? {},
    };
    return dictCache;
  } catch {
    const snapshot = await loadSnapshotSafe();
    if (snapshot?.dict) {
      dictCache = {
        fetchedAt: now,
        thCrops: { ...FALLBACK_CROP_NAMES_TH, ...(snapshot.dict.thCrops ?? {}) },
        enCrops: snapshot.dict.enCrops ?? {},
        thItems: snapshot.dict.thItems ?? {},
        enItems: snapshot.dict.enItems ?? {},
        thKinds: snapshot.dict.thKinds ?? {},
        thHeads: snapshot.dict.thHeads ?? {},
      };
    }
    return dictCache;
  }
}

function normalizePlanet(raw) {
  const crops = Array.isArray(raw?.greenmarket?.crops)
    ? raw.greenmarket.crops
        .filter((c) => c && Number.isFinite(Number(c.item_id)))
        .map((c) => ({
          item_id: Number(c.item_id),
          coin: Number(c.coin ?? 0),
          pct: Number(c.pct ?? 0),
        }))
    : [];

  const glennItems = Array.isArray(raw?.glenn?.items)
    ? raw.glenn.items
        .filter((it) => it && Number.isFinite(Number(it.item_id)))
        .map((it) => ({
          item_id: Number(it.item_id),
          price: Number(it.price ?? 0),
          stock: it.stock === null || it.stock === undefined ? null : Number(it.stock),
          hot: Boolean(it.hot),
        }))
    : [];

  return {
    id: String(raw?.id ?? ""),
    server: ASIA_SERVER.id,
    code: String(raw?.code ?? "").trim().toUpperCase(),
    current: Boolean(raw?.current),
    greenmarketOpen: Boolean(raw?.greenmarket?.open) && crops.length > 0,
    resetPricesAt: Number(raw?.resets?.prices ?? 0) || null,
    resetGlennAt: Number(raw?.resets?.glenn ?? 0) || null,
    crops,
    glennItems,
  };
}

export function getPlanetCropPrice(planet, cropId) {
  return (
    planet.crops.find((c) => c.item_id === Number(cropId)) ?? {
      item_id: Number(cropId),
      coin: 0,
      pct: 0,
    }
  );
}

function buildBestThreeGreenMarket(openPlanets, dict) {
  return GREENMARKET_CROPS.map((cropDef) => {
    const candidates = openPlanets.filter((p) =>
      p.crops.some((c) => c.item_id === cropDef.id),
    );
    candidates.sort((a, b) => {
      const aP = getPlanetCropPrice(a, cropDef.id);
      const bP = getPlanetCropPrice(b, cropDef.id);
      if (bP.coin !== aP.coin) return bP.coin - aP.coin;
      if (bP.pct !== aP.pct) return bP.pct - aP.pct;
      const aSum = a.crops.reduce((acc, c) => acc + c.coin, 0);
      const bSum = b.crops.reduce((acc, c) => acc + c.coin, 0);
      if (bSum !== aSum) return bSum - aSum;
      return a.code.localeCompare(b.code);
    });

    const bestPlanet = candidates[0] ?? null;
    const bestPrice = bestPlanet
      ? getPlanetCropPrice(bestPlanet, cropDef.id)
      : { item_id: cropDef.id, coin: 0, pct: 0 };

    return {
      cropId: cropDef.id,
      cropKey: cropDef.key,
      emojiName: cropDef.emojiName,
      fallbackEmoji: cropDef.fallbackEmoji,
      nameTh: dict.thCrops[String(cropDef.id)] ?? cropDef.nameTh,
      nameEn: dict.enCrops[String(cropDef.id)] ?? cropDef.nameEn,
      iconUrl: itemIconUrl(cropDef.id, 96),
      bestPlanet,
      bestPrice,
    };
  });
}

function buildGlennCatalog(planets, dict) {
  const byItem = new Map();

  for (const planet of planets) {
    if (!planet.code || planet.glennItems.length === 0) continue;
    const seenInPlanet = new Map();

    for (const entry of planet.glennItems) {
      const prev = seenInPlanet.get(entry.item_id);
      if (!prev || entry.hot || entry.price < prev.price) {
        seenInPlanet.set(entry.item_id, entry);
      }
    }

    for (const [itemId, entry] of seenInPlanet.entries()) {
      let rec = byItem.get(itemId);
      if (!rec) {
        const thMeta = dict.thItems[String(itemId)];
        const enMeta = dict.enItems[String(itemId)];
        const kindCode = thMeta?.[2] ?? "";
        const kindLabel = dict.thKinds[kindCode]?.[0] ?? "อื่นๆ";
        const categoryId = classifyGlennCategory(kindCode, dict.thKinds);
        const subcategoryId = classifyGlennSubcategory(categoryId, kindCode);

        rec = {
          id: itemId,
          nameTh: thMeta?.[0] ?? `ไอเทม #${itemId}`,
          nameEn: enMeta?.[0] ?? "",
          group: thMeta?.[1] ?? "",
          kindCode,
          kindLabel,
          categoryId,
          subcategoryId,
          price: entry.price,
          planetCount: 0,
          hotCount: 0,
          iconUrl: itemIconUrl(itemId, 180),
          planets: [],
        };
        byItem.set(itemId, rec);
      }

      if (entry.price > 0 && (rec.price === 0 || entry.price < rec.price)) {
        rec.price = entry.price;
      }
      rec.planetCount += 1;
      if (entry.hot) rec.hotCount += 1;
      rec.planets.push({
        code: planet.code,
        price: entry.price,
        stock: entry.stock,
        hot: entry.hot,
        resetGlennAt: planet.resetGlennAt,
      });
    }
  }

  const items = [...byItem.values()];
  for (const item of items) {
    item.planets.sort((a, b) => {
      if (Number(b.hot) !== Number(a.hot)) return Number(b.hot) - Number(a.hot);
      if (a.price !== b.price) return a.price - b.price;
      return a.code.localeCompare(b.code);
    });
  }

  items.sort((a, b) => {
    if (b.planetCount !== a.planetCount) return b.planetCount - a.planetCount;
    if (b.hotCount !== a.hotCount) return b.hotCount - a.hotCount;
    return a.id - b.id;
  });

  const itemById = new Map(items.map((it) => [it.id, it]));
  return { items, itemById };
}

export function buildAsiaDataset(rawPlanets, dict, fetchedAt, source = "live") {
  const planets = rawPlanets.map(normalizePlanet).filter((p) => p.code.length > 0);
  const openPlanets = planets.filter((p) => p.greenmarketOpen);
  const bestThree = buildBestThreeGreenMarket(openPlanets, dict);
  const glenn = buildGlennCatalog(planets, dict);

  const resetPricesAt = openPlanets.find((p) => p.resetPricesAt)?.resetPricesAt ?? null;
  const resetGlennAt = planets.find((p) => p.resetGlennAt)?.resetGlennAt ?? null;

  return {
    server: ASIA_SERVER.id,
    source,
    fetchedAt,
    totalPlanets: planets.length,
    openGreenMarketCount: openPlanets.length,
    resetPricesAt,
    resetGlennAt,
    planets,
    openPlanets,
    bestThree,
    glenn,
  };
}

let asiaRefreshPromise = null;
let autoRefreshTimer = null;

async function refreshAsiaLive(forceDict = false) {
  if (asiaRefreshPromise) return asiaRefreshPromise;

  asiaRefreshPromise = (async () => {
    try {
      const dict = await getDictionary(forceDict);
      const payload = await fetchJson(`${PLANETS_API_URL}?server=asia`);
      if (!Array.isArray(payload?.planets)) throw new Error("Invalid ASIA market response");
      const dataset = buildAsiaDataset(payload.planets, dict, Date.now(), "live");
      asiaCache = dataset;
      return dataset;
    } finally {
      asiaRefreshPromise = null;
    }
  })();

  return asiaRefreshPromise;
}

// Confirm against the latest live list, never against an older cache/snapshot.
export function getLiveAsiaMarketData() {
  return refreshAsiaLive(false);
}

export function resolveMarketPlanetCopy(dataset, cropId, requestedCode) {
  if (dataset?.source !== "live" || !requestedCode) return null;
  const crop = dataset.bestThree.find((entry) => entry.cropId === cropId);
  if (!crop) return null;
  const selected = dataset.openPlanets.find((p) =>
    p.code === requestedCode && p.crops.some((price) => price.item_id === cropId),
  );
  const planet = selected ?? crop.bestPlanet;
  if (!planet) return null;
  return { crop, planet, price: getPlanetCropPrice(planet, cropId), replaced: !selected };
}

export function resolveGlennPlanetCopy(dataset, itemId, requestedCode) {
  if (dataset?.source !== "live" || !requestedCode) return null;
  const item = dataset.glenn.itemById.get(itemId);
  if (!item) return null;
  const available = (p) => p.stock === null || p.stock > 0;
  const selected = item.planets.find((p) => p.code === requestedCode && available(p));
  const planet = selected ?? item.planets.find((p) => p.stock > 0) ?? item.planets.find(available);
  if (!planet) return null;
  return { item, planet, replaced: !selected };
}


/**
 * Stale-while-revalidate fetcher:
 * - If RAM cache exists and forceRefresh is false, returns in <0.05ms (zero network block!)
 *   and triggers a background refresh whenever TTL has elapsed.
 * - Only blocks on network during cold startup or explicit "รีเฟรช" button click.
 */
export async function getAsiaMarketData({ forceRefresh = false } = {}) {
  const now = Date.now();

  if (!forceRefresh && asiaCache) {
    if (now - asiaCache.fetchedAt >= DEFAULT_CACHE_TTL_MS) {
      void refreshAsiaLive(false).catch(() => {});
    }
    return asiaCache;
  }

  try {
    return await refreshAsiaLive(forceRefresh);
  } catch (error) {
    if (asiaCache) {
      return { ...asiaCache, source: "memory-cache", staleError: error.message };
    }
    const dict = await getDictionary(false);
    const snapshot = await loadSnapshotSafe();
    const fallbackPlanets = snapshot?.asia?.planets ?? snapshot?.servers?.asia?.planets;
    if (Array.isArray(fallbackPlanets)) {
      const ds = buildAsiaDataset(
        fallbackPlanets,
        dict,
        snapshot.syncedAt ?? now,
        "snapshot-fallback",
      );
      asiaCache = ds;
      return ds;
    }
    throw error;
  }
}

/**
 * Keeps ASIA market data warm in memory in the background so user clicks never wait on gameta.gg.
 */
export function startMarketAutoRefresh({ intervalMs = 45_000, onUpdated } = {}) {
  if (autoRefreshTimer) clearInterval(autoRefreshTimer);

  const tick = async () => {
    try {
      const ds = await refreshAsiaLive(false);
      if (onUpdated) {
        await onUpdated(ds);
      }
    } catch {
      // Keep existing cache on transient network blip
    }
  };

  void tick();
  autoRefreshTimer = setInterval(tick, Math.max(20_000, intervalMs));
  autoRefreshTimer.unref?.();
  return () => clearInterval(autoRefreshTimer);
}

export function queryGlennItems(
  dataset,
  { category = "all", subcategory = "all", search = "", page = 1, pageSize = 6 } = {},
) {
  const cat = normalizeGlennCategory(category);
  const sub = normalizeGlennSubcategory(cat, subcategory);
  const q = String(search ?? "").trim().toLowerCase();

  const filtered = dataset.glenn.items.filter((item) => {
    if (cat !== "all" && item.categoryId !== cat) return false;
    if (sub !== "all" && item.subcategoryId !== sub) return false;
    if (q.length > 0) {
      const hay = `${item.nameTh} ${item.nameEn} ${item.kindLabel} ${item.id}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const start = (safePage - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize);

  return {
    category: cat,
    subcategory: sub,
    search: String(search ?? "").trim(),
    page: safePage,
    pageSize,
    totalItems,
    totalPages,
    startIndex: start,
    items,
  };
}

export async function loadSnapshotSafe() {
  try {
    const raw = await readFile(SNAPSHOT_PATH, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function syncAsiaSnapshot(outputPath = SNAPSHOT_PATH) {
  const dict = await getDictionary(true);
  const syncedAt = Date.now();
  const payload = await fetchJson(`${PLANETS_API_URL}?server=asia`);
  const rawPlanets = Array.isArray(payload?.planets) ? payload.planets : [];
  const dataset = buildAsiaDataset(rawPlanets, dict, syncedAt, "live");
  asiaCache = dataset;

  const snapshot = {
    sourceUrl: "https://gameta.gg/petit-planet/th/",
    server: ASIA_SERVER.id,
    syncedAt,
    syncedAtIso: new Date(syncedAt).toISOString(),
    dict: {
      thCrops: dict.thCrops,
      enCrops: dict.enCrops,
      thItems: dict.thItems,
      enItems: dict.enItems,
      thKinds: dict.thKinds,
      thHeads: dict.thHeads,
    },
    asia: {
      totalPlanets: dataset.totalPlanets,
      openGreenMarketCount: dataset.openGreenMarketCount,
      glennItemCount: dataset.glenn.items.length,
      resetPricesAt: dataset.resetPricesAt,
      resetGlennAt: dataset.resetGlennAt,
      bestThree: dataset.bestThree.map((b) => ({
        cropId: b.cropId,
        nameTh: b.nameTh,
        coin: b.bestPrice.coin,
        pct: b.bestPrice.pct,
        code: b.bestPlanet?.code ?? null,
      })),
      planets: rawPlanets,
    },
  };

  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(snapshot), "utf8");
  return snapshot;
}
