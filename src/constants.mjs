export const GAMETA_BASE_URL = "https://gameta.gg/petit-planet";
export const PLANETS_API_URL = `${GAMETA_BASE_URL}/api/planets`;
export const TH_DICT_URL = `${GAMETA_BASE_URL}/data/planets/th.json`;
export const EN_DICT_URL = `${GAMETA_BASE_URL}/data/planets/en.json`;

// Locked strictly to Asia server
export const ASIA_SERVER = {
  id: "asia",
  label: "เอเชีย",
  shortLabel: "Asia",
  prefix: "ASIA",
};

// Strict 3 active Green Market crops in display order
export const GREENMARKET_CROPS = [
  { id: 30215, key: "wheat", emojiName: "pp_wheat", fallbackEmoji: "🌾", nameTh: "ข้าวสาลี", nameEn: "Wheat" },
  { id: 120027, key: "rice", emojiName: "pp_rice", fallbackEmoji: "🍚", nameTh: "ข้าว", nameEn: "Rice" },
  { id: 120082, key: "pepper", emojiName: "pp_pepper", fallbackEmoji: "🌶️", nameTh: "พริก", nameEn: "Pepper" },
];

export const GLENN_CATEGORIES = [
  { id: "all", label: "ทั้งหมด", emojiName: "pp_head_glenn", fallbackEmoji: "🛒" },
  { id: "seeds", label: "พืชและเมล็ดพันธุ์", emojiName: "pp_plants", fallbackEmoji: "🌱" },
  { id: "general", label: "ของเบ็ดเตล็ด", emojiName: "pp_misc", fallbackEmoji: "🧺" },
  { id: "h2", label: "เฟอร์นิเจอร์", emojiName: "pp_furniture", fallbackEmoji: "🪑" },
  { id: "h4", label: "วอลเปเปอร์", emojiName: "pp_book", fallbackEmoji: "🧱" },
  { id: "h5", label: "เครื่องแต่งกาย", emojiName: "pp_clothing", fallbackEmoji: "👕" },
];

// Subcategory breakdown for Glenn's Goods based on official gameta.gg th.json kinds
export const GLENN_SUBCATEGORIES = {
  seeds: [
    { id: "b10", label: "เมล็ดพืชผล", kinds: ["b10"], emojiName: "pp_sub_crop" },
    { id: "b16", label: "เมล็ดดอกไม้", kinds: ["b16"], emojiName: "pp_sub_flower" },
    { id: "b12", label: "เมล็ดต้นไม้", kinds: ["b12"], emojiName: "pp_plants" },
  ],
  general: [
    { id: "b100", label: "พื้นถนน", kinds: ["b100"], emojiName: "pp_sub_furniture" },
    { id: "b25", label: "ชุดของขวัญ", kinds: ["b25"], emojiName: "pp_tag_gold" },
    { id: "b27", label: "วัตถุดิบอาหาร", kinds: ["b27"], emojiName: "pp_dishes" },
    { id: "b_other", label: "อื่นๆ", kinds: ["b9", "b18", "b28"], emojiName: "pp_misc" },
  ],
  h2: [
    { id: "f0", label: "เฟอร์นิเจอร์หลัก", kinds: ["f0"] },
    { id: "f3", label: "ของตกแต่ง", kinds: ["f3"] },
    { id: "f1", label: "ฟังก์ชัน", kinds: ["f1"] },
    { id: "f5", label: "กลางแจ้ง", kinds: ["f5"] },
    { id: "f2", label: "โครงสร้างภายใน", kinds: ["f2"] },
    { id: "f4", label: "พืชประดับ", kinds: ["f4"] },
  ],
  h4: [
    { id: "k12", label: "พื้น", kinds: ["k12"] },
    { id: "k13", label: "ผนัง", kinds: ["k13"] },
  ],
  h5: [
    { id: "top", label: "ส่วนบน", kinds: ["w5", "w6", "w7"], emojiName: "pp_tab_headwear" },
    { id: "mid", label: "ส่วนกลาง", kinds: ["w1", "w0", "w10", "w8"], emojiName: "pp_tab_tops" },
    { id: "bot", label: "ส่วนล่าง", kinds: ["w2"], emojiName: "pp_tab_bottoms" },
    { id: "foot", label: "ส่วนเท้า", kinds: ["w4", "w3"], emojiName: "pp_tab_footwear" },
  ],
};

