import { createCanvas } from "@napi-rs/canvas";

import {
  GAMETA_BASE_URL,
  TIME_ICON_PATHS,
  WIKI_GROUPS,
  wikiAssetUrl,
} from "../constants.mjs";
import {
  FONT_BOLD,
  FONT_REGULAR,
  drawImageContain,
  getCachedImage,
  getCachedRender,
  roundRectPath,
  setCachedRender,
  truncateText,
} from "./cardRenderer.mjs";

const RARITY_STYLES = {
  gold: { bg: "#FAF0D0", border: "#E0BC4F", pillBg: "#D49B1A", pillFg: "#FFFFFF" },
  purple: { bg: "#F1E8F8", border: "#C4A6DF", pillBg: "#7E57A6", pillFg: "#FFFFFF" },
  blue: { bg: "#E9F3FA", border: "#98C1E0", pillBg: "#3B78A8", pillFg: "#FFFFFF" },
  grey: { bg: "#F4F1DF", border: "#E4E0CA", pillBg: "#6E6A5A", pillFg: "#FFFFFF" },
};

const TIME_BADGE_STYLES = {
  day: { bg: "#F0C865", fg: "#2E2818", border: "#DFB247" },     // Warm sunlit gold (sun icon pops!)
  night: { bg: "#C6D5F7", fg: "#1D2747", border: "#9FB6EB" },   // Cool moonlit periwinkle (dark moon icon pops!)
  all: { bg: "#49473D", fg: "#FFFFFF", border: "#3A3830" },     // Clean charcoal-olive (gold 24h icon pops!)
  inactive: { bg: "#E1DCC4", fg: "#8C866F", border: "#D5CFB5" },
};

