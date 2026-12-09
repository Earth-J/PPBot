import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

import {
  ASIA_SERVER,
  GLENN_CATEGORIES,
  WIKI_CATEGORIES,
  WIKI_GROUPS,
  getGlennSubcategories,
  getGlennSubcategory,
  getWikiGroupByCategory,
  normalizeGlennCategory,
  normalizeGlennSubcategory,
  normalizeWikiCategory,
} from "../constants.mjs";
import { getEncyclopediaItemDetail, queryEncyclopedia } from "../service/encyclopedia.mjs";
import {
  getComponentEmoji,
  getCustomEmojiText,
  getItemComponentEmoji,
  getItemEmojiText,
  queueItemEmojisInBackground,
} from "../service/emojis.mjs";
import { queryGlennItems } from "../service/greenmarket.mjs";
import {
  renderGlennGridImage,
  renderGlennItemDetailImage,
  renderGreenMarketImage,
  warmItemImagesInBackground,
} from "./cardRenderer.mjs";
import {
  renderWikiDetailPageImage,
  renderWikiGridImage,
  renderWikiHomeImage,
} from "./wikiRenderer.mjs";
import { captureWikiDetailPanels } from "./webPanelCapture.mjs";

export const AUTO_DELETE_SECONDS = Math.max(
  10,
  Number.parseInt(process.env.AUTO_DELETE_SECONDS || "30", 10) || 30,
);

function sanitizeSearch(raw) {
  return String(raw ?? "")
    .trim()
    .replace(/:/g, " ")
    .slice(0, 28);
}

function nextAutoDeleteUnix() {
  return Math.floor(Date.now() / 1000) + AUTO_DELETE_SECONDS;
}

function buildCleanButton({
  customId,
  style = ButtonStyle.Secondary,
  label,
  emojiName,
  fallbackLabel,
  disabled = false,
}) {
  const btn = new ButtonBuilder().setCustomId(customId).setStyle(style).setDisabled(disabled);
  const customEmoji = emojiName ? getComponentEmoji(emojiName) : undefined;

  if (customEmoji) {
    btn.setEmoji(customEmoji);
    if (label) btn.setLabel(label);
  } else {
    btn.setLabel(label || fallbackLabel || "•");
  }
  return btn;
}

function buildCloseButton() {
  return buildCleanButton({
    customId: "ui:close",
    label: "ปิด",
    emojiName: "ui_clear",
    style: ButtonStyle.Secondary,
  });
}

/**
 * Stateless compact customId codec (ASIA-only, strictly <= 100 chars):
 * - Common:
 *   ui:close
 * - Green Market:
 *   gm:ref | gm:copy
 * - Glenn's Goods:
 *   gl:catb:<catId>:<search>
 *   gl:subb:<catId>:<subId>:<search>
 *   gl:ref|pick|prev|pg|next|srch:<cat>:<sub>:<page>:<search>
 *   gl:clr:<cat>:<sub> | gl:modal:<cat>:<sub>
 *   gli:copy:<itemId> | gli:back:<cat>:<sub>:<page>:<search> | gli:ref:<itemId>:<cat>:<sub>:<page>
 * - Encyclopedia (/ดัชนี):
 *   wk:home
 *   wk:grp:<groupId>
 *   wk:sub:<catId>:<search>
 *   wk:ref|pick|prev|pg|next|srch:<cat>:<page>:<search>
 *   wk:clr:<cat> | wk:modal:<cat>
 *   wkd:pg:<entryIdx>:<detailPage>:<cat>:<gridPage>:<search>
 *   wkd:ind:<entryIdx>:<detailPage>
 *   wkd:back:<cat>:<gridPage>:<search>
 */
export function encodeGlennId(
  action,
  { category = "all", subcategory = "all", page = 1, search = "" },
) {
  const c = normalizeGlennCategory(category);
  const s = normalizeGlennSubcategory(c, subcategory);
  const p = Math.max(1, Number(page) || 1);
  const q = sanitizeSearch(search);
  return `gl:${action}:${c}:${s}:${p}:${q}`.slice(0, 100);
}

export function encodeWikiId(action, { category = "all", page = 1, search = "" }) {
  const c = normalizeWikiCategory(category);
  const p = Math.max(1, Number(page) || 1);
  const q = sanitizeSearch(search);
  return `wk:${action}:${c}:${p}:${q}`.slice(0, 100);
}