// 6 Main Omni-Journal Groups matching the website header (Embed 1 Home Screen)
export const WIKI_GROUPS = [
  {
    id: "creatures",
    label: "สิ่งมีชีวิต",
    subtitle: "ปลา • แมลง • สัตว์ชายฝั่ง",
    emojiName: "pp_creatures",
    iconPath: "/ui/omni_creatures.webp",
    subIds: ["fish", "bug", "shore"],
  },
  {
    id: "plants",
    label: "พืช",
    subtitle: "พืชผล • ดอกไม้",
    emojiName: "pp_plants",
    iconPath: "/ui/omni_plants.webp",
    subIds: ["crops", "flowers"],
  },
  {
    id: "dishes",
    label: "อาหาร",
    subtitle: "สูตรอาหาร",
    emojiName: "pp_dishes",
    iconPath: "/ui/omni_dishes.webp",
    subIds: ["recipes"],
  },
  {
    id: "furniture_grp",
    label: "เฟอร์นิเจอร์",
    subtitle: "เฟอร์นิเจอร์ทุกประเภท",
    emojiName: "pp_furniture",
    iconPath: "/ui/omni_furniture.webp",
    subIds: ["furniture"],
  },
  {
    id: "clothing",
    label: "เครื่องแต่งกาย",
    subtitle: "เสื้อผ้า • ชุด",
    emojiName: "pp_clothing",
    iconPath: "/ui/omni_clothing.webp",
    subIds: ["clothes", "outfits"],
  },
  {
    id: "misc",
    label: "ของเบ็ดเตล็ด",
    subtitle: "วัสดุคราฟต์",
    emojiName: "pp_misc",
    iconPath: "/ui/omni_misc.webp",
    subIds: ["materials"],
  },
];

// Complete 10 Omni-Journal Subcategories + all
export const WIKI_CATEGORIES = [
  { id: "all", groupId: "all", group: "ทั้งหมด", label: "ทั้งหมด", fullLabel: "ดัชนีทั้งหมด", emojiName: "pp_book", webPath: "" },
  { id: "fish", groupId: "creatures", group: "สิ่งมีชีวิต", label: "ปลา", fullLabel: "สิ่งมีชีวิต — ปลา", emojiName: "pp_sub_fish", webPath: "fish" },
  { id: "bug", groupId: "creatures", group: "สิ่งมีชีวิต", label: "แมลง", fullLabel: "สิ่งมีชีวิต — แมลง", emojiName: "pp_sub_bug", webPath: "bugs" },
  { id: "shore", groupId: "creatures", group: "สิ่งมีชีวิต", label: "สัตว์ชายฝั่ง", fullLabel: "สิ่งมีชีวิต — สัตว์ชายฝั่ง", emojiName: "pp_sub_shore", webPath: "shore-creatures" },
  { id: "crops", groupId: "plants", group: "พืช", label: "พืชผล", fullLabel: "พืช — พืชผล", emojiName: "pp_sub_crop", webPath: "crops" },
  { id: "flowers", groupId: "plants", group: "พืช", label: "ดอกไม้", fullLabel: "พืช — ดอกไม้", emojiName: "pp_sub_flower", webPath: "flowers" },
  { id: "recipes", groupId: "dishes", group: "อาหาร", label: "สูตรอาหาร", fullLabel: "อาหาร — สูตรอาหาร", emojiName: "pp_sub_recipe", webPath: "recipes" },
  { id: "furniture", groupId: "furniture_grp", group: "เฟอร์นิเจอร์", label: "เฟอร์นิเจอร์", fullLabel: "เฟอร์นิเจอร์", emojiName: "pp_sub_furniture", webPath: "furniture" },
  { id: "clothes", groupId: "clothing", group: "เครื่องแต่งกาย", label: "เสื้อผ้า", fullLabel: "เครื่องแต่งกาย — เสื้อผ้า", emojiName: "pp_sub_clothes", webPath: "clothes" },
  { id: "outfits", groupId: "clothing", group: "เครื่องแต่งกาย", label: "ชุด", fullLabel: "เครื่องแต่งกาย — ชุด", emojiName: "pp_sub_outfit", webPath: "outfits" },
  { id: "materials", groupId: "misc", group: "ของเบ็ดเตล็ด", label: "วัสดุ", fullLabel: "ของเบ็ดเตล็ด — วัสดุ", emojiName: "pp_sub_material", webPath: "materials" },
];

export const TIME_ICON_PATHS = {
  all: "/pp/d8d08d8a101b04be.webp",
  day: "/pp/f38427144c65c9c9.webp",
  night: "/pp/5f0795a7906a4ffd.webp",
};

export const FALLBACK_CROP_NAMES_TH = {
  30215: "ข้าวสาลี",
  120027: "ข้าว",
  120082: "พริก",
  30220: "มะเขือเทศ",
  30261: "เสาวรส",
  120008: "เมลอน",
  120040: "มันฝรั่ง",
  120054: "สับปะรด",
  120068: "กะหล่ำปลี",
  120096: "ข้าวโพด",
  120110: "สตรอว์เบอร์รี",
  120124: "แตงกวา",
  120138: "แครอท",
  120152: "มะเขือยาว",
};