function wrapThaiText(ctx, text, maxWidth, maxLines = 4) {
  const cleaned = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];

  const tokens = cleaned.split(" ");
  const lines = [];
  let current = "";

  const pushCharSplit = (segment) => {
    let chunk = "";
    for (const ch of segment) {
      if (ctx.measureText(chunk + ch).width > maxWidth && chunk.length > 0) {
        lines.push(chunk);
        chunk = ch;
        if (lines.length >= maxLines) return "";
      } else {
        chunk += ch;
      }
    }
    return chunk;
  };

  for (const token of tokens) {
    if (lines.length >= maxLines) break;
    const candidate = current ? `${current} ${token}` : token;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      current = pushCharSplit(token);
    } else {
      lines.push(current);
      if (lines.length >= maxLines) {
        current = "";
        break;
      }
      if (ctx.measureText(token).width <= maxWidth) {
        current = token;
      } else {
        current = pushCharSplit(token);
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

async function loadSharedWikiIcons() {
  const [doughImg, timeAllImg, timeDayImg, timeNightImg] = await Promise.all([
    getCachedImage("ui_dough", `${GAMETA_BASE_URL}/planets/ui/dough.webp`),
    getCachedImage("time_all", wikiAssetUrl(TIME_ICON_PATHS.all)),
    getCachedImage("time_day", wikiAssetUrl(TIME_ICON_PATHS.day)),
    getCachedImage("time_night", wikiAssetUrl(TIME_ICON_PATHS.night)),
  ]);
  return { doughImg, timeAllImg, timeDayImg, timeNightImg };
}

function drawHighlightedTimePill(ctx, { x, y, w, h, label, iconImg, styleKey }) {
  const st = TIME_BADGE_STYLES[styleKey] ?? TIME_BADGE_STYLES.all;
  roundRectPath(ctx, x, y, w, h, 11);
  ctx.fillStyle = st.bg;
  ctx.fill();
  ctx.strokeStyle = st.border;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const iconSize = Math.min(20, h - 10);
  ctx.font = `700 ${h >= 34 ? 16 : 14}px ${FONT_BOLD}`;
  const textW = ctx.measureText(label).width;
  const gap = iconImg ? 6 : 0;
  const totalW = (iconImg ? iconSize : 0) + gap + textW;
  const startX = x + (w - totalW) / 2;
  const midY = y + h / 2;

  if (iconImg) {
    ctx.save();
    if (styleKey === "inactive") ctx.globalAlpha = 0.45;
    drawImageContain(ctx, iconImg, startX, midY - iconSize / 2, iconSize, iconSize);
    ctx.restore();
  }

  ctx.fillStyle = st.fg;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(label, startX + (iconImg ? iconSize + gap : 0), midY + 1);
}

/**
 * Embed 1 Home Screen Banner for /ดัชนี:
 * Matches the user's screenshot showing the 6 Main Omni-Journal Categories cleanly!
 */
export async function renderWikiHomeImage(wikiDataset) {
  const cacheKey = `wkhome:${wikiDataset.entries.length}`;
  const hit = getCachedRender(cacheKey);
  if (hit) return hit;

  const cols = 3;
  const rows = 2;
  const tileW = 330;
  const tileH = 148;
  const gap = 20;
  const padX = 28;
  const topY = 92;
  const width = padX * 2 + cols * tileW + (cols - 1) * gap; // 1086
  const height = topY + rows * tileH + gap + 28; // 436

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  // Warm cream background matching gameta.gg
  ctx.fillStyle = "#F4F2E1";
  ctx.fillRect(0, 0, width, height);

  const [bookImg, ...groupImgs] = await Promise.all([
    getCachedImage("ui_omni_book", `${GAMETA_BASE_URL}/ui/omni_book.webp`),
    ...WIKI_GROUPS.map((g) => getCachedImage(`grp_${g.id}`, wikiAssetUrl(g.iconPath))),
  ]);

  // Top Header
  drawImageContain(ctx, bookImg, padX, 24, 46, 46);
  ctx.fillStyle = "#2A2720";
  ctx.font = `700 30px ${FONT_BOLD}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("ดัชนีบันทึกโอมนิ Petit Planet", padX + 58, 42);

  ctx.fillStyle = "#76705C";
  ctx.font = `400 17px ${FONT_REGULAR}`;
  ctx.fillText(
    `เลือกหมวดหมู่จากปุ่มด้านล่างเพื่อดูข้อมูลทั้งหมด (${wikiDataset.entries.length.toLocaleString("en-US")} รายการ)`,
    padX + 58,
    70,
  );

  // 6 Main Category Cards (3×2)
  for (let i = 0; i < WIKI_GROUPS.length; i += 1) {
    const grp = WIKI_GROUPS[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = padX + col * (tileW + gap);
    const y = topY + row * (tileH + gap);
    const count = wikiDataset.groupCounts?.[grp.id] ?? 0;

    // White rounded tile
    ctx.save();
    ctx.shadowColor = "rgba(45, 42, 32, 0.07)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    roundRectPath(ctx, x, y, tileW, tileH, 20);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.restore();

    roundRectPath(ctx, x, y, tileW, tileH, 20);
    ctx.strokeStyle = "#E5E0CC";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Dark-olive rounded icon badge (matching gameta.gg header screenshot!)
    const iconBoxSize = 64;
    const iconX = x + 20;
    const iconY = y + 22;
    roundRectPath(ctx, iconX, iconY, iconBoxSize, iconBoxSize, 18);
    ctx.fillStyle = "#4F4B40";
    ctx.fill();
    drawImageContain(ctx, groupImgs[i], iconX + 10, iconY + 10, iconBoxSize - 20, iconBoxSize - 20);

    // Group Title
    ctx.fillStyle = "#1E1D19";
    ctx.font = `700 24px ${FONT_BOLD}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(grp.label, iconX + iconBoxSize + 16, y + 44);

    // Count pill
    const countLabel = `${count.toLocaleString("en-US")} รายการ`;
    ctx.font = `700 14px ${FONT_BOLD}`;
    const pillW = ctx.measureText(countLabel).width + 20;
    roundRectPath(ctx, iconX + iconBoxSize + 16, y + 64, pillW, 24, 10);
    ctx.fillStyle = "#EFEBD5";
    ctx.fill();
    ctx.fillStyle = "#5F593D";
    ctx.textAlign = "center";
    ctx.fillText(countLabel, iconX + iconBoxSize + 16 + pillW / 2, y + 77);

    // Dotted separator matching screenshot
    ctx.save();
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = "#D8D3BC";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 20, y + 104);
    ctx.lineTo(x + tileW - 20, y + 104);
    ctx.stroke();
    ctx.restore();

    // Subcategories text
    ctx.fillStyle = "#6C6755";
    ctx.font = `400 16px ${FONT_REGULAR}`;
    ctx.textAlign = "left";
    ctx.fillText(truncateText(ctx, grp.subtitle, tileW - 40), x + 20, y + 126);
  }

  return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
}

