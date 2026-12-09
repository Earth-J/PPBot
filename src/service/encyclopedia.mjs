import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  GAMETA_BASE_URL,
  TIME_ICON_PATHS,
  WIKI_CATEGORIES,
  WIKI_GROUPS,
  normalizeWikiCategory,
  wikiAssetUrl,
} from "../constants.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const WIKI_SNAPSHOT_PATH = resolve(__dirname, "../../data/encyclopedia-snapshot.json");
const WIKI_DETAIL_CACHE_DIR = resolve(__dirname, "../../data/wiki-details-cache");

const WIKI_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const DETAIL_CACHE_TTL_MS =
  Math.max(1, Number(process.env.WIKI_PANEL_TTL_HOURS || 24)) * 60 * 60 * 1000; // 24 hours
const FETCH_TIMEOUT_MS = 15_000;

const SEASONS_TH = ["ใบไม้ผลิ", "ร้อน", "ใบไม้ร่วง", "หนาว"];
const RARITY_LABELS = {
  gold: "พิเศษ",
  purple: "หายาก",
  blue: "ไม่ธรรมดา",
  grey: "ทั่วไป",
};
const FAUNA_CATEGORIES = new Set(["fish", "bug", "shore"]);
const RARITY_ORDER = new Map([["grey", 0], ["blue", 1], ["purple", 2], ["gold", 3]]);

let wikiCache = null;
let wikiRefreshPromise = null;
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

async function importJsChunk(chunkFile) {
  const code = await fetchText(`${GAMETA_BASE_URL}/_nuxt/${chunkFile}`);
  const b64 = Buffer.from(code, "utf8").toString("base64");
  const mod = await import(`data:text/javascript;base64,${b64}`);
  return mod.default ?? Object.values(mod)[0];
}