/**
 * Official web icons from gameta.gg/petit-planet uploaded as Discord Application Emojis.
 */
export const WEB_ICON_CATALOG = [
  // Green Market crops & currency
  { name: "pp_wheat", url: `${GAMETA_BASE_URL}/planets/i/30215.webp`, fallback: "🌾" },
  { name: "pp_rice", url: `${GAMETA_BASE_URL}/planets/i/120027.webp`, fallback: "🍚" },
  { name: "pp_pepper", url: `${GAMETA_BASE_URL}/planets/i/120082.webp`, fallback: "🌶️" },
  { name: "pp_dough", url: `${GAMETA_BASE_URL}/planets/ui/dough.webp`, fallback: "🪙" },
  { name: "pp_glenn", url: `${GAMETA_BASE_URL}/planets/ui/glenn.webp`, fallback: "🛒" },
  { name: "pp_head_glenn", url: `${GAMETA_BASE_URL}/ui/head_glenn.webp`, fallback: "🛒" },
  { name: "pp_report", url: `${GAMETA_BASE_URL}/planets/ui/report.webp`, fallback: "⚠️" },
  { name: "pp_arrow_up", url: `${GAMETA_BASE_URL}/planets/ui/arrow.webp`, fallback: "▲", transform: "arrow_up" },
  { name: "pp_arrow_down", url: `${GAMETA_BASE_URL}/planets/ui/arrow.webp`, fallback: "▼", transform: "arrow_down" },

  // Main Omni-Journal group icons
  { name: "pp_plants", url: `${GAMETA_BASE_URL}/ui/omni_plants.webp`, fallback: "🌱" },
  { name: "pp_furniture", url: `${GAMETA_BASE_URL}/ui/omni_furniture.webp`, fallback: "🪑" },
  { name: "pp_clothing", url: `${GAMETA_BASE_URL}/ui/omni_clothing.webp`, fallback: "👕" },
  { name: "pp_misc", url: `${GAMETA_BASE_URL}/ui/omni_misc.webp`, fallback: "🧺" },
  { name: "pp_dishes", url: `${GAMETA_BASE_URL}/ui/omni_dishes.webp`, fallback: "🍲" },
  { name: "pp_book", url: `${GAMETA_BASE_URL}/ui/omni_book.webp`, fallback: "📖" },
  { name: "pp_creatures", url: `${GAMETA_BASE_URL}/ui/omni_creatures.webp`, fallback: "🐟" },
  { name: "pp_station", url: `${GAMETA_BASE_URL}/ui/ss-station.webp`, fallback: "🪐" },

  // Official day / night / all-day icons from gameta.gg
  { name: "pp_time_all", url: `${GAMETA_BASE_URL}${TIME_ICON_PATHS.all}`, fallback: "☀️" },
  { name: "pp_time_day", url: `${GAMETA_BASE_URL}${TIME_ICON_PATHS.day}`, fallback: "☀️" },
  { name: "pp_time_night", url: `${GAMETA_BASE_URL}${TIME_ICON_PATHS.night}`, fallback: "🌙" },

  // Subcategory custom web icons for /ดัชนี
  { name: "pp_sub_fish", url: `${GAMETA_BASE_URL}/ui/tab_icon_creature_001.webp`, fallback: "🐟" },
  { name: "pp_sub_bug", url: `${GAMETA_BASE_URL}/ui/tab_icon_creature_002.webp`, fallback: "🦋" },
  { name: "pp_sub_shore", url: `${GAMETA_BASE_URL}/ui/tab_icon_creature_003.webp`, fallback: "🦀" },
  { name: "pp_sub_crop", url: `${GAMETA_BASE_URL}/pp/17dd7c31835fc775.webp`, fallback: "🌾" },
  { name: "pp_sub_flower", url: `${GAMETA_BASE_URL}/pp/29c4715939f3d09b.webp`, fallback: "🌸" },
  { name: "pp_sub_recipe", url: `${GAMETA_BASE_URL}/pp/aab8c8ee135c5aab.webp`, fallback: "🍲" },
  { name: "pp_sub_furniture", url: `${GAMETA_BASE_URL}/pp/9fa42681216cca10.webp`, fallback: "🪑" },
  { name: "pp_sub_clothes", url: `${GAMETA_BASE_URL}/ui/tab_One-Pieces.webp`, fallback: "👕" },
  { name: "pp_sub_outfit", url: `${GAMETA_BASE_URL}/ui/tag_gold.webp`, fallback: "👗" },
  { name: "pp_sub_material", url: `${GAMETA_BASE_URL}/pp/7374c15e48353710.webp`, fallback: "🪵" },
  { name: "pp_cur_footprint", url: `${GAMETA_BASE_URL}/ui/cur_200003.webp`, fallback: "🐾" },
  { name: "pp_tag_gold", url: `${GAMETA_BASE_URL}/ui/tag_gold.webp`, fallback: "★" },
  { name: "pp_tag_purple", url: `${GAMETA_BASE_URL}/ui/tag_purple.webp`, fallback: "◆" },
  { name: "pp_tag_blue", url: `${GAMETA_BASE_URL}/ui/tag_blue.webp`, fallback: "●" },

  // Official clothing subcategory tab icons from gameta.gg
  { name: "pp_tab_tops", url: `${GAMETA_BASE_URL}/ui/tab_Tops.webp`, fallback: "👕" },
  { name: "pp_tab_bottoms", url: `${GAMETA_BASE_URL}/ui/tab_Bottoms.webp`, fallback: "👖" },
  { name: "pp_tab_socks", url: `${GAMETA_BASE_URL}/ui/tab_Socks.webp`, fallback: "🧦" },
  { name: "pp_tab_footwear", url: `${GAMETA_BASE_URL}/ui/tab_Footwear.webp`, fallback: "👟" },
  { name: "pp_tab_headwear", url: `${GAMETA_BASE_URL}/ui/tab_Headwear.webp`, fallback: "🎩" },
  { name: "pp_tab_face", url: `${GAMETA_BASE_URL}/ui/tab_Face_Accessories.webp`, fallback: "👓" },
  { name: "pp_tab_ear", url: `${GAMETA_BASE_URL}/ui/tab_Ear_Accessories.webp`, fallback: "💎" },
  { name: "pp_tab_hand", url: `${GAMETA_BASE_URL}/ui/tab_Hand_Accessories.webp`, fallback: "🧤" },
  { name: "pp_tab_back", url: `${GAMETA_BASE_URL}/ui/tab_Back_Accessories.webp`, fallback: "🎒" },
];