export function decodeCustomId(customId) {
  const parts = String(customId ?? "").split(":");
  const ns = parts[0];

  if (ns === "ui" && parts[1] === "close") {
    return { ns: "ui", action: "close" };
  }

  if (ns === "gm") {
    return { ns: "gm", action: parts[1] };
  }

  if (ns === "gl") {
    const action = parts[1];
    if (action === "catb") {
      return {
        ns: "gl",
        action: "catb",
        category: normalizeGlennCategory(parts[2]),
        subcategory: "all",
        page: 1,
        search: sanitizeSearch(parts.slice(3).join(":")),
      };
    }
    if (action === "subb") {
      const cat = normalizeGlennCategory(parts[2]);
      return {
        ns: "gl",
        action: "subb",
        category: cat,
        subcategory: normalizeGlennSubcategory(cat, parts[3]),
        page: 1,
        search: sanitizeSearch(parts.slice(4).join(":")),
      };
    }
    if (action === "modal" || action === "clr") {
      const cat = normalizeGlennCategory(parts[2]);
      return {
        ns: "gl",
        action,
        category: cat,
        subcategory: normalizeGlennSubcategory(cat, parts[3]),
        page: 1,
        search: "",
      };
    }
    const cat = normalizeGlennCategory(parts[2]);
    return {
      ns: "gl",
      action,
      category: cat,
      subcategory: normalizeGlennSubcategory(cat, parts[3]),
      page: Math.max(1, Number.parseInt(parts[4] || "1", 10) || 1),
      search: sanitizeSearch(parts.slice(5).join(":")),
    };
  }

  if (ns === "gli") {
    const action = parts[1];
    if (action === "copy") {
      return { ns: "gli", action: "copy", itemId: Number(parts[2]) || 0 };
    }
    if (action === "back") {
      const cat = normalizeGlennCategory(parts[2]);
      return {
        ns: "gli",
        action: "back",
        category: cat,
        subcategory: normalizeGlennSubcategory(cat, parts[3]),
        page: Math.max(1, Number.parseInt(parts[4] || "1", 10) || 1),
        search: sanitizeSearch(parts.slice(5).join(":")),
      };
    }
    const cat = normalizeGlennCategory(parts[3]);
    return {
      ns: "gli",
      action,
      itemId: Number(parts[2]) || 0,
      category: cat,
      subcategory: normalizeGlennSubcategory(cat, parts[4]),
      page: Math.max(1, Number.parseInt(parts[5] || "1", 10) || 1),
    };
  }

  if (ns === "wk") {
    const action = parts[1];
    if (action === "home") return { ns: "wk", action: "home" };
    if (action === "grp") return { ns: "wk", action: "grp", groupId: parts[2] };
    if (action === "sub") {
      return {
        ns: "wk",
        action: "sub",
        category: normalizeWikiCategory(parts[2]),
        page: 1,
        search: sanitizeSearch(parts.slice(3).join(":")),
      };
    }
    if (action === "modal" || action === "clr") {
      return {
        ns: "wk",
        action,
        category: normalizeWikiCategory(parts[2]),
        page: 1,
        search: "",
      };
    }
    return {
      ns: "wk",
      action,
      category: normalizeWikiCategory(parts[2]),
      page: Math.max(1, Number.parseInt(parts[3] || "1", 10) || 1),
      search: sanitizeSearch(parts.slice(4).join(":")),
    };
  }

  if (ns === "wkd") {
    const action = parts[1];
    if (action === "pg" || action === "p1" || action === "p2") {
      return {
        ns: "wkd",
        action: "pg",
        entryIdx: Number.parseInt(parts[2] || "0", 10) || 0,
        detailPage: Math.max(0, Number.parseInt(parts[3] || "0", 10) || 0),
        category: normalizeWikiCategory(parts[4]),
        page: Math.max(1, Number.parseInt(parts[5] || "1", 10) || 1),
        search: sanitizeSearch(parts.slice(6).join(":")),
      };
    }
    if (action === "ind") {
      return {
        ns: "wkd",
        action: "ind",
        entryIdx: Number.parseInt(parts[2] || "0", 10) || 0,
        detailPage: Math.max(0, Number.parseInt(parts[3] || "0", 10) || 0),
      };
    }
    if (action === "back") {
      return {
        ns: "wkd",
        action: "back",
        category: normalizeWikiCategory(parts[2]),
        page: Math.max(1, Number.parseInt(parts[3] || "1", 10) || 1),
        search: sanitizeSearch(parts.slice(4).join(":")),
      };
    }
  }

  return null;
}

function formatPct(pct) {
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}

