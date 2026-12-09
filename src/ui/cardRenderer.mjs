import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GlobalFonts, createCanvas, loadImage } from "@napi-rs/canvas";

import { GAMETA_BASE_URL, GREENMARKET_CROPS, itemIconUrl } from "../constants.mjs";
import { getPlanetCropPrice } from "../service/greenmarket.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ASSET_CACHE_DIR = resolve(__dirname, "../../data/assets-cache");
const WEB_FONTS_DIR = resolve(__dirname, "../../data/fonts");

const WEB_FONT_FILES = [
  {
    file: "pp-head-th.woff2",
    family: "PPHeadTh",
    url: `${GAMETA_BASE_URL}/fonts/th/pp-head-0.woff2`,
  },
  {
    file: "pp-head.woff2",
    family: "PPHeadBase",
    url: `${GAMETA_BASE_URL}/fonts/pp-head.woff2`,
  },
  {
    file: "pp-text-th.woff2",
    family: "PPTextTh",
    url: `${GAMETA_BASE_URL}/fonts/th/pp-text-0.woff2`,
  },
  {
    file: "pp-text.woff2",
    family: "PPTextBase",
    url: `${GAMETA_BASE_URL}/fonts/pp-text.woff2`,
  },
];

// Full CSS font-family stacks (matching gameta.gg PPH / PPB web fonts + system Thai & symbol fallbacks)
export let FONT_REGULAR = "sans-serif";
export let FONT_BOLD = "sans-serif";