/**
 * Clean minimal Lucide-style monochrome button icons rendered to crisp 128x128 PNG
 * and uploaded as Discord Application Emojis.
 */
export const MINIMAL_UI_ICONS = [
  { name: "ui_prev", vector: "prev" },
  { name: "ui_next", vector: "next" },
  { name: "ui_refresh", vector: "refresh" },
  { name: "ui_search", vector: "search" },
  { name: "ui_back", vector: "back" },
  { name: "ui_clear", vector: "clear" },
  { name: "ui_copy", vector: "copy" },
];

export function itemIconUrl(itemId, size = 180) {
  return `${GAMETA_BASE_URL}/_ipx/q_80&fit_inside&s_${size}x${size}/planets/i/${itemId}.webp`;
}

export function wikiAssetUrl(path) {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  const clean = path.startsWith("/") ? path : `/${path}`;
  return `${GAMETA_BASE_URL}${clean}`;
}

export function itemEmojiName(itemId) {
  return `ppi_${Number(itemId)}`;
}

export function normalizeGlennCategory(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  if (GLENN_CATEGORIES.some((c) => c.id === value)) return value;
  return "all";
}

export function getGlennSubcategories(categoryId) {
  const cat = normalizeGlennCategory(categoryId);
  return GLENN_SUBCATEGORIES[cat] ?? [];
}

export function normalizeGlennSubcategory(categoryId, rawSub) {
  const subs = getGlennSubcategories(categoryId);
  if (subs.length === 0) return "all";
  const value = String(rawSub ?? "").trim().toLowerCase();
  if (subs.some((s) => s.id === value)) return value;
  return "all";
}

export function getGlennSubcategory(categoryId, subId) {
  const norm = normalizeGlennSubcategory(categoryId, subId);
  if (norm === "all") return null;
  return getGlennSubcategories(categoryId).find((s) => s.id === norm) ?? null;
}

export function classifyGlennSubcategory(categoryId, kindCode) {
  const subs = getGlennSubcategories(categoryId);
  const code = String(kindCode ?? "").trim().toLowerCase();
  for (const sub of subs) {
    if (sub.kinds.includes(code)) return sub.id;
  }
  if (categoryId === "general") return "b_other";
  return "";
}

export function normalizeWikiCategory(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  if (WIKI_CATEGORIES.some((c) => c.id === value)) return value;
  return "all";
}

export function getWikiGroupByCategory(catId) {
  const cat = WIKI_CATEGORIES.find((c) => c.id === catId);
  if (!cat) return null;
  return WIKI_GROUPS.find((g) => g.id === cat.groupId) ?? null;
}

export function classifyGlennCategory(kindCode, kindsMap) {
  const kindMeta = kindsMap?.[kindCode];
  const headCode = kindMeta?.[1] ?? "";
  if (headCode === "h2" || headCode === "h4" || headCode === "h5") {
    return headCode;
  }
  if (kindCode === "b10" || kindCode === "b12" || kindCode === "b16") {
    return "seeds";
  }
  return "general";
}