// ═══════════════════════════════════════════════════════════════════════
// 1. GREEN MARKET (/ตลาดสด)
// ═══════════════════════════════════════════════════════════════════════
export async function buildGreenMarketPayload(dataset, { ephemeral = false } = {}) {
  const jpgBuffer = await renderGreenMarketImage(dataset);
  const fileName = "greenmarket.jpg";
  const attachment = new AttachmentBuilder(jpgBuffer, { name: fileName });

  const doughEmoji = getCustomEmojiText("pp_dough");
  const resetText = dataset.resetPricesAt ? `<t:${dataset.resetPricesAt}:R>` : "-";
  const fetchedUnix = Math.floor(dataset.fetchedAt / 1000);
  const autoDeleteUnix = nextAutoDeleteUnix();

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${doughEmoji ? `${doughEmoji} ` : ""}**ตลาดสด Petit Planet (${ASIA_SERVER.label})** • ${dataset.openGreenMarketCount.toLocaleString("en-US")} ดาว • เปลี่ยนราคา ${resetText}`,
      ),
    )
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${fileName}`)
          .setDescription("ราคาตลาดสดดีที่สุด เอเชีย: ข้าวสาลี ข้าว พริก"),
      ),
    );

  const copyOptions = dataset.bestThree
    .filter((entry) => entry.bestPlanet)
    .map((entry) => {
      const opt = {
        label: `${entry.nameTh} — ${entry.bestPlanet.code}`,
        description: `รับซื้อ ${entry.bestPrice.coin} เงินโด (${formatPct(entry.bestPrice.pct)}) • กดเพื่อคัดลอก ID`,
        value: `${entry.cropId}:${entry.bestPlanet.code}`,
      };
      const emoji = getComponentEmoji(entry.emojiName, entry.fallbackEmoji);
      if (emoji) opt.emoji = emoji;
      return opt;
    });

  if (copyOptions.length > 0) {
    const copySelect = new StringSelectMenuBuilder()
      .setCustomId("gm:copy")
      .setPlaceholder("เลือกรหัสดาวเพื่อคัดลอก ID (ข้าวสาลี / ข้าว / พริก)...")
      .addOptions(copyOptions);

    container.addActionRowComponents(new ActionRowBuilder().addComponents(copySelect));
  }

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      buildCleanButton({
        customId: "gm:ref",
        label: "รีเฟรชราคา",
        emojiName: "ui_refresh",
        style: ButtonStyle.Secondary,
      }),
      buildCloseButton(),
    ),
  );

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `-# อัปเดต <t:${fetchedUnix}:R> • ปิดอัตโนมัติ <t:${autoDeleteUnix}:R> หากไม่มีการกด`,
    ),
  );

  return {
    flags: ephemeral
      ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      : MessageFlags.IsComponentsV2,
    components: [container],
    files: [attachment],
  };
}

// ═══════════════════════════════════════════════════════════════════════
// 2. GLENN'S GOODS (/ร้านของเกล็น) — Category Buttons (NO Category Dropdown!)
// ═══════════════════════════════════════════════════════════════════════
function prefetchAdjacentGlennPages(
  dataset,
  { category, subcategory = "all", search, page, totalPages },
) {
  const pagesToWarm = [page + 1, page + 2, page - 1].filter(
    (p) => p >= 1 && p <= totalPages && p !== page,
  );
  for (const nextPage of pagesToWarm) {
    const nextQuery = queryGlennItems(dataset, {
      category,
      subcategory,
      search,
      page: nextPage,
      pageSize: 6,
    });
    warmItemImagesInBackground(nextQuery.items);
    queueItemEmojisInBackground(nextQuery.items.map((it) => it.id));
    if (nextPage === page + 1 || nextPage === page - 1) {
      void renderGlennGridImage(nextQuery.items).catch(() => {});
    }
  }
}

export async function prewarmMarketViews(dataset) {
  try {
    await renderGreenMarketImage(dataset);
    for (const p of [1, 2, 3]) {
      const q = queryGlennItems(dataset, { category: "all", search: "", page: p, pageSize: 6 });
      if (q.items.length === 0) break;
      queueItemEmojisInBackground(q.items.map((it) => it.id));
      await renderGlennGridImage(q.items);
    }
  } catch {
    // Ignore background prewarm failures
  }
}