function registerFonts() {
  const registeredWeb = new Set();
  for (const font of WEB_FONT_FILES) {
    const filePath = resolve(WEB_FONTS_DIR, font.file);
    if (existsSync(filePath)) {
      if (!GlobalFonts.has(font.family)) {
        GlobalFonts.registerFromPath(filePath, font.family);
      }
      if (GlobalFonts.has(font.family)) {
        registeredWeb.add(font.family);
      }
    }
  }

  let fallbackReg = null;
  let fallbackBold = null;
  const fallbackPairs = [
    {
      regular: "C:\\Windows\\Fonts\\leelawad.ttf",
      bold: "C:\\Windows\\Fonts\\leelawdb.ttf",
    },
    {
      regular: "C:\\Windows\\Fonts\\tahoma.ttf",
      bold: "C:\\Windows\\Fonts\\tahomabd.ttf",
    },
    {
      regular: "/usr/share/fonts/truetype/noto/NotoSansThai-Regular.ttf",
      bold: "/usr/share/fonts/truetype/noto/NotoSansThai-Bold.ttf",
    },
  ];
  for (const pair of fallbackPairs) {
    if (existsSync(pair.regular)) {
      if (!GlobalFonts.has("PPFallbackReg")) {
        GlobalFonts.registerFromPath(pair.regular, "PPFallbackReg");
      }
      fallbackReg = "PPFallbackReg";
      if (existsSync(pair.bold)) {
        if (!GlobalFonts.has("PPFallbackBold")) {
          GlobalFonts.registerFromPath(pair.bold, "PPFallbackBold");
        }
        fallbackBold = "PPFallbackBold";
      } else {
        fallbackBold = fallbackReg;
      }
      break;
    }
  }

  let symbolFont = null;
  for (const symPath of [
    "C:\\Windows\\Fonts\\seguisym.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  ]) {
    if (existsSync(symPath)) {
      if (!GlobalFonts.has("PPSymbol")) {
        GlobalFonts.registerFromPath(symPath, "PPSymbol");
      }
      symbolFont = "PPSymbol";
      break;
    }
  }

  const headStack = [];
  if (registeredWeb.has("PPHeadTh")) headStack.push('"PPHeadTh"');
  if (registeredWeb.has("PPHeadBase")) headStack.push('"PPHeadBase"');
  if (fallbackBold) headStack.push(`"${fallbackBold}"`);
  if (symbolFont) headStack.push(`"${symbolFont}"`);
  headStack.push("sans-serif");

  const textStack = [];
  if (registeredWeb.has("PPTextTh")) textStack.push('"PPTextTh"');
  if (registeredWeb.has("PPTextBase")) textStack.push('"PPTextBase"');
  if (fallbackReg) textStack.push(`"${fallbackReg}"`);
  if (symbolFont) textStack.push(`"${symbolFont}"`);
  textStack.push("sans-serif");

  FONT_BOLD = headStack.join(", ");
  FONT_REGULAR = textStack.join(", ");
}

registerFonts();

export async function ensureWebFonts() {
  await mkdir(WEB_FONTS_DIR, { recursive: true });
  let downloaded = 0;

  await Promise.all(
    WEB_FONT_FILES.map(async (font) => {
      const filePath = resolve(WEB_FONTS_DIR, font.file);
      if (existsSync(filePath)) return;
      try {
        const res = await fetch(font.url, {
          headers: { "user-agent": "PetitPlanetDiscordBot/2.0" },
        });
        if (!res.ok) return;
        const buf = Buffer.from(await res.arrayBuffer());
        await writeFile(filePath, buf);
        downloaded += 1;
      } catch {
        // Keep graceful system fallback if offline
      }
    }),
  );

  if (downloaded > 0) {
    registerFonts();
    renderedCardCache.clear();
  }
  return {
    usingWebFonts: GlobalFonts.has("PPHeadTh") && GlobalFonts.has("PPTextTh"),
    downloaded,
  };
}

const imageMemCache = new Map();
const inFlightFetches = new Map();

// In-memory LRU cache of already-rendered card JPEG buffers (instant <0.1ms page turns!)
const renderedCardCache = new Map();
const MAX_RENDERED_CACHE = 120;

export function getCachedRender(key) {
  if (!renderedCardCache.has(key)) return null;
  const val = renderedCardCache.get(key);
  renderedCardCache.delete(key);
  renderedCardCache.set(key, val);
  return val;
}

export function setCachedRender(key, buffer) {
  if (renderedCardCache.has(key)) renderedCardCache.delete(key);
  renderedCardCache.set(key, buffer);
  if (renderedCardCache.size > MAX_RENDERED_CACHE) {
    const oldestKey = renderedCardCache.keys().next().value;
    renderedCardCache.delete(oldestKey);
  }
  return buffer;
}

export function warmItemImagesInBackground(items) {
  for (const item of items) {
    if (item?.id && item?.iconUrl) {
      void getCachedImage(`item_${item.id}`, item.iconUrl);
    }
  }
}

function sanitizeAssetKey(key) {
  return String(key).replace(/[^a-zA-Z0-9_-]/g, "_");
}

export async function getCachedImage(cacheKey, url) {
  if (imageMemCache.has(cacheKey)) {
    return imageMemCache.get(cacheKey);
  }
  if (inFlightFetches.has(cacheKey)) {
    return inFlightFetches.get(cacheKey);
  }

  const task = (async () => {
    const safeFile = resolve(ASSET_CACHE_DIR, `${sanitizeAssetKey(cacheKey)}.bin`);
    try {
      const diskBuf = await readFile(safeFile);
      const img = await loadImage(diskBuf);
      imageMemCache.set(cacheKey, img);
      return img;
    } catch {
      // Cache miss -> download once
    }

    try {
      const response = await fetch(url, {
        headers: { "User-Agent": "petit-planet-greenmarket-discord-bot/2.0" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return null;
      const buf = Buffer.from(await response.arrayBuffer());
      await mkdir(ASSET_CACHE_DIR, { recursive: true });
      await writeFile(safeFile, buf).catch(() => {});
      const img = await loadImage(buf);
      imageMemCache.set(cacheKey, img);
      return img;
    } catch {
      return null;
    } finally {
      inFlightFetches.delete(cacheKey);
    }
  })();

  inFlightFetches.set(cacheKey, task);
  return task;
}

export function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function roundTopRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function roundBottomRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.closePath();
}

export function drawImageContain(ctx, img, x, y, w, h) {
  if (!img) return;
  const scale = Math.min(w / img.width, h / img.height);
  const drawW = img.width * scale;
  const drawH = img.height * scale;
  const dx = x + (w - drawW) / 2;
  const dy = y + (h - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
}

export function truncateText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

function formatCountdownThai(resetUnix) {
  if (!resetUnix) return "กำลังอัปเดตเวลารีเซ็ต";
  const diffSec = Math.max(0, resetUnix - Math.floor(Date.now() / 1000));
  const hours = Math.floor(diffSec / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  if (hours > 0) return `ราคาเปลี่ยนใน ${hours} ชม. ${minutes} นาที`;
  return `ราคาเปลี่ยนใน ${minutes} นาที`;
}

function formatGlennCountdownThai(resetUnix) {
  if (!resetUnix) return "กำลังอัปเดตเวลารีเซ็ต";
  const diffSec = Math.max(0, resetUnix - Math.floor(Date.now() / 1000));
  const hours = Math.floor(diffSec / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  if (hours > 0) return `ร้านเปลี่ยนใน ${hours} ชม. ${minutes} นาที`;
  return `ร้านเปลี่ยนใน ${minutes} นาที`;
}

function drawTrendTriangle(ctx, x, y, size, isUp, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  if (isUp) {
    ctx.moveTo(x, y - size * 0.55);
    ctx.lineTo(x + size * 0.52, y + size * 0.45);
    ctx.lineTo(x - size * 0.52, y + size * 0.45);
  } else {
    ctx.moveTo(x, y + size * 0.55);
    ctx.lineTo(x + size * 0.52, y - size * 0.45);
    ctx.lineTo(x - size * 0.52, y - size * 0.45);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Renders the 3 best Green Market cards side-by-side (ข้าวสาลี | ข้าว | พริก),
 * styled closely after gameta.gg/petit-planet/th/greenmarket/.
 */
export async function renderGreenMarketImage(dataset) {
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const cacheKey = `gm:${minuteBucket}:${dataset.bestThree.map((b) => `${b.cropId}-${b.bestPlanet?.code}-${b.bestPrice.coin}`).join("|")}`;
  const hit = getCachedRender(cacheKey);
  if (hit) return hit;

  const width = 1176;
  const height = 456;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  // Warm cream backdrop
  ctx.fillStyle = "#F4F2E1";
  ctx.fillRect(0, 0, width, height);

  // Load shared icons in parallel
  const [doughImg, ...cropImages] = await Promise.all([
    getCachedImage("ui_dough", `${GAMETA_BASE_URL}/planets/ui/dough.webp`),
    ...GREENMARKET_CROPS.map((c) => getCachedImage(`crop_${c.id}`, itemIconUrl(c.id, 96))),
  ]);
  const cropImgById = new Map(GREENMARKET_CROPS.map((c, idx) => [c.id, cropImages[idx]]));

  const marginX = 24;
  const gapX = 24;
  const cardW = Math.floor((width - marginX * 2 - gapX * 2) / 3); // 360
  const cardH = height - 36; // 420
  const cardY = 18;

  for (let i = 0; i < 3; i += 1) {
    const entry = dataset.bestThree[i];
    if (!entry) continue;

    const cardX = marginX + i * (cardW + gapX);
    const planet = entry.bestPlanet;

    // Card drop shadow + cream body
    ctx.save();
    ctx.shadowColor = "rgba(45, 42, 32, 0.10)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 20);
    ctx.fillStyle = "#FAF8EC";
    ctx.fill();
    ctx.restore();

    // Subtle card outline
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 20);
    ctx.strokeStyle = "#E4E0C8";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Olive-gold header bar
    const headerH = 58;
    roundTopRectPath(ctx, cardX, cardY, cardW, headerH, 20);
    ctx.fillStyle = "#B3A621";
    ctx.fill();

    // Header title
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `700 22px ${FONT_BOLD}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText("ราคาตลาดวันนี้", cardX + 20, cardY + headerH / 2 + 1);

    // Best crop pill on header right
    const badgeLabel = `${entry.nameTh}ดีที่สุด`;
    ctx.font = `700 15px ${FONT_BOLD}`;
    const badgeTextW = ctx.measureText(badgeLabel).width;
    const badgeW = badgeTextW + 22;
    const badgeH = 28;
    const badgeX = cardX + cardW - badgeW - 14;
    const badgeY = cardY + (headerH - badgeH) / 2;
    roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 14);
    ctx.fillStyle = "rgba(255, 255, 255, 0.24)";
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "center";
    ctx.fillText(badgeLabel, badgeX + badgeW / 2, badgeY + badgeH / 2 + 1);

    // 3 crop rows
    const rowStartY = cardY + headerH + 14;
    const rowH = 66;
    const rowGap = 10;

    for (let r = 0; r < GREENMARKET_CROPS.length; r += 1) {
      const cropDef = GREENMARKET_CROPS[r];
      const price = planet
        ? getPlanetCropPrice(planet, cropDef.id)
        : { coin: 0, pct: 0 };
      const isSelected = cropDef.id === entry.cropId;

      const rx = cardX + 14;
      const ry = rowStartY + r * (rowH + rowGap);
      const rw = cardW - 28;

      ctx.save();
      if (isSelected) {
        roundRectPath(ctx, rx, ry, rw, rowH, 14);
        ctx.fillStyle = "#FDFBF0";
        ctx.fill();
        ctx.strokeStyle = "#B3A621";
        ctx.lineWidth = 2.4;
        ctx.stroke();
      } else {
        ctx.globalAlpha = 0.48;
      }

      // Circular soft teal-blue crop backdrop
      const circleR = 23;
      const cx = rx + 34;
      const cy = ry + rowH / 2;
      ctx.beginPath();
      ctx.arc(cx, cy, circleR, 0, Math.PI * 2);
      ctx.fillStyle = "#7BA7B5";
      ctx.fill();

      // Real crop icon
      const cImg = cropImgById.get(cropDef.id);
      drawImageContain(ctx, cImg, cx - 20, cy - 20, 40, 40);

      // Dough coin icon
      const coinSize = 26;
      drawImageContain(ctx, doughImg, rx + 70, cy - coinSize / 2, coinSize, coinSize);

      // Large price number
      const isUp = price.pct >= 0;
      const priceColor = isUp ? "#748E38" : "#D68265";
      ctx.fillStyle = priceColor;
      ctx.font = `700 32px ${FONT_BOLD}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(String(price.coin), rx + 104, cy + 2);

      // Percentage + up/down triangle on right
      const pctText = `${Math.abs(price.pct)}%`;
      ctx.font = `700 20px ${FONT_BOLD}`;
      ctx.textAlign = "right";
      ctx.fillStyle = priceColor;
      const pctRightX = rx + rw - 16;
      ctx.fillText(pctText, pctRightX, cy + 1);

      const pctWidth = ctx.measureText(pctText).width;
      drawTrendTriangle(ctx, pctRightX - pctWidth - 14, cy + 1, 12, isUp, priceColor);

      ctx.restore();
    }

    // Dark bottom footer (countdown + planet code)
    const footerH = 114;
    const footerY = cardY + cardH - footerH;
    roundBottomRectPath(ctx, cardX, footerY, cardW, footerH, 20);
    ctx.fillStyle = "#3A3934";
    ctx.fill();

    // Countdown line
    const countdown = formatCountdownThai(planet?.resetPricesAt ?? dataset.resetPricesAt);
    ctx.fillStyle = "#D4D2C7";
    ctx.font = `400 16px ${FONT_REGULAR}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(`↻  ${countdown}`, cardX + 20, footerY + 28);

    // Code pill container
    const codeBoxX = cardX + 16;
    const codeBoxY = footerY + 52;
    const codeBoxW = cardW - 32;
    const codeBoxH = 44;
    roundRectPath(ctx, codeBoxX, codeBoxY, codeBoxW, codeBoxH, 12);
    ctx.fillStyle = "#201F1C";
    ctx.fill();

    // Planet code text
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `700 20px ${FONT_BOLD}`;
    ctx.textAlign = "left";
    ctx.fillText(planet?.code ?? "ไม่มีข้อมูล", codeBoxX + 16, codeBoxY + codeBoxH / 2 + 1);

    // Gold tag on right matching site look (auto-sized with clean padding)
    const tagLabel = "คัดลอก ▼";
    ctx.font = `700 14px ${FONT_BOLD}`;
    const tagW = Math.ceil(ctx.measureText(tagLabel).width + 20);
    const tagH = 30;
    const tagX = codeBoxX + codeBoxW - tagW - 8;
    const tagY = codeBoxY + (codeBoxH - tagH) / 2;
    roundRectPath(ctx, tagX, tagY, tagW, tagH, 8);
    ctx.fillStyle = "#E8C55A";
    ctx.fill();

    ctx.fillStyle = "#2A2410";
    ctx.textAlign = "center";
    ctx.fillText(tagLabel, tagX + tagW / 2, tagY + tagH / 2 + 1);
  }

  return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
}

/**
 * Renders 6 Glenn's Goods item cards in a 3×2 grid,
 * styled closely after gameta.gg/petit-planet/th/glenns-goods/.
 */
export async function renderGlennGridImage(pageItems, cacheSignature = "") {
  const sig =
    cacheSignature ||
    pageItems.map((it) => `${it.id}:${it.price}:${it.planetCount}:${it.hotCount}`).join(",");
  const cacheKey = `glgrid:${sig}`;
  const hit = getCachedRender(cacheKey);
  if (hit) return hit;

  const cols = 3;
  const rows = Math.max(1, Math.ceil(Math.min(6, pageItems.length) / cols));
  const cardW = 326;
  const cardH = 382;
  const gap = 22;
  const pad = 24;

  const width = pad * 2 + cols * cardW + (cols - 1) * gap; // 1070
  const height = pad * 2 + rows * cardH + (rows - 1) * gap; // 834 for 2 rows

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  // Warm cream backdrop
  ctx.fillStyle = "#F4F2E1";
  ctx.fillRect(0, 0, width, height);

  const [doughImg, ...itemImages] = await Promise.all([
    getCachedImage("ui_dough", `${GAMETA_BASE_URL}/planets/ui/dough.webp`),
    ...pageItems.slice(0, 6).map((item) => getCachedImage(`item_${item.id}`, item.iconUrl)),
  ]);

  if (pageItems.length === 0) {
    ctx.fillStyle = "#5B5748";
    ctx.font = `700 28px ${FONT_BOLD}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ไม่พบสินค้าที่ตรงกับคำค้นหา", width / 2, height / 2);
    return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
  }

  for (let i = 0; i < Math.min(6, pageItems.length); i += 1) {
    const item = pageItems[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (cardW + gap);
    const y = pad + row * (cardH + gap);

    // Card shadow + white rounded card
    ctx.save();
    ctx.shadowColor = "rgba(45, 42, 32, 0.08)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    roundRectPath(ctx, x, y, cardW, cardH, 22);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.restore();

    roundRectPath(ctx, x, y, cardW, cardH, 22);
    ctx.strokeStyle = "#E6E2D1";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Soft cream inner artwork frame
    const artPad = 14;
    const artW = cardW - artPad * 2;
    const artH = 248;
    const artX = x + artPad;
    const artY = y + artPad;
    roundRectPath(ctx, artX, artY, artW, artH, 16);
    ctx.fillStyle = "#F4F1DF";
    ctx.fill();

    // Item artwork
    drawImageContain(ctx, itemImages[i], artX + 22, artY + 18, artW - 44, artH - 36);

    // Subtle index chip (#1..#6) top-left so users match dropdown effortlessly
    const numLabel = `#${i + 1}`;
    roundRectPath(ctx, artX + 10, artY + 10, 40, 28, 10);
    ctx.fillStyle = "rgba(35, 34, 30, 0.78)";
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `700 15px ${FONT_BOLD}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(numLabel, artX + 30, artY + 25);

    // Hot tag top-right if any planet marks it hot
    if (item.hotCount > 0) {
      const hotText = `HOT (${item.hotCount})`;
      ctx.font = `700 13px ${FONT_BOLD}`;
      const hotW = ctx.measureText(hotText).width + 18;
      roundRectPath(ctx, artX + artW - hotW - 10, artY + 10, hotW, 26, 10);
      ctx.fillStyle = "#E05A47";
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.fillText(hotText, artX + artW - hotW / 2 - 10, artY + 24);
    }

    // Bold Thai item name
    const nameY = artY + artH + 28;
    ctx.fillStyle = "#1E1D19";
    ctx.font = `700 22px ${FONT_BOLD}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const fittedName = truncateText(ctx, item.nameTh, cardW - 36);
    ctx.fillText(fittedName, x + 18, nameY);

    // Bottom bar: Dough coin + price on left, "{count} ดาว" dark pill on right
    const bottomY = y + cardH - 34;
    drawImageContain(ctx, doughImg, x + 18, bottomY - 14, 28, 28);

    ctx.fillStyle = "#4B473C";
    ctx.font = `700 22px ${FONT_BOLD}`;
    ctx.textAlign = "left";
    ctx.fillText(item.price.toLocaleString("en-US"), x + 52, bottomY + 1);

    const pillText = `${item.planetCount.toLocaleString("en-US")} ดาว`;
    ctx.font = `700 18px ${FONT_BOLD}`;
    const pillTextW = ctx.measureText(pillText).width;
    const pillW = Math.max(108, pillTextW + 28);
    const pillH = 34;
    const pillX = x + cardW - pillW - 16;
    const pillY = bottomY - pillH / 2;

    roundRectPath(ctx, pillX, pillY, pillW, pillH, 10);
    ctx.fillStyle = "#22221F";
    ctx.fill();

    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "center";
    ctx.fillText(pillText, pillX + pillW / 2, bottomY + 1);
  }

  return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
}

/**
 * Renders a crisp item detail banner when the user selects one of the 6 Glenn's Goods items.
 */
export async function renderGlennItemDetailImage(item, dataset) {
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const cacheKey = `glitem:${minuteBucket}:${item.id}:${item.price}:${item.planetCount}`;
  const hit = getCachedRender(cacheKey);
  if (hit) return hit;

  const width = 940;
  const height = 280;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#F4F2E1";
  ctx.fillRect(0, 0, width, height);

  const [doughImg, itemImg] = await Promise.all([
    getCachedImage("ui_dough", `${GAMETA_BASE_URL}/planets/ui/dough.webp`),
    getCachedImage(`item_${item.id}`, item.iconUrl),
  ]);

  // White card container
  roundRectPath(ctx, 18, 18, width - 36, height - 36, 22);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.strokeStyle = "#E6E2D1";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Left artwork frame
  const artX = 36;
  const artY = 36;
  const artSize = 208;
  roundRectPath(ctx, artX, artY, artSize, artSize, 18);
  ctx.fillStyle = "#F4F1DF";
  ctx.fill();
  drawImageContain(ctx, itemImg, artX + 18, artY + 18, artSize - 36, artSize - 36);

  // Right info block
  const infoX = artX + artSize + 30;
  const maxTextW = width - infoX - 40;

  // Category pill
  const catText = item.kindLabel || "ร้านของเกล็น";
  ctx.font = `700 16px ${FONT_BOLD}`;
  const catW = ctx.measureText(catText).width + 24;
  roundRectPath(ctx, infoX, 44, catW, 30, 15);
  ctx.fillStyle = "#E9E5C9";
  ctx.fill();
  ctx.fillStyle = "#5B552E";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(catText, infoX + catW / 2, 60);

  // Thai Name
  ctx.fillStyle = "#1E1D19";
  ctx.font = `700 34px ${FONT_BOLD}`;
  ctx.textAlign = "left";
  ctx.fillText(truncateText(ctx, item.nameTh, maxTextW), infoX, 108);

  // English subtitle
  if (item.nameEn) {
    ctx.fillStyle = "#76715F";
    ctx.font = `400 20px ${FONT_REGULAR}`;
    ctx.fillText(truncateText(ctx, item.nameEn, maxTextW), infoX, 144);
  }

  // Price + planet count pill
  const rowY = 194;
  drawImageContain(ctx, doughImg, infoX, rowY - 17, 34, 34);
  ctx.fillStyle = "#2E2B22";
  ctx.font = `700 30px ${FONT_BOLD}`;
  ctx.fillText(item.price.toLocaleString("en-US"), infoX + 42, rowY + 1);

  const countText = `มีขาย ${item.planetCount.toLocaleString("en-US")} ดาว`;
  ctx.font = `700 20px ${FONT_BOLD}`;
  const countW = ctx.measureText(countText).width + 32;
  const countX = infoX + 165;
  roundRectPath(ctx, countX, rowY - 20, countW, 40, 12);
  ctx.fillStyle = "#22221F";
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.textAlign = "center";
  ctx.fillText(countText, countX + countW / 2, rowY + 1);

  // Countdown
  ctx.fillStyle = "#6C6755";
  ctx.font = `400 17px ${FONT_REGULAR}`;
  ctx.textAlign = "left";
  ctx.fillText(
    `↻  ${formatGlennCountdownThai(dataset.resetGlennAt)}  •  เลือกรหัสดาวจากเมนูด้านล่างเพื่อคัดลอก`,
    infoX,
    236,
  );

  return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
}

const RARITY_STYLES = {
  gold: { bg: "#FAF0D0", border: "#E0BC4F", pillBg: "#D49B1A", pillFg: "#FFFFFF" },
  purple: { bg: "#F1E8F8", border: "#C4A6DF", pillBg: "#7E57A6", pillFg: "#FFFFFF" },
  blue: { bg: "#E9F3FA", border: "#98C1E0", pillBg: "#3B78A8", pillFg: "#FFFFFF" },
  grey: { bg: "#F4F1DF", border: "#E4E0CA", pillBg: "#6E6A5A", pillFg: "#FFFFFF" },
};

function wrapThaiLines(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      // Single long Thai segment without spaces: split by character
      let part = "";
      for (const ch of word) {
        if (ctx.measureText(part + ch).width > maxWidth && part.length > 0) {
          lines.push(part);
          part = ch;
          if (lines.length >= maxLines) break;
        } else {
          part += ch;
        }
      }
      current = part;
    } else {
      lines.push(current);
      current = word;
    }
    if (lines.length >= maxLines) break;
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (current && lines.length === maxLines) {
    lines[maxLines - 1] = truncateText(ctx, `${lines[maxLines - 1]} ${current}`, maxWidth);
  }
  return lines.slice(0, maxLines);
}

/**
 * Renders 6 Encyclopedia (/ดัชนี) item cards in a 3×2 grid matching Glenn's Goods style.
 */
export async function renderEncyclopediaGridImage(pageItems) {
  const sig = pageItems.map((it) => it.uid).join(",");
  const cacheKey = `wkgrid:${sig}`;
  const hit = getCachedRender(cacheKey);
  if (hit) return hit;

  const cols = 3;
  const rows = Math.max(1, Math.ceil(Math.min(6, pageItems.length) / cols));
  const cardW = 326;
  const cardH = 382;
  const gap = 22;
  const pad = 24;

  const width = pad * 2 + cols * cardW + (cols - 1) * gap; // 1070
  const height = pad * 2 + rows * cardH + (rows - 1) * gap; // 834

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#F4F2E1";
  ctx.fillRect(0, 0, width, height);

  const [doughImg, ...itemImages] = await Promise.all([
    getCachedImage("ui_dough", `${GAMETA_BASE_URL}/planets/ui/dough.webp`),
    ...pageItems.slice(0, 6).map((item) => getCachedImage(`wk_${item.uid}`, item.iconUrl)),
  ]);

  if (pageItems.length === 0) {
    ctx.fillStyle = "#5B5748";
    ctx.font = `700 28px ${FONT_BOLD}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ไม่พบข้อมูลที่ตรงกับคำค้นหา", width / 2, height / 2);
    return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
  }

  for (let i = 0; i < Math.min(6, pageItems.length); i += 1) {
    const entry = pageItems[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (cardW + gap);
    const y = pad + row * (cardH + gap);
    const rStyle = RARITY_STYLES[entry.rarity] ?? RARITY_STYLES.grey;

    // White rounded card with subtle shadow
    ctx.save();
    ctx.shadowColor = "rgba(45, 42, 32, 0.08)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    roundRectPath(ctx, x, y, cardW, cardH, 22);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.restore();

    roundRectPath(ctx, x, y, cardW, cardH, 22);
    ctx.strokeStyle = "#E6E2D1";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Rarity-tinted inner artwork frame
    const artPad = 14;
    const artW = cardW - artPad * 2;
    const artH = 248;
    const artX = x + artPad;
    const artY = y + artPad;
    roundRectPath(ctx, artX, artY, artW, artH, 16);
    ctx.fillStyle = rStyle.bg;
    ctx.fill();
    ctx.strokeStyle = rStyle.border;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    drawImageContain(ctx, itemImages[i], artX + 20, artY + 18, artW - 40, artH - 36);

    // #1..#6 chip top-left
    roundRectPath(ctx, artX + 10, artY + 10, 40, 28, 10);
    ctx.fillStyle = "rgba(35, 34, 30, 0.78)";
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `700 15px ${FONT_BOLD}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`#${i + 1}`, artX + 30, artY + 25);

    // Category / rarity chip top-right
    const chipLabel =
      entry.rarity !== "grey" ? `${entry.catLabel} • ${entry.rarityLabel}` : entry.catLabel;
    ctx.font = `700 13px ${FONT_BOLD}`;
    const chipW = Math.min(artW - 72, ctx.measureText(chipLabel).width + 20);
    roundRectPath(ctx, artX + artW - chipW - 10, artY + 10, chipW, 26, 10);
    ctx.fillStyle = rStyle.pillBg;
    ctx.fill();
    ctx.fillStyle = rStyle.pillFg;
    ctx.textAlign = "center";
    ctx.fillText(
      truncateText(ctx, chipLabel, chipW - 12),
      artX + artW - chipW / 2 - 10,
      artY + 24,
    );

    // Bold Thai name
    const nameY = artY + artH + 28;
    ctx.fillStyle = "#1E1D19";
    ctx.font = `700 21px ${FONT_BOLD}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(truncateText(ctx, entry.nameTh, cardW - 36), x + 18, nameY);

    // Bottom bar: price/label left, dark summary pill right
    const bottomY = y + cardH - 34;
    const pillText = truncateText(ctx, entry.badgeText || entry.subGroup || entry.catLabel, 150);
    ctx.font = `700 15px ${FONT_BOLD}`;
    const pillW = Math.min(182, Math.max(88, ctx.measureText(pillText).width + 24));
    const pillH = 32;
    const pillX = x + cardW - pillW - 16;
    const pillY = bottomY - pillH / 2;

    if (entry.price > 0) {
      drawImageContain(ctx, doughImg, x + 18, bottomY - 13, 26, 26);
      ctx.fillStyle = "#4B473C";
      ctx.font = `700 20px ${FONT_BOLD}`;
      ctx.textAlign = "left";
      ctx.fillText(truncateText(ctx, entry.priceText, pillX - (x + 52) - 8), x + 48, bottomY + 1);
    } else {
      ctx.fillStyle = "#625D4D";
      ctx.font = `700 16px ${FONT_BOLD}`;
      ctx.textAlign = "left";
      ctx.fillText(
        truncateText(ctx, entry.priceText || entry.subGroup, pillX - (x + 18) - 8),
        x + 18,
        bottomY + 1,
      );
    }

    roundRectPath(ctx, pillX, pillY, pillW, pillH, 10);
    ctx.fillStyle = "#22221F";
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `700 15px ${FONT_BOLD}`;
    ctx.textAlign = "center";
    ctx.fillText(truncateText(ctx, pillText, pillW - 14), pillX + pillW / 2, bottomY + 1);
  }

  return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
}

/**
 * Renders a rich visual detail card for any selected Encyclopedia (/ดัชนี) entry.
 */
export async function renderEncyclopediaDetailImage(entry) {
  const cacheKey = `wkdetail:${entry.uid}`;
  const hit = getCachedRender(cacheKey);
  if (hit) return hit;

  const width = 980;
  const height = 404;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#F4F2E1";
  ctx.fillRect(0, 0, width, height);

  const [doughImg, itemImg] = await Promise.all([
    getCachedImage("ui_dough", `${GAMETA_BASE_URL}/planets/ui/dough.webp`),
    getCachedImage(`wk_${entry.uid}`, entry.iconUrl),
  ]);

  const rStyle = RARITY_STYLES[entry.rarity] ?? RARITY_STYLES.grey;

  // Main white card
  roundRectPath(ctx, 18, 18, width - 36, height - 36, 22);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.strokeStyle = "#E6E2D1";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Left artwork frame
  const artX = 38;
  const artY = 38;
  const artW = 266;
  const artH = 266;
  roundRectPath(ctx, artX, artY, artW, artH, 18);
  ctx.fillStyle = rStyle.bg;
  ctx.fill();
  ctx.strokeStyle = rStyle.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  drawImageContain(ctx, itemImg, artX + 22, artY + 22, artW - 44, artH - 44);

  // Rarity pill centered below artwork
  const rarText = `${entry.catLabel} • ${entry.rarityLabel}`;
  ctx.font = `700 16px ${FONT_BOLD}`;
  const rarW = Math.min(artW, Math.max(130, ctx.measureText(rarText).width + 30));
  const rarX = artX + (artW - rarW) / 2;
  const rarY = artY + artH + 16;
  roundRectPath(ctx, rarX, rarY, rarW, 34, 17);
  ctx.fillStyle = rStyle.pillBg;
  ctx.fill();
  ctx.fillStyle = rStyle.pillFg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(truncateText(ctx, rarText, rarW - 16), rarX + rarW / 2, rarY + 18);

  // Right information panel
  const infoX = artX + artW + 32;
  const maxW = width - infoX - 38;

  // Category breadcrumb pill
  const crumbText = `${entry.groupLabel}  •  ${entry.subGroup || entry.catLabel}`;
  ctx.font = `700 15px ${FONT_BOLD}`;
  const crumbW = Math.min(maxW, ctx.measureText(crumbText).width + 26);
  roundRectPath(ctx, infoX, 42, crumbW, 30, 15);
  ctx.fillStyle = "#EAE6CE";
  ctx.fill();
  ctx.fillStyle = "#5B5430";
  ctx.textAlign = "center";
  ctx.fillText(truncateText(ctx, crumbText, crumbW - 16), infoX + crumbW / 2, 58);

  // Bold Thai Title
  ctx.fillStyle = "#1E1D19";
  ctx.font = `700 32px ${FONT_BOLD}`;
  ctx.textAlign = "left";
  ctx.fillText(truncateText(ctx, entry.nameTh, maxW), infoX, 102);

  // English subtitle
  let curY = 136;
  if (entry.nameEn) {
    ctx.fillStyle = "#7D7866";
    ctx.font = `400 19px ${FONT_REGULAR}`;
    ctx.fillText(truncateText(ctx, entry.nameEn, maxW), infoX, curY);
    curY += 26;
  } else {
    curY += 4;
  }

  // Subtle horizontal divider
  ctx.strokeStyle = "#ECE8D8";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(infoX, curY);
  ctx.lineTo(infoX + maxW, curY);
  ctx.stroke();
  curY += 24;

  const drawLabelValue = (label, value, yPos) => {
    ctx.fillStyle = "#7B7562";
    ctx.font = `700 18px ${FONT_BOLD}`;
    ctx.textAlign = "left";
    ctx.fillText(label, infoX, yPos);
    const labelW = ctx.measureText(label).width + 12;
    ctx.fillStyle = "#22201A";
    ctx.font = `700 19px ${FONT_BOLD}`;
    ctx.fillText(truncateText(ctx, value, maxW - labelW), infoX + labelW, yPos);
  };

  const drawPriceRow = (label, textVal, yPos) => {
    ctx.fillStyle = "#7B7562";
    ctx.font = `700 18px ${FONT_BOLD}`;
    ctx.textAlign = "left";
    ctx.fillText(label, infoX, yPos);
    const lw = ctx.measureText(label).width + 10;
    drawImageContain(ctx, doughImg, infoX + lw, yPos - 14, 28, 28);
    ctx.fillStyle = "#22201A";
    ctx.font = `700 22px ${FONT_BOLD}`;
    ctx.fillText(textVal, infoX + lw + 34, yPos + 1);
  };

  const d = entry.details ?? {};

  if (entry.cat === "fish" || entry.cat === "bug" || entry.cat === "shore") {
    drawLabelValue("แหล่งที่พบ:", d.habitat || "-", curY);
    curY += 36;
    drawLabelValue("ช่วงเวลา:", d.time || "ทั้งวัน", curY);
    curY += 40;

    // 4 Season pills
    ctx.fillStyle = "#7B7562";
    ctx.font = `700 18px ${FONT_BOLD}`;
    ctx.textAlign = "left";
    ctx.fillText("ฤดูกาล:", infoX, curY);
    let sx = infoX + ctx.measureText("ฤดูกาล:").width + 14;
    for (const s of d.seasons ?? []) {
      ctx.font = `700 15px ${FONT_BOLD}`;
      const sw = ctx.measureText(s.name).width + 24;
      roundRectPath(ctx, sx, curY - 15, sw, 30, 10);
      ctx.fillStyle = s.active ? "#6E8E36" : "#EEEBD9";
      ctx.fill();
      ctx.fillStyle = s.active ? "#FFFFFF" : "#A09B88";
      ctx.textAlign = "center";
      ctx.fillText(s.name, sx + sw / 2, curY + 1);
      sx += sw + 8;
    }
    curY += 44;
    if (d.price > 0) drawPriceRow("ราคาขาย:", `${d.price.toLocaleString("en-US")} เงินโด`, curY);
  } else if (entry.cat === "crops") {
    drawLabelValue("เก็บเกี่ยวได้:", `${d.harvests ?? 1} ครั้ง`, curY);
    curY += 38;
    drawLabelValue("เลเวลที่ปลดล็อก:", d.level > 0 ? `เลเวล ${d.level}` : "เริ่มต้น", curY);
    curY += 42;
    drawPriceRow(
      "ราคาขาย:",
      d.topPrice ? `${d.plainPrice} – สูงสุด ${d.topPrice} เงินโด` : `${d.plainPrice} เงินโด`,
      curY,
    );
  } else if (entry.cat === "flowers") {
    drawLabelValue("สายพันธุ์:", d.species || "-", curY);
    curY += 38;
    if (d.sell > 0) {
      drawPriceRow("ราคาขาย:", `${d.sell} เงินโด`, curY);
      curY += 40;
    }
    if (Array.isArray(d.dye) && d.dye.length > 0) {
      ctx.fillStyle = "#7B7562";
      ctx.font = `700 18px ${FONT_BOLD}`;
      ctx.textAlign = "left";
      ctx.fillText("ย้อมผม:", infoX, curY);
      let dx = infoX + ctx.measureText("ย้อมผม:").width + 14;
      for (const dye of d.dye.slice(0, 4)) {
        ctx.beginPath();
        ctx.arc(dx + 9, curY, 9, 0, Math.PI * 2);
        ctx.fillStyle = dye.dot || "#CCCCCC";
        ctx.fill();
        ctx.strokeStyle = "#B8B3A0";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = "#22201A";
        ctx.font = `700 17px ${FONT_BOLD}`;
        ctx.textAlign = "left";
        ctx.fillText(dye.name, dx + 24, curY + 1);
        dx += 24 + ctx.measureText(dye.name).width + 16;
      }
      curY += 38;
    }
    if (d.need > 0) drawLabelValue("จำนวนที่ใช้ย้อม:", `${d.need} ดอก`, curY);
  } else if (entry.cat === "recipes") {
    drawLabelValue("ภาชนะปรุง:", `${d.cookware || "-"}  •  ${d.dishType || "-"}`, curY);
    curY += 36;
    const ingText = (d.ings ?? []).map((ig) => `${ig.name} ×${ig.n}`).join("   •   ") || "-";
    ctx.fillStyle = "#7B7562";
    ctx.font = `700 18px ${FONT_BOLD}`;
    ctx.textAlign = "left";
    ctx.fillText("วัตถุดิบ:", infoX, curY);
    curY += 28;
    ctx.fillStyle = "#22201A";
    ctx.font = `700 18px ${FONT_BOLD}`;
    for (const line of wrapThaiLines(ctx, ingText, maxW, 3)) {
      ctx.fillText(line, infoX, curY);
      curY += 28;
    }
    if (d.fx) {
      curY += 6;
      drawLabelValue("เอฟเฟกต์:", String(d.fx), curY);
    }
  } else if (entry.cat === "furniture") {
    drawLabelValue("ประเภท:", d.kind || "-", curY);
    curY += 38;
    drawLabelValue("วิธีได้รับ:", d.how || "-", curY);
    curY += 40;
    if (d.price > 0) {
      drawPriceRow("ราคา:", `${d.price.toLocaleString("en-US")} เงินโด`, curY);
      curY += 40;
    }
    if (Array.isArray(d.colors) && d.colors.length > 0) {
      drawLabelValue("โทนสี:", d.colors.join(", "), curY);
    }
  } else if (entry.cat === "clothes") {
    drawLabelValue("ตำแหน่ง:", `${d.slot || "-"}  •  สไตล์: ${d.style || "-"}`, curY);
    curY += 38;
    if (d.look && d.look !== "-") {
      drawLabelValue("ลักษณะ:", d.look, curY);
      curY += 38;
    }
    drawLabelValue("แหล่งที่หาได้:", d.shop || "-", curY);
    curY += 38;
    if (d.price) {
      drawLabelValue("ราคา:", `${d.price} ${d.currency || ""}`.trim(), curY);
    }
  } else if (entry.cat === "outfits") {
    drawLabelValue("แหล่งที่หาได้:", d.source || "-", curY);
    curY += 36;
    drawLabelValue(
      "จำนวนในชุด:",
      `${d.piecesCount || 0} ชิ้น${d.ends ? `  (ถึง ${d.ends})` : ""}`,
      curY,
    );
    curY += 34;
    if (Array.isArray(d.pieces) && d.pieces.length > 0) {
      ctx.fillStyle = "#7B7562";
      ctx.font = `700 17px ${FONT_BOLD}`;
      ctx.fillText("ชิ้นส่วนในชุด:", infoX, curY);
      curY += 26;
      ctx.fillStyle = "#22201A";
      ctx.font = `400 17px ${FONT_REGULAR}`;
      for (const line of wrapThaiLines(ctx, d.pieces.join(" • "), maxW, 3)) {
        ctx.fillText(line, infoX, curY);
        curY += 25;
      }
    }
  } else if (entry.cat === "materials") {
    drawLabelValue("แหล่งที่หาได้:", (d.where ?? ["-"]).join(", "), curY);
    curY += 36;
    if (d.sell > 0) {
      drawPriceRow("ราคาขาย:", `${d.sell} เงินโด`, curY);
      curY += 36;
    }
    if (d.desc) {
      ctx.fillStyle = "#4A463B";
      ctx.font = `400 17px ${FONT_REGULAR}`;
      for (const line of wrapThaiLines(ctx, d.desc, maxW, 3)) {
        ctx.fillText(line, infoX, curY);
        curY += 25;
      }
    }
  }

  return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
}