async function discoverWikiChunkMap() {
  const html = await fetchText(`${GAMETA_BASE_URL}/th/fish/`);
  const scripts = [
    ...new Set([...html.matchAll(/\/petit-planet\/_nuxt\/([^"'\s<>]+\.js)/g)].map((m) => m[1])),
  ];

  for (const script of scripts) {
    const code = await fetchText(`${GAMETA_BASE_URL}/_nuxt/${script}`);
    if (!code.includes("../data/th/fauna.json")) continue;

    const map = {};
    const regex =
      /["'`]\.\.\/data\/((?:th\/)?(?:fauna|crops|flowers|recipes|furniture|clothes|outfits|materials)\.json)["'`]\s*:\s*\(\)\s*=>\s*[^(]+\(\(\)\s*=>\s*import\(["'`]\.\/([^"'`]+)["'`]\)/g;
    for (const m of code.matchAll(regex)) {
      map[m[1]] = m[2];
    }
    if (Object.keys(map).length >= 8) {
      return map;
    }
  }

  throw new Error("ไม่พบไฟล์รายการข้อมูลดัชนีจาก gameta.gg");
}

function normalizeRarity(tag, fallbackLabel = "") {
  const t = String(tag ?? "").toLowerCase();
  if (t === "gold" || t === "purple" || t === "blue" || t === "grey") {
    return { rarity: t, rarityLabel: fallbackLabel || RARITY_LABELS[t] };
  }
  return { rarity: "grey", rarityLabel: fallbackLabel || RARITY_LABELS.grey };
}

function buildNameLookup(baseObj, extractor) {
  const map = new Map();
  try {
    for (const [key, name] of extractor(baseObj)) {
      if (key && name) map.set(String(key), String(name));
    }
  } catch {
    // Ignore optional English lookup failures
  }
  return map;
}

function normalizeAllEncyclopediaData(thDatasets, enDatasets) {
  const entries = [];
  const catMetaById = new Map(WIKI_CATEGORIES.map((c) => [c.id, c]));

  // 1. Fauna: fish, bug, shore
  const enFauna = buildNameLookup(enDatasets.fauna, (d) => {
    const out = [];
    for (const kindObj of Object.values(d?.kinds ?? {})) {
      for (const grp of kindObj?.groups ?? []) {
        for (const item of grp?.list ?? []) {
          out.push([item.slug, item.name]);
        }
      }
    }
    return out;
  });

  for (const kindKey of ["fish", "bug", "shore"]) {
    const kindObj = thDatasets.fauna?.kinds?.[kindKey];
    const catMeta = catMetaById.get(kindKey);
    if (!kindObj || !catMeta) continue;

    for (const group of kindObj.groups ?? []) {
      for (const item of group.list ?? []) {
        const { rarity, rarityLabel } = normalizeRarity(item.tag);
        const seasons = Array.isArray(item.sea)
          ? item.sea.map((on, idx) => ({ name: SEASONS_TH[idx], active: Boolean(on) }))
          : SEASONS_TH.map((name) => ({ name, active: true }));
        const activeSeasonCount = seasons.filter((s) => s.active).length;
        const seasonShort =
          activeSeasonCount === 4
            ? "ทั้งปี"
            : seasons
                .filter((s) => s.active)
                .map((s) => s.name)
                .join("/");
        const tk = item.tk || (item.time === "กลางวัน" ? "day" : item.time === "กลางคืน" ? "night" : "all");

        entries.push({
          uid: `${kindKey}:${item.slug}`,
          slug: item.slug,
          webUrl: `${GAMETA_BASE_URL}/th/${catMeta.webPath}/${item.slug}/`,
          cat: kindKey,
          groupLabel: catMeta.group,
          catLabel: catMeta.label,
          emojiName: catMeta.emojiName,
          nameTh: item.name,
          nameEn: enFauna.get(item.slug) ?? "",
          subGroup: group.head ?? catMeta.label,
          iconUrl: wikiAssetUrl(item.icon),
          rarity,
          rarityLabel,
          price: Number(item.price ?? 0),
          priceText: Number(item.price ?? 0) > 0 ? String(item.price) : "",
          badgeText: `${item.time || "ทั้งวัน"} • ${seasonShort}`,
          timeKey: tk, // "all" | "day" | "night"
          timeLabel: item.time || "ทั้งวัน",
          timeIconPath: item.timePic || TIME_ICON_PATHS[tk] || TIME_ICON_PATHS.all,
          details: {
            habitat: group.head ?? "-",
            time: item.time ?? "ทั้งวัน",
            timeKey: tk,
            seasons,
            price: Number(item.price ?? 0),
          },
        });
      }
    }
  }

  // 2. Crops
  const enCrops = buildNameLookup(enDatasets.crops, (d) =>
    (d?.groups ?? []).flatMap((g) => (g.list ?? []).map((it) => [it.slug, it.name])),
  );
  const cropMeta = catMetaById.get("crops");
  for (const group of thDatasets.crops?.groups ?? []) {
    for (const item of group.list ?? []) {
      entries.push({
        uid: `crops:${item.slug}`,
        slug: item.slug,
        webUrl: `${GAMETA_BASE_URL}/th/crops/${item.slug}/`,
        cat: "crops",
        groupLabel: cropMeta.group,
        catLabel: cropMeta.label,
        emojiName: cropMeta.emojiName,
        nameTh: item.name,
        nameEn: enCrops.get(item.slug) ?? "",
        subGroup: group.head ?? "พืชผล",
        iconUrl: wikiAssetUrl(item.icon),
        rarity: "grey",
        rarityLabel: "พืชผล",
        price: Number(item.plain ?? 0),
        priceText: item.top ? `${item.plain}–${item.top}` : String(item.plain ?? 0),
        badgeText: `เก็บเกี่ยว ${item.harvests ?? 1} ครั้ง`,
        details: {
          cropGroup: group.head ?? "พืชผล",
          harvests: Number(item.harvests ?? 1),
          level: Number(item.level ?? 0),
          plainPrice: Number(item.plain ?? 0),
          topPrice: Number(item.top ?? 0),
        },
      });
    }
  }

  // 3. Flowers
  const flowerMeta = catMetaById.get("flowers");
  let flowerIdx = 0;
  for (const group of thDatasets.flowers?.groups ?? []) {
    for (const item of group.list ?? []) {
      flowerIdx += 1;
      const { rarity, rarityLabel } = normalizeRarity(item.tag);
      const dyeList = Array.isArray(item.dye) ? item.dye : [];
      const firstDye = dyeList[0]?.name ?? "";

      entries.push({
        uid: `flowers:${group.key}-${flowerIdx}`,
        slug: group.key,
        webUrl: `${GAMETA_BASE_URL}/th/flowers/${group.key}/`,
        cat: "flowers",
        groupLabel: flowerMeta.group,
        catLabel: flowerMeta.label,
        emojiName: flowerMeta.emojiName,
        nameTh: item.name,
        nameEn: group.key ? group.key.replace(/-/g, " ") : "",
        subGroup: group.head ?? "ดอกไม้",
        iconUrl: wikiAssetUrl(item.icon),
        rarity,
        rarityLabel,
        price: Number(item.sell ?? 0),
        priceText: Number(item.sell ?? 0) > 0 ? String(item.sell) : "",
        badgeText: firstDye ? `สี${firstDye.replace(/^สี/, "")}` : group.head ?? "ดอกไม้",
        details: {
          species: group.head ?? "ดอกไม้",
          sell: Number(item.sell ?? 0),
          need: Number(item.need ?? 0),
          dye: dyeList,
          crown: item.crown ?? null,
        },
      });
    }
  }

  // 4. Recipes
  const enRecipes = buildNameLookup(enDatasets.recipes, (d) =>
    (d?.cards ?? []).map((c) => [c.slug, c.name]),
  );
  const recipeGroupLabels = new Map(
    (thDatasets.recipes?.groups ?? []).map((g) => [g.slug ?? g.key, g.name ?? g.head]),
  );
  const recipeMeta = catMetaById.get("recipes");
  for (const card of thDatasets.recipes?.cards ?? []) {
    const ings = Array.isArray(card.ings) ? card.ings : [];
    const rankNum = Number(card.rank ?? 1);
    const rarity = rankNum >= 4 ? "gold" : rankNum === 3 ? "purple" : rankNum === 2 ? "blue" : "grey";

    entries.push({
      uid: `recipes:${card.slug}`,
      slug: card.slug,
      webUrl: `${GAMETA_BASE_URL}/th/recipes/${card.slug}/`,
      cat: "recipes",
      groupLabel: recipeMeta.group,
      catLabel: recipeMeta.label,
      emojiName: recipeMeta.emojiName,
      nameTh: card.name,
      nameEn: enRecipes.get(card.slug) ?? "",
      subGroup: card.type || recipeGroupLabels.get(card.group) || "สูตรอาหาร",
      iconUrl: wikiAssetUrl(card.pic),
      rarity,
      rarityLabel: `ระดับ ${rankNum}`,
      price: 0,
      priceText: card.cookware ? card.cookware.replace("หม้อปรุงอาหาร", "หม้อปรุง") : `ระดับ ${rankNum}`,
      badgeText: `${ings.length} วัตถุดิบ`,
      details: {
        dishType: card.type ?? "-",
        cookware: card.cookware ?? "-",
        rank: rankNum,
        chef: Number(card.chef ?? 0),
        ings: ings.map((ig) => ({ name: ig.name, n: Number(ig.n ?? 1) })),
        fx: card.fx ?? null,
        miracle: card.miracle ?? "",
      },
    });
  }

  // 5. Furniture
  const enFurn = buildNameLookup(enDatasets.furniture, (d) =>
    (d?.kinds ?? []).flatMap((k) => (k.list ?? []).map((it) => [it.slug, it.name])),
  );
  const furnMeta = catMetaById.get("furniture");
  const seenFurn = new Set();
  for (const kind of thDatasets.furniture?.kinds ?? []) {
    for (const item of kind.list ?? []) {
      if (seenFurn.has(item.slug)) continue;
      seenFurn.add(item.slug);
      const { rarity, rarityLabel } = normalizeRarity(item.tag);
      const price = Number(item.price ?? 0);
      const howLabel =
        item.how === "buy" ? "ซื้อ" : item.how === "craft" ? "คราฟต์" : item.how || "-";

      entries.push({
        uid: `furniture:${item.slug}`,
        slug: item.slug,
        webUrl: `${GAMETA_BASE_URL}/th/furniture/${item.slug}/`,
        cat: "furniture",
        groupLabel: furnMeta.group,
        catLabel: furnMeta.label,
        emojiName: furnMeta.emojiName,
        nameTh: item.name,
        nameEn: enFurn.get(item.slug) ?? "",
        subGroup: item.kind || kind.name || "เฟอร์นิเจอร์",
        iconUrl: wikiAssetUrl(item.icon),
        rarity,
        rarityLabel,
        price,
        priceText: price > 0 ? price.toLocaleString("en-US") : howLabel,
        badgeText: item.kind || kind.name || "เฟอร์นิเจอร์",
        details: {
          kind: item.kind || kind.name || "-",
          how: howLabel,
          price,
          colors: Array.isArray(item.colors) ? item.colors : [],
          craft: item.craft ?? "",
          size: item.size ?? null,
        },
      });
    }
  }

  // 6. Clothes
  const enClothes = buildNameLookup(enDatasets.clothes, (d) =>
    (d?.cards ?? []).map((c) => [c.slug, c.name]),
  );
  const clothesMeta = catMetaById.get("clothes");
  for (const card of thDatasets.clothes?.cards ?? []) {
    const { rarity, rarityLabel } = normalizeRarity(card.tag, card.q);
    const priceNum = Number.parseInt(String(card.where?.price ?? "0").replace(/,/g, ""), 10) || 0;

    entries.push({
      uid: `clothes:${card.slug}`,
      slug: card.slug,
      webUrl: `${GAMETA_BASE_URL}/th/clothes/${card.slug}/`,
      cat: "clothes",
      groupLabel: clothesMeta.group,
      catLabel: clothesMeta.label,
      emojiName: clothesMeta.emojiName,
      nameTh: card.name,
      nameEn: enClothes.get(card.slug) ?? "",
      subGroup: card.tab ?? "เสื้อผ้า",
      iconUrl: wikiAssetUrl(card.pic),
      rarity,
      rarityLabel,
      price: priceNum,
      priceText: card.where?.price ? String(card.where.price) : card.shop || "-",
      badgeText: card.tab ?? "เสื้อผ้า",
      details: {
        slot: card.tab ?? "-",
        style: card.style ?? "-",
        look: card.look ?? "-",
        shop: card.where?.text || card.shop || "-",
        price: card.where?.price ?? "",
        currency: card.where?.cur ?? "",
        set: card.set ?? "",
      },
    });
  }

  // 7. Outfits
  const enOutfits = buildNameLookup(enDatasets.outfits, (d) =>
    (d?.groups ?? []).flatMap((g) => (g.sets ?? []).map((s) => [s.slug, s.name])),
  );
  const outfitMeta = catMetaById.get("outfits");
  for (const group of thDatasets.outfits?.groups ?? []) {
    for (const set of group.sets ?? []) {
      const { rarity, rarityLabel } = normalizeRarity(set.tag, set.q);
      entries.push({
        uid: `outfits:${set.slug}`,
        slug: set.slug,
        webUrl: `${GAMETA_BASE_URL}/th/outfits/${set.slug}/`,
        cat: "outfits",
        groupLabel: outfitMeta.group,
        catLabel: outfitMeta.label,
        emojiName: outfitMeta.emojiName,
        nameTh: set.name,
        nameEn: enOutfits.get(set.slug) ?? "",
        subGroup: set.where?.text ?? "ชุดแฟชั่น",
        iconUrl: wikiAssetUrl(set.pic),
        rarity,
        rarityLabel,
        price: 0,
        priceText: rarityLabel,
        badgeText: `${set.n ?? (set.find?.length || 0)} ชิ้น`,
        details: {
          piecesCount: Number(set.n ?? (set.find?.length || 0)),
          source: set.where?.text ?? "-",
          ends: set.ends ?? "",
          pieces: Array.isArray(set.find) ? set.find : [],
        },
      });
    }
  }

  // 8. Materials
  const enMaterials = buildNameLookup(enDatasets.materials, (d) =>
    (d?.groups ?? []).flatMap((g) => (g.list ?? []).map((m) => [m.slug, m.name])),
  );
  const matMeta = catMetaById.get("materials");
  for (const group of thDatasets.materials?.groups ?? []) {
    for (const item of group.list ?? []) {
      entries.push({
        uid: `materials:${item.slug}`,
        slug: item.slug,
        webUrl: "", // Materials live on single /materials/ page; all data already in JSON!
        cat: "materials",
        groupLabel: matMeta.group,
        catLabel: matMeta.label,
        emojiName: matMeta.emojiName,
        nameTh: item.name,
        nameEn: enMaterials.get(item.slug) ?? "",
        subGroup: group.head ?? "วัสดุ",
        iconUrl: wikiAssetUrl(item.icon),
        rarity: "grey",
        rarityLabel: "วัสดุ",
        price: Number(item.sell ?? 0),
        priceText: Number(item.sell ?? 0) > 0 ? String(item.sell) : "",
        badgeText: (Array.isArray(item.where) && item.where[0]) || group.head || "วัสดุ",
        details: {
          desc: item.desc ?? "",
          sell: Number(item.sell ?? 0),
          where: Array.isArray(item.where) ? item.where : [group.head ?? "-"],
          furn: Array.isArray(item.furn) ? item.furn.map((f) => f.name) : [],
        },
      });
    }
  }

  // Assign stable numeric index to every entry for compact stateless customIds
  entries.forEach((entry, idx) => {
    entry.idx = idx;
  });

  return entries;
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

async function fetchLiveEncyclopedia() {
  if (wikiRefreshPromise) return wikiRefreshPromise;

  wikiRefreshPromise = (async () => {
    try {
      const chunks = await discoverWikiChunkMap();
      const keys = ["fauna", "crops", "flowers", "recipes", "furniture", "clothes", "outfits", "materials"];

      const thDatasets = {};
      const enDatasets = {};

      await Promise.all(
        keys.map(async (k) => {
          const thFile = chunks[`th/${k}.json`];
          const baseFile = chunks[`${k}.json`];
          const [thData, baseData] = await Promise.all([
            thFile ? importJsChunk(thFile) : null,
            baseFile ? importJsChunk(baseFile).catch(() => null) : null,
          ]);
          thDatasets[k] = thData;
          enDatasets[k] = baseData;
        }),
      );

      const entries = normalizeAllEncyclopediaData(thDatasets, enDatasets);
      const syncedAt = Date.now();
      const dataset = indexEntries(entries, syncedAt, "live");
      wikiCache = dataset;

      await mkdir(dirname(WIKI_SNAPSHOT_PATH), { recursive: true });
      await writeFile(
        WIKI_SNAPSHOT_PATH,
        JSON.stringify({ syncedAt, syncedAtIso: new Date(syncedAt).toISOString(), entries }),
        "utf8",
      ).catch(() => {});

      return dataset;
    } finally {
      wikiRefreshPromise = null;
    }
  })();

  return wikiRefreshPromise;
}

export async function loadEncyclopediaSnapshotSafe() {
  try {
    const raw = await readFile(WIKI_SNAPSHOT_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.entries) && parsed.entries.length > 0 && parsed.entries[0]?.webUrl !== undefined) {
      return indexEntries(parsed.entries, parsed.syncedAt ?? Date.now(), "snapshot");
    }
  } catch {
    // Snapshot absent or older schema -> rebuild live
  }
  return null;
}

export async function getEncyclopediaData({ forceRefresh = false } = {}) {
  const now = Date.now();

  if (!forceRefresh && wikiCache) {
    if (now - wikiCache.syncedAt >= WIKI_TTL_MS) {
      void fetchLiveEncyclopedia().catch(() => {});
    }
    return wikiCache;
  }

  if (!forceRefresh) {
    const snap = await loadEncyclopediaSnapshotSafe();
    if (snap) {
      wikiCache = snap;
      if (now - snap.syncedAt >= WIKI_TTL_MS) {
        void fetchLiveEncyclopedia().catch(() => {});
      }
      return snap;
    }
  }

  try {
    return await fetchLiveEncyclopedia();
  } catch (error) {
    if (wikiCache) return wikiCache;
    const snap = await loadEncyclopediaSnapshotSafe();
    if (snap) {
      wikiCache = snap;
      return snap;
    }
    throw error;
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