export async function buildGlennGridPayload(
  dataset,
  { category = "all", subcategory = "all", search = "", page = 1, ephemeral = false } = {},
) {
  const query = queryGlennItems(dataset, {
    category,
    subcategory,
    search,
    page,
    pageSize: 6,
  });

  queueItemEmojisInBackground(query.items.map((it) => it.id));
  prefetchAdjacentGlennPages(dataset, query);

  const jpgBuffer = await renderGlennGridImage(query.items);
  const fileName = "glenn-grid.jpg";
  const attachment = new AttachmentBuilder(jpgBuffer, { name: fileName });

  const glennEmoji = getCustomEmojiText("pp_head_glenn");
  const catMeta =
    GLENN_CATEGORIES.find((c) => c.id === query.category) ?? GLENN_CATEGORIES[0];
  const subMeta = getGlennSubcategory(query.category, query.subcategory);
  const breadLabel = subMeta ? `${catMeta.label} › ${subMeta.label}` : catMeta.label;
  const resetText = dataset.resetGlennAt ? `<t:${dataset.resetGlennAt}:R>` : "-";
  const fetchedUnix = Math.floor(dataset.fetchedAt / 1000);
  const autoDeleteUnix = nextAutoDeleteUnix();
  const searchNote = query.search ? ` • ค้นหา "${query.search}"` : "";
  const cleanSearch = sanitizeSearch(query.search);

  const state = {
    category: query.category,
    subcategory: query.subcategory,
    page: query.page,
    search: query.search,
  };

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${glennEmoji ? `${glennEmoji} ` : ""}**ร้านของเกล็น (${ASIA_SERVER.label})** • ${breadLabel}${searchNote} (${query.totalItems} ชิ้น) • เปลี่ยนร้าน ${resetText}`,
      ),
    )
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${fileName}`)
          .setDescription(`ร้านของเกล็น หน้า ${query.page}/${query.totalPages}`),
      ),
    );

  // Item Picker Dropdown (#1–#6) — uses real product custom emojis!
  if (query.items.length > 0) {
    const itemSelect = new StringSelectMenuBuilder()
      .setCustomId(encodeGlennId("pick", state))
      .setPlaceholder("เลือกสินค้า (#1–#6) เพื่อดูและคัดลอกรหัสดาว...")
      .addOptions(
        query.items.map((item, idx) => {
          const opt = {
            label: `#${idx + 1} ${item.nameTh}`.slice(0, 100),
            description: `ราคา ${item.price.toLocaleString("en-US")} เงินโด • มีขาย ${item.planetCount.toLocaleString("en-US")} ดาว${item.hotCount > 0 ? ` • HOT ${item.hotCount}` : ""}`.slice(0, 100),
            value: String(item.id),
          };
          const itemEmoji = getItemComponentEmoji(item.id);
          if (itemEmoji) opt.emoji = itemEmoji;
          return opt;
        }),
      );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(itemSelect));
  }

  const subs = getGlennSubcategories(query.category);

  if (query.category === "all" || subs.length === 0) {
    // Top-level: 6 Main Category Buttons (2 clean rows of 3 — NO category dropdown!)
    const catButtons = GLENN_CATEGORIES.map((cat) =>
      buildCleanButton({
        customId: `gl:catb:${cat.id}:${cleanSearch}`.slice(0, 100),
        label: cat.label,
        emojiName: cat.emojiName,
        style: cat.id === query.category ? ButtonStyle.Primary : ButtonStyle.Secondary,
      }),
    );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(...catButtons.slice(0, 3)));
    container.addActionRowComponents(new ActionRowBuilder().addComponents(...catButtons.slice(3, 6)));
  } else if (subs.length <= 4) {
    // Clean single-row subcategory buttons (seeds=3, general=4, h4=2, h5=4): [ทั้งหมด] + subcategories
    const allInCatBtn = buildCleanButton({
      customId: `gl:subb:${query.category}:all:${cleanSearch}`.slice(0, 100),
      label: "ทั้งหมด",
      emojiName: catMeta.emojiName,
      style: query.subcategory === "all" ? ButtonStyle.Primary : ButtonStyle.Secondary,
    });
    const subBtns = subs.map((sub) =>
      buildCleanButton({
        customId: `gl:subb:${query.category}:${sub.id}:${cleanSearch}`.slice(0, 100),
        label: sub.label,
        emojiName: sub.emojiName,
        style: query.subcategory === sub.id ? ButtonStyle.Primary : ButtonStyle.Secondary,
      }),
    );
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(allInCatBtn, ...subBtns),
    );
  } else {
    // Medium subcategory set (h2 furniture=6): 2 balanced rows with [ทั้งหมด] first
    const allInCatBtn = buildCleanButton({
      customId: `gl:subb:${query.category}:all:${cleanSearch}`.slice(0, 100),
      label: "ทั้งหมด",
      emojiName: catMeta.emojiName,
      style: query.subcategory === "all" ? ButtonStyle.Primary : ButtonStyle.Secondary,
    });
    const subBtns = subs.map((sub) =>
      buildCleanButton({
        customId: `gl:subb:${query.category}:${sub.id}:${cleanSearch}`.slice(0, 100),
        label: sub.label,
        emojiName: sub.emojiName,
        style: query.subcategory === sub.id ? ButtonStyle.Primary : ButtonStyle.Secondary,
      }),
    );
    const allRowBtns = [allInCatBtn, ...subBtns];
    const splitAt = Math.ceil(allRowBtns.length / 2);
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(...allRowBtns.slice(0, splitAt)),
    );
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(...allRowBtns.slice(splitAt)),
    );
  }

  // Ultra-clean Navigation + Close row (NO search button, NO refresh/reset button)
  const navButtons = [];
  if (query.category !== "all") {
    navButtons.push(
      buildCleanButton({
        customId: `gl:catb:all:${cleanSearch}`.slice(0, 100),
        label: "หมวดหลัก",
        emojiName: "ui_back",
        style: ButtonStyle.Secondary,
      }),
    );
  }
  navButtons.push(
    buildCleanButton({
      customId: encodeGlennId("prev", { ...state, page: Math.max(1, query.page - 1) }),
      emojiName: "ui_prev",
      fallbackLabel: "<",
      style: ButtonStyle.Secondary,
      disabled: query.page <= 1,
    }),
    new ButtonBuilder()
      .setCustomId(encodeGlennId("pg", state))
      .setLabel(`หน้า ${query.page}/${query.totalPages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    buildCleanButton({
      customId: encodeGlennId("next", {
        ...state,
        page: Math.min(query.totalPages, query.page + 1),
      }),
      emojiName: "ui_next",
      fallbackLabel: ">",
      style: ButtonStyle.Secondary,
      disabled: query.page >= query.totalPages,
    }),
    buildCloseButton(),
  );
  container.addActionRowComponents(new ActionRowBuilder().addComponents(...navButtons));

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `-# อัปเดต <t:${fetchedUnix}:R> • ปิดอัตโนมัติ <t:${autoDeleteUnix}:R> หากไม่มีการกด`,
    ),
  );

  return {
    flags: ephemeral
      ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      : MessageFlags.IsComponentsV2,
    components: [container],
    files: [attachment],
  };
}