/**
 * 6-Card Grid Image for /ดัชนี (3×2) — features highlighted Day / Night / All-Day badges
 * with authentic gameta.gg icons!
 */
export async function renderWikiGridImage(pageItems) {
  const sig = pageItems.map((it) => it.uid).join(",");
  const cacheKey = `wkgrid2:${sig}`;
  const hit = getCachedRender(cacheKey);
  if (hit) return hit;

  const cols = 3;
  const rows = Math.max(1, Math.ceil(Math.min(6, pageItems.length) / cols));
  const cardW = 326;
  const cardH = 384;
  const gap = 22;
  const pad = 24;

  const width = pad * 2 + cols * cardW + (cols - 1) * gap; // 1070
  const height = pad * 2 + rows * cardH + (rows - 1) * gap; // 838

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#F4F2E1";
  ctx.fillRect(0, 0, width, height);

  const [{ doughImg, timeAllImg, timeDayImg, timeNightImg }, ...itemImages] = await Promise.all([
    loadSharedWikiIcons(),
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

    // White rounded card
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

    // Rarity-tinted artwork box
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

    // Bottom bar
    const bottomY = y + cardH - 34;
    const isFauna = entry.cat === "fish" || entry.cat === "bug" || entry.cat === "shore";

    if (isFauna) {
      // Price on left + highlighted Day/Night/All-Day badge with web icon on right!
      if (entry.price > 0) {
        drawImageContain(ctx, doughImg, x + 18, bottomY - 13, 26, 26);
        ctx.fillStyle = "#4B473C";
        ctx.font = `700 20px ${FONT_BOLD}`;
        ctx.textAlign = "left";
        ctx.fillText(entry.priceText, x + 48, bottomY + 1);
      }

      const tk = entry.timeKey || "all";
      const tImg = tk === "day" ? timeDayImg : tk === "night" ? timeNightImg : timeAllImg;
      const tLabel = entry.timeLabel || "ทั้งวัน";
      ctx.font = `700 14px ${FONT_BOLD}`;
      const pillW = Math.max(108, ctx.measureText(tLabel).width + 46);
      drawHighlightedTimePill(ctx, {
        x: x + cardW - pillW - 16,
        y: bottomY - 16,
        w: pillW,
        h: 32,
        label: tLabel,
        iconImg: tImg,
        styleKey: tk,
      });
    } else {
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
  }

  return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
}

function drawSectionBandHeader(ctx, { x, y, w, itemImg, title, pageBadge }) {
  // Olive-cream band header matching gameta.gg
  roundRectPath(ctx, x, y, w, 58, 16);
  ctx.fillStyle = "#F0ECDA";
  ctx.fill();

  // Small rounded face icon on left
  roundRectPath(ctx, x + 12, y + 9, 40, 40, 12);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  drawImageContain(ctx, itemImg, x + 16, y + 13, 32, 32);

  // Page badge on right
  ctx.font = `700 14px ${FONT_BOLD}`;
  const badgeW = ctx.measureText(pageBadge).width + 22;
  const badgeX = x + w - badgeW - 14;
  roundRectPath(ctx, badgeX, y + 15, badgeW, 28, 12);
  ctx.fillStyle = "#4F4B40";
  ctx.fill();
  ctx.fillStyle = "#F9F4DC";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pageBadge, badgeX + badgeW / 2, y + 30);

  // Section Title
  ctx.fillStyle = "#2A271F";
  ctx.font = `700 23px ${FONT_BOLD}`;
  ctx.textAlign = "left";
  ctx.fillText(truncateText(ctx, title, badgeX - (x + 64) - 12), x + 64, y + 30);
}

/**
 * Multi-page visual Detail Card renderer for /ดัชนี:
 * Renders EVERY section scraped from gameta.gg (Hero + 4 seasons + Day/Night highlighted pills,
 * ที่อยู่และราคา, ภารกิจแกลลอรีโอมนิ, Tables, Lore/วิธีได้รับ/ชิ้นส่วนชุด) cleanly!
 */
export async function renderWikiDetailPageImage(entry, detailDoc, pageIndex = 0) {
  const pages = detailDoc?.pages ?? [];
  const safeIdx = Math.min(Math.max(0, pageIndex), Math.max(0, pages.length - 1));
  const page = pages[safeIdx];
  const cacheKey = `wkdpg:${entry.uid}:${safeIdx}:${pages.length}`;
  const hit = getCachedRender(cacheKey);
  if (hit) return hit;

  const [{ doughImg, timeAllImg, timeDayImg, timeNightImg }, itemImg] = await Promise.all([
    loadSharedWikiIcons(),
    getCachedImage(`wk_${entry.uid}`, entry.iconUrl),
  ]);

  const width = 1020;
  const rStyle = RARITY_STYLES[entry.rarity] ?? RARITY_STYLES.grey;
  const pageBadge = `หน้า ${safeIdx + 1}/${Math.max(1, pages.length)}`;

  // ── PAGE KIND 1: HERO (Overview + Seasons + Highlighted Day/Night + Intro/Lore) ──
  if (!page || page.kind === "hero") {
    const isFauna = entry.cat === "fish" || entry.cat === "bug" || entry.cat === "shore";
    const height = isFauna ? 454 : 424;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#F4F2E1";
    ctx.fillRect(0, 0, width, height);

    roundRectPath(ctx, 18, 18, width - 36, height - 36, 22);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = "#E6E2D1";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Left Column: Artwork + (Seasons + Day/Night for Fauna) or Rarity Badge
    const artX = 38;
    const artY = 38;
    const artW = 284;
    const artH = isFauna ? 268 : 284;

    roundRectPath(ctx, artX, artY, artW, artH, 18);
    ctx.fillStyle = rStyle.bg;
    ctx.fill();
    ctx.strokeStyle = rStyle.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    drawImageContain(ctx, itemImg, artX + 22, artY + 22, artW - 44, artH - 44);

    // Rarity chip inside artwork top-right
    const rarChip = entry.rarityLabel;
    ctx.font = `700 14px ${FONT_BOLD}`;
    const rcW = ctx.measureText(rarChip).width + 22;
    roundRectPath(ctx, artX + artW - rcW - 12, artY + 12, rcW, 28, 12);
    ctx.fillStyle = rStyle.pillBg;
    ctx.fill();
    ctx.fillStyle = rStyle.pillFg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(rarChip, artX + artW - rcW / 2 - 12, artY + 27);

    if (isFauna) {
      // 4 Season Pills directly below artwork (exact gameta.gg .sgrid layout!)
      const seasons = entry.details?.seasons ?? [];
      const sGap = 6;
      const sW = (artW - sGap * 3) / 4;
      const sY = artY + artH + 12;
      for (let i = 0; i < Math.min(4, seasons.length); i += 1) {
        const s = seasons[i];
        const sx = artX + i * (sW + sGap);
        roundRectPath(ctx, sx, sY, sW, 34, 11);
        ctx.fillStyle = s.active ? "#6E9E58" : "#DFDAC0";
        ctx.fill();
        ctx.fillStyle = s.active ? "#FFFFFF" : "#8A846C";
        ctx.font = `700 13px ${FONT_BOLD}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(s.name, sx + sW / 2, sY + 18);
      }

      // Day & Night Highlight Pills directly below seasons (exact gameta.gg .dn layout!)
      const dayOn =
        page?.dayActive !== null && page?.dayActive !== undefined
          ? page.dayActive
          : entry.timeKey === "all" || entry.timeKey === "day";
      const nightOn =
        page?.nightActive !== null && page?.nightActive !== undefined
          ? page.nightActive
          : entry.timeKey === "all" || entry.timeKey === "night";

      const dnGap = 8;
      const dnW = (artW - dnGap) / 2;
      const dnY = sY + 44;

      drawHighlightedTimePill(ctx, {
        x: artX,
        y: dnY,
        w: dnW,
        h: 40,
        label: "กลางวัน",
        iconImg: timeDayImg,
        styleKey: dayOn ? "day" : "inactive",
      });
      drawHighlightedTimePill(ctx, {
        x: artX + dnW + dnGap,
        y: dnY,
        w: dnW,
        h: 40,
        label: "กลางคืน",
        iconImg: timeNightImg,
        styleKey: nightOn ? "night" : "inactive",
      });
    } else {
      // Non-fauna pill below artwork
      const subBadge = `${entry.catLabel} • ${entry.rarityLabel}`;
      ctx.font = `700 16px ${FONT_BOLD}`;
      const sbW = Math.min(artW, Math.max(150, ctx.measureText(subBadge).width + 32));
      roundRectPath(ctx, artX + (artW - sbW) / 2, artY + artH + 16, sbW, 36, 14);
      ctx.fillStyle = rStyle.pillBg;
      ctx.fill();
      ctx.fillStyle = rStyle.pillFg;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(truncateText(ctx, subBadge, sbW - 16), artX + artW / 2, artY + artH + 35);
    }

    // Right Column: Header + Quick Facts + Web Description/Lore
    const infoX = artX + artW + 32;
    const maxW = width - infoX - 38;

    // Breadcrumb + Page indicator
    const crumbText = `${entry.groupLabel}  •  ${entry.subGroup || entry.catLabel}`;
    ctx.font = `700 15px ${FONT_BOLD}`;
    const crumbW = Math.min(maxW - 110, ctx.measureText(crumbText).width + 24);
    roundRectPath(ctx, infoX, 40, crumbW, 30, 14);
    ctx.fillStyle = "#EAE6CE";
    ctx.fill();
    ctx.fillStyle = "#5B5430";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(truncateText(ctx, crumbText, crumbW - 16), infoX + crumbW / 2, 56);

    ctx.font = `700 14px ${FONT_BOLD}`;
    const pbW = ctx.measureText(pageBadge).width + 22;
    roundRectPath(ctx, width - 38 - pbW, 40, pbW, 30, 12);
    ctx.fillStyle = "#4F4B40";
    ctx.fill();
    ctx.fillStyle = "#F9F4DC";
    ctx.textAlign = "center";
    ctx.fillText(pageBadge, width - 38 - pbW / 2, 56);

    // Bold Thai Title
    ctx.fillStyle = "#1E1D19";
    ctx.font = `700 32px ${FONT_BOLD}`;
    ctx.textAlign = "left";
    ctx.fillText(truncateText(ctx, entry.nameTh, maxW), infoX, 100);

    let curY = 132;
    if (entry.nameEn) {
      ctx.fillStyle = "#7D7866";
      ctx.font = `400 18px ${FONT_REGULAR}`;
      ctx.fillText(truncateText(ctx, entry.nameEn, maxW), infoX, curY);
      curY += 24;
    }

    // Price / quick summary chip bar
    if (entry.price > 0) {
      drawImageContain(ctx, doughImg, infoX, curY, 26, 26);
      ctx.fillStyle = "#2E2B22";
      ctx.font = `700 22px ${FONT_BOLD}`;
      ctx.fillText(`${entry.priceText} เงินโด`, infoX + 34, curY + 14);
      curY += 38;
    } else {
      curY += 8;
    }

    // Divider
    ctx.strokeStyle = "#ECE8D8";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(infoX, curY);
    ctx.lineTo(infoX + maxW, curY);
    ctx.stroke();
    curY += 20;

    // Web paragraphs (description + lore + sparkle quote)
    const paras = page?.paragraphs?.length > 0
      ? page.paragraphs
      : entry.details?.desc
        ? [entry.details.desc]
        : [];

    const maxBottom = pages.length > 1 ? height - 76 : height - 46;
    if (paras.length > 0) {
      for (let pIdx = 0; pIdx < paras.length && curY < maxBottom - 20; pIdx += 1) {
        const isFirst = pIdx === 0;
        ctx.fillStyle = isFirst ? "#2A2720" : "#5F5A4A";
        ctx.font = `${isFirst ? "400 18px" : "400 16px"} ${FONT_REGULAR}`;
        const maxLinesForPara = isFirst ? 4 : 3;
        const lines = wrapThaiText(ctx, paras[pIdx], maxW, maxLinesForPara);
        for (const line of lines) {
          if (curY > maxBottom) break;
          ctx.fillText(line, infoX, curY);
          curY += isFirst ? 26 : 23;
        }
        curY += 8;
      }
    }

    // Extra inline hero facts if space remains
    if (Array.isArray(page?.facts) && page.facts.length > 0 && curY < maxBottom - 26) {
      for (const f of page.facts) {
        if (curY > maxBottom) break;
        ctx.fillStyle = "#7A7460";
        ctx.font = `700 16px ${FONT_BOLD}`;
        ctx.fillText(`${f.k}:`, infoX, curY);
        const kw = ctx.measureText(`${f.k}:`).width + 10;
        ctx.fillStyle = "#22201A";
        ctx.font = `700 16px ${FONT_BOLD}`;
        ctx.fillText(truncateText(ctx, f.v, maxW - kw), infoX + kw, curY);
        curY += 26;
      }
    }

    // Subtle footer hint if multiple detail pages exist
    if (pages.length > 1) {
      const nextTitles = pages
        .slice(1)
        .map((p) => p.tabTitle)
        .join(" • ");
      ctx.fillStyle = "#8C866F";
      ctx.font = `400 15px ${FONT_REGULAR}`;
      ctx.fillText(
        truncateText(ctx, `กดปุ่มซ้าย/ขวาเพื่อดู: ${nextTitles}`, maxW),
        infoX,
        height - 34,
      );
    }

    return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
  }

  // ── PAGE KIND 2: FACTS (.frow — ที่อยู่และราคา, วิธีปลูก ฯลฯ) ──
  if (page.kind === "facts") {
    const rows = page.rows ?? [];
    const rowH = 44;
    const height = Math.max(360, 128 + rows.length * rowH + 28);
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#F4F2E1";
    ctx.fillRect(0, 0, width, height);

    roundRectPath(ctx, 18, 18, width - 36, height - 36, 22);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = "#E6E2D1";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    drawSectionBandHeader(ctx, {
      x: 34,
      y: 34,
      w: width - 68,
      itemImg,
      title: page.title,
      pageBadge,
    });

    const startX = 44;
    const endX = width - 44;
    let y = 112;

    for (let i = 0; i < rows.length; i += 1) {
      const { k, v } = rows[i];

      // Key label left
      ctx.fillStyle = "#7A7460";
      ctx.font = `700 18px ${FONT_BOLD}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(k, startX, y + rowH / 2);

      const valX = startX + 230;
      const maxValW = endX - valX;

      // Special styling for Time row (highlighted Day/Night/All-Day badge + web icon!)
      if (k.includes("เวลา") && (v.includes("กลางวัน") || v.includes("กลางคืน") || v.includes("ทั้งวัน"))) {
        const tk = v.includes("กลางวัน") ? "day" : v.includes("กลางคืน") ? "night" : "all";
        const tImg = tk === "day" ? timeDayImg : tk === "night" ? timeNightImg : timeAllImg;
        ctx.font = `700 15px ${FONT_BOLD}`;
        const pw = Math.max(110, ctx.measureText(v).width + 48);
        drawHighlightedTimePill(ctx, {
          x: valX,
          y: y + (rowH - 32) / 2,
          w: pw,
          h: 32,
          label: v,
          iconImg: tImg,
          styleKey: tk,
        });
      } else if (k.includes("ราคา") && /\d/.test(v)) {
        drawImageContain(ctx, doughImg, valX, y + (rowH - 24) / 2, 24, 24);
        ctx.fillStyle = "#22201A";
        ctx.font = `700 20px ${FONT_BOLD}`;
        ctx.fillText(truncateText(ctx, v, maxValW - 32), valX + 32, y + rowH / 2);
      } else {
        ctx.fillStyle = "#22201A";
        ctx.font = `700 19px ${FONT_BOLD}`;
        ctx.fillText(truncateText(ctx, v, maxValW), valX, y + rowH / 2);
      }

      // Dotted divider matching gameta.gg .frow
      if (i < rows.length - 1) {
        ctx.save();
        ctx.setLineDash([3, 5]);
        ctx.strokeStyle = "#CFCAB0";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(startX, y + rowH);
        ctx.lineTo(endX, y + rowH);
        ctx.stroke();
        ctx.restore();
      }
      y += rowH;
    }

    return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
  }

  // ── PAGE KIND 3: OMNI-GALLERY TASKS (.tkrow — ภารกิจแกลลอรีโอมนิ) ──
  if (page.kind === "tasks") {
    const tasks = page.tasks ?? [];
    const rowH = 66;
    const gap = 12;
    const height = Math.max(320, 126 + tasks.length * (rowH + gap) + 30);
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#F4F2E1";
    ctx.fillRect(0, 0, width, height);

    roundRectPath(ctx, 18, 18, width - 36, height - 36, 22);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = "#E6E2D1";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    drawSectionBandHeader(ctx, {
      x: 34,
      y: 34,
      w: width - 68,
      itemImg,
      title: page.title,
      pageBadge,
    });

    let y = 114;
    for (const t of tasks) {
      const bx = 38;
      const bw = width - 76;
      // Exact gameta.gg .tkrow pill (#E5E0C2)
      roundRectPath(ctx, bx, y, bw, rowH, 18);
      ctx.fillStyle = "#EAE5C8";
      ctx.fill();

      // Circular dark badge (#4F4B40)
      const cx = bx + 34;
      const cy = y + rowH / 2;
      ctx.beginPath();
      ctx.arc(cx, cy, 18, 0, Math.PI * 2);
      ctx.fillStyle = "#4F4B40";
      ctx.fill();

      ctx.fillStyle = "#F9F4DC";
      ctx.font = `700 18px ${FONT_BOLD}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(t.num), cx, cy + 1);

      // Quest text
      ctx.fillStyle = "#26231B";
      ctx.font = `700 20px ${FONT_BOLD}`;
      ctx.textAlign = "left";
      ctx.fillText(truncateText(ctx, t.text, bw - 84), bx + 68, cy + 1);

      y += rowH + gap;
    }

    return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
  }

  // ── PAGE KIND 4: TABLE (<table> — ผลผลิตและราคา, สีดอกไม้, คุณภาพอาหาร) ──
  if (page.kind === "table") {
    const headers = page.headers ?? [];
    const rows = (page.rows ?? []).slice(0, 8);
    const colCount = Math.max(headers.length, rows[0]?.length ?? 1);
    const rowH = 44;
    const height = Math.max(360, 152 + rows.length * rowH + 34);

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#F4F2E1";
    ctx.fillRect(0, 0, width, height);

    roundRectPath(ctx, 18, 18, width - 36, height - 36, 22);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = "#E6E2D1";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    drawSectionBandHeader(ctx, {
      x: 34,
      y: 34,
      w: width - 68,
      itemImg,
      title: page.title,
      pageBadge,
    });

    const tableX = 36;
    const tableW = width - 72;
    const colW = tableW / colCount;
    let y = 108;

    // Header bar
    if (headers.length > 0) {
      roundRectPath(ctx, tableX, y, tableW, 38, 10);
      ctx.fillStyle = "#4F4B40";
      ctx.fill();
      ctx.fillStyle = "#F9F4DC";
      ctx.font = `700 16px ${FONT_BOLD}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      for (let c = 0; c < headers.length; c += 1) {
        ctx.fillText(truncateText(ctx, headers[c], colW - 18), tableX + c * colW + 12, y + 20);
      }
      y += 44;
    }

    for (let r = 0; r < rows.length; r += 1) {
      if (r % 2 === 1) {
        roundRectPath(ctx, tableX, y, tableW, rowH, 8);
        ctx.fillStyle = "#F7F4E6";
        ctx.fill();
      }
      ctx.fillStyle = "#24211A";
      ctx.font = `400 16px ${FONT_REGULAR}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      for (let c = 0; c < colCount; c += 1) {
        const cell = rows[r][c] ?? "";
        ctx.fillText(truncateText(ctx, cell, colW - 16), tableX + c * colW + 12, y + rowH / 2);
      }
      y += rowH;
    }

    return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
  }

  // ── PAGE KIND 5: TEXT / LISTS (ชิ้นส่วนชุด, วิธีได้รับ, เรื่องราว ฯลฯ) ──
  const paragraphs = page.paragraphs ?? [];
  const tempCanvas = createCanvas(width, 600);
  const tctx = tempCanvas.getContext("2d");
  const textMaxW = width - 92;

  const renderedBlocks = [];
  let totalTextH = 0;
  for (const para of paragraphs.slice(0, 7)) {
    tctx.font = `400 18px ${FONT_REGULAR}`;
    const lines = wrapThaiText(tctx, para, textMaxW, 4);
    if (lines.length > 0) {
      renderedBlocks.push(lines);
      totalTextH += lines.length * 27 + 16;
    }
  }

  const height = Math.max(340, Math.min(680, 128 + totalTextH + 26));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#F4F2E1";
  ctx.fillRect(0, 0, width, height);

  roundRectPath(ctx, 18, 18, width - 36, height - 36, 22);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.strokeStyle = "#E6E2D1";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  drawSectionBandHeader(ctx, {
    x: 34,
    y: 34,
    w: width - 68,
    itemImg,
    title: page.title,
    pageBadge,
  });

  let y = 114;
  for (const lines of renderedBlocks) {
    if (y > height - 46) break;
    const blockH = lines.length * 27 + 18;
    roundRectPath(ctx, 36, y, width - 72, blockH, 14);
    ctx.fillStyle = "#F7F4E6";
    ctx.fill();

    ctx.fillStyle = "#26231B";
    ctx.font = `400 18px ${FONT_REGULAR}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    let ly = y + 22;
    for (const line of lines) {
      ctx.fillText(line, 52, ly);
      ly += 27;
    }
    y += blockH + 10;
  }

  return setCachedRender(cacheKey, canvas.toBuffer("image/jpeg", 92));
}
