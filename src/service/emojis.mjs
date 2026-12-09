import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { REST, Routes } from "discord.js";

import {
  MINIMAL_UI_ICONS,
  WEB_ICON_CATALOG,
  itemEmojiName,
  itemIconUrl,
} from "../constants.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const EMOJI_CACHE_PATH = resolve(__dirname, "../../data/emojis-cache.json");
const ASSET_CACHE_DIR = resolve(__dirname, "../../data/assets-cache");

const emojiMap = new Map();
const inFlightUploads = new Map();

let activeRest = null;
let activeClientId = null;
let appEmojisHydrated = false;
let cacheSaveTimer = null;

function configureRest({ token, clientId }) {
  if (token && clientId) {
    activeRest = new REST({ version: "10" }).setToken(token);
    activeClientId = String(clientId).trim();
  }
}

export function isEmojiUploaderReady() {
  return Boolean(activeRest && activeClientId);
}

/**
 * Renders a crisp, clean, minimal monochrome vector icon (Lucide-inspired, 2px equivalent stroke)
 * to a 128x128 transparent PNG suitable for Discord button & select emojis.
 */
export function renderMinimalVectorIconPng(vectorName) {
  const size = 128;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");

  ctx.strokeStyle = "#ECEFF4";
  ctx.fillStyle = "#ECEFF4";
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (vectorName) {
    case "prev": {
      ctx.beginPath();
      ctx.moveTo(78, 28);
      ctx.lineTo(44, 64);
      ctx.lineTo(78, 100);
      ctx.stroke();
      break;
    }
    case "next": {
      ctx.beginPath();
      ctx.moveTo(50, 28);
      ctx.lineTo(84, 64);
      ctx.lineTo(50, 100);
      ctx.stroke();
      break;
    }
    case "back": {
      ctx.beginPath();
      ctx.moveTo(96, 64);
      ctx.lineTo(32, 64);
      ctx.moveTo(58, 36);
      ctx.lineTo(30, 64);
      ctx.lineTo(58, 92);
      ctx.stroke();
      break;
    }
    case "clear": {
      ctx.beginPath();
      ctx.moveTo(36, 36);
      ctx.lineTo(92, 92);
      ctx.moveTo(92, 36);
      ctx.lineTo(36, 92);
      ctx.stroke();
      break;
    }
    case "search": {
      ctx.beginPath();
      ctx.arc(56, 56, 28, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(77, 77);
      ctx.lineTo(100, 100);
      ctx.stroke();
      break;
    }
    case "refresh": {
      // Exact Lucide RotateCw: open circle ending at top-right (-45 deg) with crisp clockwise arrowhead
      const r = 34;
      const startAngle = Math.PI * 0.22;
      const endAngle = Math.PI * 1.75;
      ctx.beginPath();
      ctx.arc(64, 64, r, startAngle, endAngle, false);
      ctx.stroke();

      const tipX = 64 + r * Math.cos(endAngle);
      const tipY = 64 + r * Math.sin(endAngle);
      ctx.beginPath();
      ctx.moveTo(tipX, tipY - 22);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(tipX - 22, tipY);
      ctx.stroke();
      break;
    }
    case "copy": {
      // Front rounded rectangle
      const rx = 46;
      const ry = 46;
      const rw = 54;
      const rh = 58;
      const r = 12;
      ctx.beginPath();
      ctx.moveTo(rx + r, ry);
      ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, r);
      ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, r);
      ctx.arcTo(rx, ry + rh, rx, ry, r);
      ctx.arcTo(rx, ry, rx + rw, ry, r);
      ctx.closePath();
      ctx.stroke();

      // Back offset corner
      ctx.beginPath();
      ctx.moveTo(34, 82);
      ctx.lineTo(34, 34);
      ctx.arcTo(34, 24, 44, 24, 10);
      ctx.lineTo(78, 24);
      ctx.stroke();
      break;
    }
    default: {
      ctx.beginPath();
      ctx.arc(64, 64, 26, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  return canvas.toBuffer("image/png");
}

async function fetchImageBufferCached(cacheKey, url) {
  const safeFile = resolve(ASSET_CACHE_DIR, `${cacheKey.replace(/[^a-zA-Z0-9_-]/g, "_")}.bin`);
  try {
    return await readFile(safeFile);
  } catch {
    // Cache miss
  }

  const response = await fetch(url, {
    headers: { "User-Agent": "petit-planet-greenmarket-discord-bot/2.1" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} downloading ${url}`);
  }
  const buf = Buffer.from(await response.arrayBuffer());
  await mkdir(ASSET_CACHE_DIR, { recursive: true });
  await writeFile(safeFile, buf).catch(() => {});
  return buf;
}

async function convertWebIconToPng(cacheKey, url, transform) {
  const sourceBuffer = await fetchImageBufferCached(cacheKey, url);
  const img = await loadImage(sourceBuffer);

  const size = 128;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext("2d");

  const pad = 6;
  const maxDim = size - pad * 2;
  const scale = Math.min(maxDim / img.width, maxDim / img.height);
  const drawW = Math.round(img.width * scale);
  const drawH = Math.round(img.height * scale);
  const dx = Math.round((size - drawW) / 2);
  const dy = Math.round((size - drawH) / 2);

  if (transform === "arrow_down") {
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate(Math.PI);
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = "#E07A5F";
    ctx.fillRect(0, 0, size, size);
  } else if (transform === "arrow_up") {
    ctx.drawImage(img, dx, dy, drawW, drawH);
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = "#6B8E23";
    ctx.fillRect(0, 0, size, size);
  } else {
    ctx.drawImage(img, dx, dy, drawW, drawH);
  }

  return canvas.toBuffer("image/png");
}

export async function loadCachedEmojis() {
  try {
    const raw = await readFile(EMOJI_CACHE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      for (const [name, entry] of Object.entries(parsed)) {
        if (entry?.id && entry?.name) {
          emojiMap.set(name, { id: String(entry.id), name: String(entry.name) });
        }
      }
    }
  } catch {
    // Cache not created yet
  }
  return emojiMap;
}

async function saveCachedEmojisNow() {
  const out = {};
  for (const [name, entry] of emojiMap.entries()) {
    out[name] = entry;
  }
  await mkdir(dirname(EMOJI_CACHE_PATH), { recursive: true });
  await writeFile(EMOJI_CACHE_PATH, JSON.stringify(out, null, 2), "utf8");
}

function scheduleSaveCachedEmojis() {
  if (cacheSaveTimer) return;
  cacheSaveTimer = setTimeout(() => {
    cacheSaveTimer = null;
    saveCachedEmojisNow().catch(() => {});
  }, 500);
}

async function hydrateRemoteApplicationEmojis() {
  if (!activeRest || !activeClientId) return;
  const existingResponse = await activeRest.get(Routes.applicationEmojis(activeClientId));
  const existingItems = Array.isArray(existingResponse?.items)
    ? existingResponse.items
    : [];

  for (const item of existingItems) {
    emojiMap.set(item.name, { id: String(item.id), name: String(item.name) });
  }
  appEmojisHydrated = true;
}

async function uploadSingleApplicationEmoji(name, pngBuffer) {
  if (emojiMap.has(name)) return emojiMap.get(name);
  if (!activeRest || !activeClientId) return null;

  if (inFlightUploads.has(name)) {
    return inFlightUploads.get(name);
  }

  const task = (async () => {
    try {
      const dataUri = `data:image/png;base64,${pngBuffer.toString("base64")}`;
      const created = await activeRest.post(Routes.applicationEmojis(activeClientId), {
        body: { name, image: dataUri },
      });
      const record = { id: String(created.id), name: String(created.name) };
      emojiMap.set(name, record);
      scheduleSaveCachedEmojis();
      return record;
    } finally {
      inFlightUploads.delete(name);
    }
  })();

  inFlightUploads.set(name, task);
  return task;
}

/**
 * Syncs all gameta.gg web icons + minimal vector button icons into Discord Application Emojis.
 */
export async function syncBaseApplicationEmojis({
  token = process.env.DISCORD_TOKEN,
  clientId = process.env.DISCORD_CLIENT_ID,
} = {}) {
  if (!token || !clientId) {
    throw new Error("ต้องตั้งค่า DISCORD_TOKEN และ DISCORD_CLIENT_ID ก่อนอัปโหลด Custom Emoji");
  }

  configureRest({ token, clientId });
  await hydrateRemoteApplicationEmojis();

  let uploaded = 0;
  let reused = 0;
  const failed = [];

  for (const icon of WEB_ICON_CATALOG) {
    if (emojiMap.has(icon.name)) {
      reused += 1;
      continue;
    }
    try {
      const png = await convertWebIconToPng(`web_${icon.name}`, icon.url, icon.transform);
      await uploadSingleApplicationEmoji(icon.name, png);
      uploaded += 1;
    } catch (error) {
      failed.push({ name: icon.name, error: error.message });
    }
  }

  for (const ui of MINIMAL_UI_ICONS) {
    if (emojiMap.has(ui.name)) {
      reused += 1;
      continue;
    }
    try {
      const png = renderMinimalVectorIconPng(ui.vector);
      await uploadSingleApplicationEmoji(ui.name, png);
      uploaded += 1;
    } catch (error) {
      failed.push({ name: ui.name, error: error.message });
    }
  }

  await saveCachedEmojisNow();
  return {
    total: WEB_ICON_CATALOG.length + MINIMAL_UI_ICONS.length,
    uploaded,
    reused,
    failed,
  };
}

const backgroundEmojiQueue = [];
const queuedEmojiSet = new Set();
let backgroundWorkerRunning = false;

async function drainBackgroundEmojiQueue() {
  if (backgroundWorkerRunning || !isEmojiUploaderReady()) return;
  backgroundWorkerRunning = true;

  try {
    if (!appEmojisHydrated) {
      await hydrateRemoteApplicationEmojis().catch(() => {});
    }

    while (backgroundEmojiQueue.length > 0 && isEmojiUploaderReady()) {
      const id = backgroundEmojiQueue.shift();
      queuedEmojiSet.delete(id);
      const name = itemEmojiName(id);
      if (emojiMap.has(name)) continue;

      try {
        const png = await convertWebIconToPng(`item_${id}`, itemIconUrl(id, 180));
        await uploadSingleApplicationEmoji(name, png);
      } catch {
        // Ignore individual upload failure; UI uses fallback cleanly
      }
    }
  } finally {
    backgroundWorkerRunning = false;
  }
}

/**
 * Non-blocking: queues missing Glenn item emojis to upload in the background
 * so button clicks and page turns return in 0ms without waiting on Discord REST rate limits.
 */
export function queueItemEmojisInBackground(itemIds) {
  if (!isEmojiUploaderReady()) return;
  for (const rawId of itemIds) {
    const id = Number(rawId);
    if (!Number.isFinite(id) || id <= 0) continue;
    const name = itemEmojiName(id);
    if (!emojiMap.has(name) && !queuedEmojiSet.has(id)) {
      queuedEmojiSet.add(id);
      backgroundEmojiQueue.push(id);
    }
  }
  if (backgroundEmojiQueue.length > 0) {
    void drainBackgroundEmojiQueue();
  }
}

/**
 * Ensures real product images for the given Glenn item IDs are uploaded as Discord Application Emojis.
 */
export async function ensureItemEmojisUploaded(itemIds, { concurrency = 3 } = {}) {
  if (!isEmojiUploaderReady()) return;
  if (!appEmojisHydrated) {
    await hydrateRemoteApplicationEmojis().catch(() => {});
  }

  const missing = [];
  for (const rawId of itemIds) {
    const id = Number(rawId);
    if (!Number.isFinite(id) || id <= 0) continue;
    const name = itemEmojiName(id);
    if (!emojiMap.has(name)) {
      missing.push({ id, name });
    }
  }
  if (missing.length === 0) return;

  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, missing.length) }, async () => {
    while (index < missing.length) {
      const current = missing[index++];
      try {
        const png = await convertWebIconToPng(
          `item_${current.id}`,
          itemIconUrl(current.id, 180),
        );
        await uploadSingleApplicationEmoji(current.name, png);
      } catch {
        // Ignore individual upload errors; UI falls back cleanly to pp_dough
      }
    }
  });

  await Promise.all(workers);
}

/**
 * Bulk-syncs EVERY Glenn's Goods item image (~877 items) into Discord Application Emojis.
 */
export async function syncAllItemEmojis(
  itemIds,
  {
    token = process.env.DISCORD_TOKEN,
    clientId = process.env.DISCORD_CLIENT_ID,
    onProgress,
  } = {},
) {
  if (!token || !clientId) {
    throw new Error("ต้องตั้งค่า DISCORD_TOKEN และ DISCORD_CLIENT_ID ก่อนอัปโหลด Custom Emoji");
  }
  configureRest({ token, clientId });
  await hydrateRemoteApplicationEmojis();

  const uniqueIds = [...new Set(itemIds.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
  let uploaded = 0;
  let reused = 0;
  const failed = [];

  for (let i = 0; i < uniqueIds.length; i += 1) {
    const id = uniqueIds[i];
    const name = itemEmojiName(id);
    if (emojiMap.has(name)) {
      reused += 1;
    } else {
      try {
        const png = await convertWebIconToPng(`item_${id}`, itemIconUrl(id, 180));
        await uploadSingleApplicationEmoji(name, png);
        uploaded += 1;
      } catch (error) {
        failed.push({ id, name, error: error.message });
      }
    }

    if (onProgress && ((i + 1) % 25 === 0 || i + 1 === uniqueIds.length)) {
      onProgress({ done: i + 1, total: uniqueIds.length, uploaded, reused, failed: failed.length });
    }
  }

  await saveCachedEmojisNow();
  return { total: uniqueIds.length, uploaded, reused, failed };
}

export function getCustomEmojiText(name, fallback = "") {
  const entry = emojiMap.get(name);
  if (entry) return `<:${entry.name}:${entry.id}>`;
  if (fallback) return fallback;
  const catalogEntry = WEB_ICON_CATALOG.find((c) => c.name === name);
  return catalogEntry?.fallback ?? "";
}

export function getItemEmojiText(itemId, fallbackName = "pp_dough") {
  const entry = emojiMap.get(itemEmojiName(itemId));
  if (entry) return `<:${entry.name}:${entry.id}>`;
  return getCustomEmojiText(fallbackName, "");
}

export function getComponentEmoji(name, fallback = undefined) {
  const entry = emojiMap.get(name);
  if (entry) return { id: entry.id, name: entry.name };
  if (fallback) return fallback;
  const catalogEntry = WEB_ICON_CATALOG.find((c) => c.name === name);
  return catalogEntry?.fallback;
}

/**
 * Returns Discord component emoji ({ id, name }) for a real Glenn item image (ppi_<itemId>),
 * falling back to pp_dough only when running offline without uploaded emojis.
 */
export function getItemComponentEmoji(itemId) {
  const entry = emojiMap.get(itemEmojiName(itemId));
  if (entry) return { id: entry.id, name: entry.name };
  return getComponentEmoji("pp_dough");
}