export async function buildGlennItemPayload(
  dataset,
  item,
  { category = "all", subcategory = "all", page = 1, search = "", ephemeral = false } = {},
) {
  const safeCat = normalizeGlennCategory(category);
  const safeSub = normalizeGlennSubcategory(safeCat, subcategory);
  queueItemEmojisInBackground([item.id]);
  const jpgBuffer = await renderGlennItemDetailImage(item, dataset);

  const fileName = "glenn-item.jpg";
  const attachment = new AttachmentBuilder(jpgBuffer, { name: fileName });

  const itemTextEmoji = getItemEmojiText(item.id);
  const doughTextEmoji = getCustomEmojiText("pp_dough");
  const itemSelectEmoji = getItemComponentEmoji(item.id);
  const autoDeleteUnix = nextAutoDeleteUnix();

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${itemTextEmoji ? `${itemTextEmoji} ` : ""}**${item.nameTh}** • ${doughTextEmoji ? `${doughTextEmoji} ` : ""}**${item.price.toLocaleString("en-US")}** • มีขาย **${item.planetCount.toLocaleString("en-US")}** ดาว`,
      ),
    )
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${fileName}`)
          .setDescription(item.nameTh),
      ),
    );

  const topPlanets = item.planets.slice(0, 25);
  if (topPlanets.length > 0) {
    const planetSelect = new StringSelectMenuBuilder()
      .setCustomId(`gli:copy:${item.id}`)
      .setPlaceholder("เลือกรหัสดาวเพื่อคัดลอก ID...")
      .addOptions(
        topPlanets.map((p, idx) => {
          const stockText = p.stock !== null ? ` • เหลือ ${p.stock} ชิ้น` : "";
          const hotText = p.hot ? " • HOT" : "";
          const opt = {
            label: `${idx + 1}. ${p.code}`,
            description: `ราคา ${p.price.toLocaleString("en-US")} เงินโด${stockText}${hotText}`.slice(0, 100),
            value: p.code,
          };
          if (itemSelectEmoji) opt.emoji = itemSelectEmoji;
          return opt;
        }),
      );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(planetSelect));
  }

  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      buildCleanButton({
        customId: `gli:back:${safeCat}:${safeSub}:${page}:${sanitizeSearch(search)}`.slice(0, 100),
        label: "กลับหน้าร้าน",
        emojiName: "ui_back",
        style: ButtonStyle.Secondary,
      }),
      buildCloseButton(),
    ),
  );

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `-# ปิดอัตโนมัติ <t:${autoDeleteUnix}:R> หากไม่มีการกด`,
    ),
  );

  return {
    flags: ephemeral
      ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      : MessageFlags.IsComponentsV2,
    components: [container],
    files: [attachment],
  };
}

export function buildCopyPlanetCodePayload({ code, title, detailLine, resetUnix }) {
  const copyEmoji = getCustomEmojiText("ui_copy");
  const resetText = resetUnix ? `\nเปลี่ยนรอบ <t:${resetUnix}:R>` : "";
  const autoDeleteUnix = nextAutoDeleteUnix();

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${copyEmoji ? `${copyEmoji} ` : ""}**คัดลอกรหัสดาว (${ASIA_SERVER.label})**\n**${title}**${detailLine ? ` — ${detailLine}` : ""}\n\`\`\`\n${code}\n\`\`\`${resetText}\n-# ปิดอัตโนมัติ <t:${autoDeleteUnix}:R>`,
      ),
    )
    .addActionRowComponents(new ActionRowBuilder().addComponents(buildCloseButton()));

  return {
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    components: [container],
  };
}

export function buildGlennSearchModal({ category, subcategory = "all" }) {
  const safeCat = normalizeGlennCategory(category);
  const safeSub = normalizeGlennSubcategory(safeCat, subcategory);
  const modal = new ModalBuilder()
    .setCustomId(`gl:modal:${safeCat}:${safeSub}`)
    .setTitle("ค้นหาสินค้าในร้านของเกล็น");

  const input = new TextInputBuilder()
    .setCustomId("glenn_search")
    .setLabel("ชื่อสินค้า (ไทยหรืออังกฤษ)")
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(28)
    .setPlaceholder("เช่น เมล็ดข้าว, โซฟา, เสื้อ, milk");

  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

export function buildErrorPayload(message) {
  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`**เกิดข้อผิดพลาด**\n${message}`),
  );

  return {
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    components: [container],
  };
}

// ═══════════════════════════════════════════════════════════════════════
// 3. ENCYCLOPEDIA (/ดัชนี) — Embed 1 Home Buttons -> Subcategory Buttons -> Multi-Page Detail Carousel
// ═══════════════════════════════════════════════════════════════════════
function prefetchAdjacentWikiPages(dataset, { category, search, page, totalPages }) {
  const pagesToWarm = [page + 1, page + 2, page - 1].filter(
    (p) => p >= 1 && p <= totalPages && p !== page,
  );
  for (const nextPage of pagesToWarm) {
    const nextQ = queryEncyclopedia(dataset, {
      category,
      search,
      page: nextPage,
      pageSize: 6,
    });
    if (nextPage === page + 1 || nextPage === page - 1) {
      void renderWikiGridImage(nextQ.items).catch(() => {});
    }
  }
}

export async function prewarmEncyclopediaViews(dataset) {
  try {
    await renderWikiHomeImage(dataset);
    for (const cat of ["fish", "crops", "recipes"]) {
      const q = queryEncyclopedia(dataset, { category: cat, search: "", page: 1, pageSize: 6 });
      if (q.items.length > 0) await renderWikiGridImage(q.items);
    }
  } catch {
    // Ignore background prewarm failures
  }
}

/**
 * Embed 1 — Home Screen of /ดัชนี:
 * Shows the 6 Main Omni-Journal Groups matching the user's screenshot + 6 Category Buttons!
 */
export async function buildEncyclopediaHomePayload(dataset, { ephemeral = false } = {}) {
  const jpgBuffer = await renderWikiHomeImage(dataset);
  const fileName = "wiki-home.jpg";
  const attachment = new AttachmentBuilder(jpgBuffer, { name: fileName });

  const bookEmoji = getCustomEmojiText("pp_book");
  const autoDeleteUnix = nextAutoDeleteUnix();

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${bookEmoji ? `${bookEmoji} ` : ""}**ดัชนี Petit Planet** • เลือกหมวดหมู่ที่ต้องการ (${dataset.entries.length.toLocaleString("en-US")} รายการ)`,
      ),
    )
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${fileName}`)
          .setDescription("หมวดหมู่หลักดัชนี Petit Planet 6 หมวด"),
      ),
    );

  // 6 Main Group Buttons (2 rows of 3 — NO dropdown!)
  const grpButtons = WIKI_GROUPS.map((grp) =>
    buildCleanButton({
      customId: `wk:grp:${grp.id}`,
      label: grp.label,
      emojiName: grp.emojiName,
      style: ButtonStyle.Secondary,
    }),
  );
  container.addActionRowComponents(new ActionRowBuilder().addComponents(...grpButtons.slice(0, 3)));
  container.addActionRowComponents(new ActionRowBuilder().addComponents(...grpButtons.slice(3, 6)));

  // Search All + Close
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      buildCleanButton({
        customId: "wk:srch:all:1:",
        label: "ค้นหาทั้งหมด",
        emojiName: "ui_search",
        style: ButtonStyle.Secondary,
      }),
      buildCloseButton(),
    ),
  );

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `-# ปิดอัตโนมัติ <t:${autoDeleteUnix}:R> หากไม่มีการกด`,
    ),
  );

  return {
    flags: ephemeral
      ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      : MessageFlags.IsComponentsV2,
    components: [container],
    files: [attachment],
  };
}

/**
 * Step 2 — Subcategory Grid Screen (6 items per page):
 * Uses Subcategory Buttons (NO category dropdown!), Item Picker (#1–#6), Pagination, Back to Home, and Close.
 */
export async function buildEncyclopediaGridPayload(
  dataset,
  { category = "fish", search = "", page = 1, ephemeral = false } = {},
) {
  const query = queryEncyclopedia(dataset, { category, search, page, pageSize: 6 });
  prefetchAdjacentWikiPages(dataset, query);

  const jpgBuffer = await renderWikiGridImage(query.items);
  const fileName = "wiki-grid.jpg";
  const attachment = new AttachmentBuilder(jpgBuffer, { name: fileName });

  const catMeta =
    WIKI_CATEGORIES.find((c) => c.id === query.category) ?? WIKI_CATEGORIES[0];
  const parentGroup = getWikiGroupByCategory(query.category);
  const headerEmoji = getCustomEmojiText(catMeta.emojiName);
  const autoDeleteUnix = nextAutoDeleteUnix();
  const searchNote = query.search ? ` • ค้นหา "${query.search}"` : "";

  const state = {
    category: query.category,
    page: query.page,
    search: query.search,
  };

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${headerEmoji ? `${headerEmoji} ` : ""}**ดัชนี Petit Planet** • ${catMeta.fullLabel}${searchNote} (${query.totalItems.toLocaleString("en-US")} รายการ)`,
      ),
    )
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${fileName}`)
          .setDescription(`ดัชนี ${catMeta.fullLabel} หน้า ${query.page}/${query.totalPages}`),
      ),
    );

  // Item Picker Dropdown (#1–#6) to inspect full multi-page web details
  if (query.items.length > 0) {
    const itemSelect = new StringSelectMenuBuilder()
      .setCustomId(encodeWikiId("pick", state))
      .setPlaceholder("เลือกรายการ (#1–#6) เพื่อดูข้อมูลเต็มจากเว็บ...")
      .addOptions(
        query.items.map((entry, idx) => {
          const descParts = [entry.subGroup];
          if (entry.badgeText && entry.badgeText !== entry.subGroup) {
            descParts.push(entry.badgeText);
          }
          if (entry.price > 0) descParts.push(`${entry.priceText} เงินโด`);
          const opt = {
            label: `#${idx + 1} ${entry.nameTh}`.slice(0, 100),
            description: descParts.join(" • ").slice(0, 100),
            value: String(entry.idx),
          };
          const emoji = getComponentEmoji(entry.emojiName);
          if (emoji) opt.emoji = emoji;
          return opt;
        }),
      );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(itemSelect));
  }

  // Subcategory Buttons (when inside a multi-subcategory group like สิ่งมีชีวิต / พืช / เครื่องแต่งกาย)
  if (parentGroup && parentGroup.subIds.length > 1) {
    const subButtons = parentGroup.subIds.map((subId) => {
      const subMeta = WIKI_CATEGORIES.find((c) => c.id === subId);
      const count = dataset.counts?.[subId] ?? 0;
      return buildCleanButton({
        customId: `wk:sub:${subId}:${sanitizeSearch(query.search)}`.slice(0, 100),
        label: `${subMeta.label} (${count})`,
        emojiName: subMeta.emojiName,
        style: subId === query.category ? ButtonStyle.Primary : ButtonStyle.Secondary,
      });
    });
    container.addActionRowComponents(new ActionRowBuilder().addComponents(...subButtons));
  }

  // Pagination + Search
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      buildCleanButton({
        customId: encodeWikiId("prev", { ...state, page: Math.max(1, query.page - 1) }),
        emojiName: "ui_prev",
        fallbackLabel: "<",
        style: ButtonStyle.Secondary,
        disabled: query.page <= 1,
      }),
      new ButtonBuilder()
        .setCustomId(encodeWikiId("pg", state))
        .setLabel(`หน้า ${query.page}/${query.totalPages}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      buildCleanButton({
        customId: encodeWikiId("next", {
          ...state,
          page: Math.min(query.totalPages, query.page + 1),
        }),
        emojiName: "ui_next",
        fallbackLabel: ">",
        style: ButtonStyle.Secondary,
        disabled: query.page >= query.totalPages,
      }),
      query.search
        ? buildCleanButton({
            customId: `wk:clr:${query.category}`,
            label: "ล้างค้นหา",
            emojiName: "ui_clear",
            style: ButtonStyle.Secondary,
          })
        : buildCleanButton({
            customId: encodeWikiId("srch", state),
            label: "ค้นหา",
            emojiName: "ui_search",
            style: ButtonStyle.Secondary,
          }),
    ),
  );

  // Back to Home + Refresh + Close
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      buildCleanButton({
        customId: "wk:home",
        label: "หมวดหลัก",
        emojiName: "ui_back",
        style: ButtonStyle.Secondary,
      }),
      buildCleanButton({
        customId: encodeWikiId("ref", state),
        label: "รีเฟรช",
        emojiName: "ui_refresh",
        style: ButtonStyle.Secondary,
      }),
      buildCloseButton(),
    ),
  );

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `-# ปิดอัตโนมัติ <t:${autoDeleteUnix}:R> หากไม่มีการกด`,
    ),
  );

  return {
    flags: ephemeral
      ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      : MessageFlags.IsComponentsV2,
    components: [container],
    files: [attachment],
  };
}

/**
 * Step 3 — Pixel-Exact Live Web Detail Multi-Page Carousel (< / > buttons flip across ALL panels
 * directly screenshotted from gameta.gg: ภาพรวม, ที่อยู่และราคา, ภารกิจแกลลอรีโอมนิ, วัตถุดิบ,
 * คุณภาพการทำอาหาร, วิธีได้รับ, ชิ้นส่วนชุด, เรื่องราว ฯลฯ — with Canvas fallback if browser absent)!
 */
export async function buildEncyclopediaDetailPayload(
  entry,
  fallbackDetailDoc,
  { detailPage = 0, category = "all", page = 1, search = "", ephemeral = false, forceRefresh = false } = {},
) {
  let capturedDoc = null;
  try {
    capturedDoc = await captureWikiDetailPanels(entry, { forceRefresh });
  } catch {
    capturedDoc = null;
  }

  const useCaptured = Boolean(capturedDoc?.pages?.length > 0);
  const resolvedFallback =
    !useCaptured && !fallbackDetailDoc
      ? await getEncyclopediaItemDetail(entry).catch(() => null)
      : fallbackDetailDoc;
  const pages = useCaptured
    ? capturedDoc.pages
    : resolvedFallback?.pages?.length > 0
      ? resolvedFallback.pages
      : [{ kind: "hero", tabTitle: "ภาพรวม" }];

  const safeDetailPage = Math.min(Math.max(0, detailPage), pages.length - 1);
  const currentTab = pages[safeDetailPage]?.tabTitle || "ภาพรวม";

  let jpgBuffer;
  if (useCaptured) {
    jpgBuffer = pages[safeDetailPage].imageBuffer;
  } else {
    if (safeDetailPage + 1 < pages.length) {
      void renderWikiDetailPageImage(entry, resolvedFallback, safeDetailPage + 1).catch(() => {});
    }
    if (safeDetailPage - 1 >= 0) {
      void renderWikiDetailPageImage(entry, resolvedFallback, safeDetailPage - 1).catch(() => {});
    }
    jpgBuffer = await renderWikiDetailPageImage(entry, resolvedFallback, safeDetailPage);
  }

  const fileName = `wiki-detail-p${safeDetailPage}.jpg`;
  const attachment = new AttachmentBuilder(jpgBuffer, { name: fileName });

  const emoji = getCustomEmojiText(entry.emojiName);
  const autoDeleteUnix = nextAutoDeleteUnix();
  const cat = normalizeWikiCategory(category);
  const gridPage = Math.max(1, page);
  const cleanSearch = sanitizeSearch(search);

  const container = new ContainerBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `${emoji ? `${emoji} ` : ""}**${entry.nameTh}** • ${entry.groupLabel} (${entry.catLabel}) — **${currentTab}**`,
      ),
    )
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(`attachment://${fileName}`)
          .setDescription(`${entry.nameTh} — ${currentTab}`),
      ),
    );

  // Left / Right Carousel Row when item has multiple web sections
  if (pages.length > 1) {
    const prevPage = Math.max(0, safeDetailPage - 1);
    const nextPage = Math.min(pages.length - 1, safeDetailPage + 1);

    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(
        buildCleanButton({
          customId: `wkd:p1:${entry.idx}:${prevPage}:${cat}:${gridPage}:${cleanSearch}`.slice(0, 100),
          emojiName: "ui_prev",
          fallbackLabel: "<",
          style: ButtonStyle.Secondary,
          disabled: safeDetailPage <= 0,
        }),
        new ButtonBuilder()
          .setCustomId(`wkd:ind:${entry.idx}:${safeDetailPage}`)
          .setLabel(`${safeDetailPage + 1}/${pages.length} • ${currentTab}`.slice(0, 80))
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        buildCleanButton({
          customId: `wkd:p2:${entry.idx}:${nextPage}:${cat}:${gridPage}:${cleanSearch}`.slice(0, 100),
          emojiName: "ui_next",
          fallbackLabel: ">",
          style: ButtonStyle.Secondary,
          disabled: safeDetailPage >= pages.length - 1,
        }),
      ),
    );
  }

  // Back + Home + Close
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      buildCleanButton({
        customId: `wkd:back:${cat}:${gridPage}:${cleanSearch}`.slice(0, 100),
        label: "กลับหน้ารายการ",
        emojiName: "ui_back",
        style: ButtonStyle.Secondary,
      }),
      buildCleanButton({
        customId: "wk:home",
        label: "หมวดหลัก",
        emojiName: "pp_book",
        style: ButtonStyle.Secondary,
      }),
      buildCloseButton(),
    ),
  );

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `-# ปิดอัตโนมัติ <t:${autoDeleteUnix}:R> หากไม่มีการกด`,
    ),
  );

  return {
    flags: ephemeral
      ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      : MessageFlags.IsComponentsV2,
    components: [container],
    files: [attachment],
  };
}

export function buildEncyclopediaSearchModal({ category }) {
  const modal = new ModalBuilder()
    .setCustomId(`wk:modal:${normalizeWikiCategory(category)}`)
    .setTitle("ค้นหาข้อมูลในดัชนี Petit Planet");

  const input = new TextInputBuilder()
    .setCustomId("wiki_search")
    .setLabel("ชื่อปลา แมลง พืช สูตรอาหาร เฟอร์นิเจอร์...")
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(28)
    .setPlaceholder("เช่น ปลาคาร์ป, ลิลลี่, ชา, เตียง");

  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}
