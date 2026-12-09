import "dotenv/config";
import { Client, Events, GatewayIntentBits, MessageFlags } from "discord.js";

import { WIKI_GROUPS, normalizeGlennCategory, normalizeWikiCategory } from "./constants.mjs";
import { deploySlashCommands } from "./deploy-commands.mjs";
import {
  getCustomEmojiText,
  getItemEmojiText,
  loadCachedEmojis,
  syncBaseApplicationEmojis,
} from "./service/emojis.mjs";
import {
  getEncyclopediaData,
  getEncyclopediaItemDetail,
  queryEncyclopedia,
} from "./service/encyclopedia.mjs";
import {
  getAsiaMarketData,
  queryGlennItems,
  startMarketAutoRefresh,
  getLiveAsiaMarketData,
  resolveMarketPlanetCopy,
  resolveGlennPlanetCopy,
} from "./service/greenmarket.mjs";
import {
  AUTO_DELETE_SECONDS,
  buildCopyPlanetCodePayload,
  buildEncyclopediaDetailPayload,
  buildEncyclopediaGridPayload,
  buildEncyclopediaHomePayload,
  buildEncyclopediaSearchModal,
  buildErrorPayload,
  buildGlennGridPayload,
  buildGlennItemPayload,
  buildGlennSearchModal,
  buildGreenMarketPayload,
  decodeCustomId,
  prewarmEncyclopediaViews,
  prewarmMarketViews,
} from "./ui/componentsV2.mjs";
import { ensureWebFonts } from "./ui/cardRenderer.mjs";
import {
  closeWebCaptureBrowser,
  warmWebCaptureBrowser,
} from "./ui/webPanelCapture.mjs";

const AUTO_DELETE_MS = AUTO_DELETE_SECONDS * 1000;
const MODAL_GRACE_MS = Math.max(AUTO_DELETE_MS, 90_000);
const IGNORABLE_DISCORD_CODES = new Set([10008, 10062, 40060]);

const autoDeleteTimers = new Map(); // messageId -> timer
const autoDeleteHandlers = new Map(); // messageId -> deleteFn
const closedMessages = new Set(); // recently deleted/closed messageIds

function markMessageClosed(messageId) {
  if (!messageId) return;
  closedMessages.add(messageId);
  autoDeleteHandlers.delete(messageId);
  const cleanup = setTimeout(() => closedMessages.delete(messageId), 60_000);
  cleanup.unref?.();
}

function clearAutoDelete(messageId, { dropHandler = false } = {}) {
  if (!messageId) return;
  const existing = autoDeleteTimers.get(messageId);
  if (existing) {
    clearTimeout(existing);
    autoDeleteTimers.delete(messageId);
  }
  if (dropHandler) {
    autoDeleteHandlers.delete(messageId);
  }
}

function touchAutoDelete(messageId, deleteFn, delayMs = AUTO_DELETE_MS) {
  if (!messageId || closedMessages.has(messageId)) return;
  const effectiveDeleteFn = deleteFn ?? autoDeleteHandlers.get(messageId);
  clearAutoDelete(messageId);
  if (!effectiveDeleteFn) return;

  autoDeleteHandlers.set(messageId, effectiveDeleteFn);
  const timer = setTimeout(async () => {
    autoDeleteTimers.delete(messageId);
    markMessageClosed(messageId);
    try {
      await effectiveDeleteFn();
    } catch {
      // Ignore already-deleted or expired message errors
    }
  }, delayMs);
  timer.unref?.();
  autoDeleteTimers.set(messageId, timer);
}

async function deleteInteractionMessage(interaction) {
  markMessageClosed(interaction.message?.id);
  try {
    await interaction.deleteReply();
    return;
  } catch {
    // Fallback to direct channel message deletion
  }
  try {
    if (interaction.message?.deletable) {
      await interaction.message.delete();
    }
  } catch {
    // Ignore if already deleted
  }
}

/**
 * Single-round-trip fast interaction updater:
 * - Cancels any pending auto-delete timer BEFORE async work so the message cannot be
 *   auto-deleted mid-click (prevents DiscordAPIError[10008]: Unknown Message).
 * - Responds in 1 HTTP call (`interaction.update`) when ready within 850ms.
 * - Automatically falls back to `deferUpdate` + `editReply` if slow (e.g. cold web detail fetch).
 */
async function fastUpdateInteraction(interaction, buildPayloadFn) {
  const messageId = interaction.message?.id;
  clearAutoDelete(messageId);

  if (messageId && closedMessages.has(messageId)) {
    return false;
  }

  let deferred = false;
  let deferPromise = null;

  const timer = setTimeout(() => {
    if (messageId && closedMessages.has(messageId)) return;
    deferred = true;
    deferPromise = interaction.deferUpdate().catch(() => {});
  }, 850);

  try {
    const payload = await buildPayloadFn();
    clearTimeout(timer);

    if (messageId && closedMessages.has(messageId)) {
      return false;
    }

    const body = {
      flags: MessageFlags.IsComponentsV2,
      components: payload.components,
      files: payload.files,
    };

    if (!deferred) {
      await interaction.update(body);
    } else {
      await deferPromise;
      await interaction.editReply(body);
    }
    return true;
  } catch (error) {
    clearTimeout(timer);
    if (deferPromise) await deferPromise;
    if (error?.code === 10008) {
      markMessageClosed(messageId);
    } else {
      touchAutoDelete(messageId, null);
    }
    throw error;
  }
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once(Events.ClientReady, async (readyClient) => {
  console.log(
    `บอทพร้อมใช้งานแล้ว: ${readyClient.user.tag} (เอเชีย • ปิดอัตโนมัติ ${AUTO_DELETE_SECONDS} วิ)`,
  );

  await Promise.all([loadCachedEmojis(), ensureWebFonts()]);
  const clientId = process.env.DISCORD_CLIENT_ID || readyClient.application.id;

  startMarketAutoRefresh({
    intervalMs: 45_000,
    onUpdated: (ds) => prewarmMarketViews(ds),
  });
  void warmWebCaptureBrowser();
  void getEncyclopediaData()
    .then((wiki) => prewarmEncyclopediaViews(wiki))
    .catch(() => {});

  if (String(process.env.AUTO_SYNC_EMOJIS ?? "true").toLowerCase() === "true") {
    try {
      const res = await syncBaseApplicationEmojis({
        token: process.env.DISCORD_TOKEN,
        clientId,
      });
      console.log(
        `ซิงก์ไอคอนเว็บ + ไอคอนปุ่ม Minimal สำเร็จ: ใหม่ ${res.uploaded}, มีอยู่แล้ว ${res.reused}, รวม ${res.total} ตัว`,
      );
      if (res.failed.length > 0) {
        console.warn("บางไอคอนอัปโหลดไม่สำเร็จ:", res.failed);
      }
    } catch (error) {
      console.error("ซิงก์ Custom Emoji อัตโนมัติไม่สำเร็จ:", error.message);
    }
  }

  if (String(process.env.AUTO_DEPLOY_COMMANDS ?? "true").toLowerCase() === "true") {
    try {
      await deploySlashCommands({
        token: process.env.DISCORD_TOKEN,
        clientId,
        guildId: process.env.DISCORD_GUILD_ID,
      });
    } catch (error) {
      console.error("ลงทะเบียน Slash Command อัตโนมัติไม่สำเร็จ:", error.message);
    }
  }
});

async function handleAutocomplete(interaction) {
  const focused = interaction.options.getFocused(true);
  if (focused.name !== "ค้นหา") return;

  if (interaction.commandName === "ร้านของเกล็น") {
    const category = normalizeGlennCategory(interaction.options.getString("หมวดหมู่"));
    const dataset = await getAsiaMarketData();
    const { items } = queryGlennItems(dataset, {
      category,
      search: focused.value,
      page: 1,
      pageSize: 25,
    });

    await interaction.respond(
      items.map((item) => ({
        name: `${item.nameTh} (${item.price} เงินโด • ${item.planetCount} ดาว)`.slice(0, 100),
        value: item.nameTh.slice(0, 28),
      })),
    );
    return;
  }

  if (interaction.commandName === "ดัชนี") {
    const category = normalizeWikiCategory(interaction.options.getString("หมวดหมู่"));
    const wiki = await getEncyclopediaData();
    const { items } = queryEncyclopedia(wiki, {
      category,
      search: focused.value,
      page: 1,
      pageSize: 25,
    });

    await interaction.respond(
      items.map((entry) => ({
        name: `${entry.nameTh} (${entry.catLabel}${entry.price > 0 ? ` • ${entry.priceText}` : ""})`.slice(0, 100),
        value: entry.nameTh.slice(0, 28),
      })),
    );
  }
}

async function handleChatInputCommand(interaction) {
  const isPrivate = interaction.options.getBoolean("ส่วนตัว") ?? false;

  if (interaction.commandName === "ตลาดสด") {
    await interaction.deferReply(
      isPrivate ? { flags: MessageFlags.Ephemeral } : undefined,
    );
    const dataset = await getAsiaMarketData();
    const payload = await buildGreenMarketPayload(dataset, { ephemeral: false });
    const replyMsg = await interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: payload.components,
      files: payload.files,
    });
    touchAutoDelete(replyMsg.id, () => deleteInteractionMessage(interaction));
    return;
  }

  if (interaction.commandName === "ร้านของเกล็น") {
    const category = normalizeGlennCategory(interaction.options.getString("หมวดหมู่"));
    const search = interaction.options.getString("ค้นหา") ?? "";

    await interaction.deferReply(
      isPrivate ? { flags: MessageFlags.Ephemeral } : undefined,
    );
    const dataset = await getAsiaMarketData();

    if (search.trim().length > 0) {
      const exact = dataset.glenn.items.find(
        (it) =>
          it.nameTh.toLowerCase() === search.trim().toLowerCase() ||
          it.nameEn.toLowerCase() === search.trim().toLowerCase(),
      );
      if (exact) {
        const detailPayload = await buildGlennItemPayload(dataset, exact, {
          category,
          page: 1,
          search: "",
          ephemeral: false,
        });
        const replyMsg = await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: detailPayload.components,
          files: detailPayload.files,
        });
        touchAutoDelete(replyMsg.id, () => deleteInteractionMessage(interaction));
        return;
      }
    }

    const payload = await buildGlennGridPayload(dataset, {
      category,
      search,
      page: 1,
      ephemeral: false,
    });
    const replyMsg = await interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: payload.components,
      files: payload.files,
    });
    touchAutoDelete(replyMsg.id, () => deleteInteractionMessage(interaction));
    return;
  }

  if (interaction.commandName === "ดัชนี") {
    const rawCat = interaction.options.getString("หมวดหมู่");
    const search = interaction.options.getString("ค้นหา") ?? "";

    await interaction.deferReply(
      isPrivate ? { flags: MessageFlags.Ephemeral } : undefined,
    );
    const wiki = await getEncyclopediaData();

    // If user didn't specify category or search -> open Embed 1 Home Screen (6 Main Buttons)!
    if (!rawCat && search.trim().length === 0) {
      const homePayload = await buildEncyclopediaHomePayload(wiki, { ephemeral: false });
      const replyMsg = await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: homePayload.components,
        files: homePayload.files,
      });
      touchAutoDelete(replyMsg.id, () => deleteInteractionMessage(interaction));
      return;
    }

    const category = normalizeWikiCategory(rawCat);
    if (search.trim().length > 0) {
      const exact = wiki.entries.find(
        (e) =>
          (category === "all" || e.cat === category) &&
          (e.nameTh.toLowerCase() === search.trim().toLowerCase() ||
            e.nameEn.toLowerCase() === search.trim().toLowerCase()),
      );
      if (exact) {
        const detailPayload = await buildEncyclopediaDetailPayload(exact, null, {
          detailPage: 0,
          category: exact.cat,
          page: 1,
          search: "",
          ephemeral: false,
        });
        const replyMsg = await interaction.editReply({
          flags: MessageFlags.IsComponentsV2,
          components: detailPayload.components,
          files: detailPayload.files,
        });
        touchAutoDelete(replyMsg.id, () => deleteInteractionMessage(interaction));
        return;
      }
    }

    const payload = await buildEncyclopediaGridPayload(wiki, {
      category,
      search,
      page: 1,
      ephemeral: false,
    });
    const replyMsg = await interaction.editReply({
      flags: MessageFlags.IsComponentsV2,
      components: payload.components,
      files: payload.files,
    });
    touchAutoDelete(replyMsg.id, () => deleteInteractionMessage(interaction));
  }
}

async function handleButtonInteraction(interaction) {
  const parsed = decodeCustomId(interaction.customId);
  if (!parsed) return;

  const messageId = interaction.message?.id;

  // Close button ("ปิด")
  if (parsed.ns === "ui" && parsed.action === "close") {
    clearAutoDelete(messageId, { dropHandler: true });
    markMessageClosed(messageId);
    try {
      await interaction.deferUpdate();
    } catch (error) {
      if (IGNORABLE_DISCORD_CODES.has(error?.code)) return;
      throw error;
    }
    await deleteInteractionMessage(interaction);
    return;
  }

  // Pause pending auto-delete immediately while processing this click
  clearAutoDelete(messageId);
  if (messageId && closedMessages.has(messageId)) return;

  // Green Market refresh
  if (parsed.ns === "gm") {
    await fastUpdateInteraction(interaction, async () => {
      const dataset = await getAsiaMarketData({ forceRefresh: parsed.action === "ref" });
      return buildGreenMarketPayload(dataset, { ephemeral: false });
    });
    touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
    return;
  }

  // Glenn's Goods grid buttons (including Category Buttons `catb`)
  if (parsed.ns === "gl") {
    if (parsed.action === "srch") {
      // Keep message alive longer while user types in the search modal
      touchAutoDelete(messageId, null, MODAL_GRACE_MS);
      await interaction.showModal(buildGlennSearchModal(parsed));
      return;
    }

    await fastUpdateInteraction(interaction, async () => {
      const forceRefresh = parsed.action === "ref";
      const search = parsed.action === "clr" ? "" : parsed.search;
      const dataset = await getAsiaMarketData({ forceRefresh });
      return buildGlennGridPayload(dataset, {
        category: parsed.category,
        subcategory: parsed.subcategory,
        search,
        page: parsed.page,
        ephemeral: false,
      });
    });
    touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
    return;
  }

  // Glenn's Goods Item Detail buttons
  if (parsed.ns === "gli") {
    await fastUpdateInteraction(interaction, async () => {
      const forceRefresh = parsed.action === "ref";
      const dataset = await getAsiaMarketData({ forceRefresh });

      if (parsed.action === "back") {
        return buildGlennGridPayload(dataset, {
          category: parsed.category,
          subcategory: parsed.subcategory,
          search: parsed.search,
          page: parsed.page,
          ephemeral: false,
        });
      }

      const item = dataset.glenn.itemById.get(parsed.itemId);
      if (!item) {
        return buildGlennGridPayload(dataset, {
          category: parsed.category,
          subcategory: parsed.subcategory,
          page: parsed.page,
          ephemeral: false,
        });
      }

      return buildGlennItemPayload(dataset, item, {
        category: parsed.category,
        subcategory: parsed.subcategory,
        page: parsed.page,
        ephemeral: false,
      });
    });
    touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
    return;
  }

  // Encyclopedia (/ดัชนี) Home / Group / Subcategory / Grid controls
  if (parsed.ns === "wk") {
    if (parsed.action === "srch") {
      touchAutoDelete(messageId, null, MODAL_GRACE_MS);
      await interaction.showModal(buildEncyclopediaSearchModal(parsed));
      return;
    }

    if (parsed.action === "home") {
      await fastUpdateInteraction(interaction, async () => {
        const wiki = await getEncyclopediaData();
        return buildEncyclopediaHomePayload(wiki, { ephemeral: false });
      });
      touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
      return;
    }

    if (parsed.action === "grp") {
      const grp = WIKI_GROUPS.find((g) => g.id === parsed.groupId);
      const firstSub = grp?.subIds?.[0] ?? "fish";
      await fastUpdateInteraction(interaction, async () => {
        const wiki = await getEncyclopediaData();
        return buildEncyclopediaGridPayload(wiki, {
          category: firstSub,
          search: "",
          page: 1,
          ephemeral: false,
        });
      });
      touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
      return;
    }

    await fastUpdateInteraction(interaction, async () => {
      const forceRefresh = parsed.action === "ref";
      const search = parsed.action === "clr" ? "" : parsed.search;
      const wiki = await getEncyclopediaData({ forceRefresh });
      return buildEncyclopediaGridPayload(wiki, {
        category: parsed.category,
        search,
        page: parsed.page,
        ephemeral: false,
      });
    });
    touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
    return;
  }

  // Encyclopedia (/ดัชนี) Multi-Page Detail Carousel (< / > & Back)
  if (parsed.ns === "wkd") {
    if (parsed.action === "back") {
      await fastUpdateInteraction(interaction, async () => {
        const wiki = await getEncyclopediaData();
        return buildEncyclopediaGridPayload(wiki, {
          category: parsed.category,
          search: parsed.search,
          page: parsed.page,
          ephemeral: false,
        });
      });
      touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
      return;
    }

    if (parsed.action === "pg") {
      await fastUpdateInteraction(interaction, async () => {
        const wiki = await getEncyclopediaData();
        const entry = wiki.entries[parsed.entryIdx];
        if (!entry) return buildEncyclopediaHomePayload(wiki, { ephemeral: false });
        return buildEncyclopediaDetailPayload(entry, null, {
          detailPage: parsed.detailPage,
          category: parsed.category,
          page: parsed.page,
          search: parsed.search,
          ephemeral: false,
        });
      });
      touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
    }
  }
}

async function replyToPlanetCopy(interaction, request) {
  // A live market check can outlast Discord's initial response window.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const send = async (payload) => {
    const { flags, ...body } = payload;
    const reply = await interaction.editReply({
      ...body,
      flags: flags & MessageFlags.IsComponentsV2,
    });
    touchAutoDelete(reply.id, () => interaction.deleteReply());
  };

  let dataset;
  try {
    dataset = await getLiveAsiaMarketData();
  } catch {
    await send(buildErrorPayload("เช็กข้อมูลตลาดล่าสุดไม่สำเร็จ จึงยังไม่ส่งรหัสเก่าให้ ลองกดคัดลอกอีกครั้งสักครู่ครับ"));
    return;
  }

  const dough = getCustomEmojiText("pp_dough");
  const money = dough ? `${dough} ` : "";
  const backup = "รหัสสำรอง (ดาวเดิมใช้ไม่ได้ตามข้อมูลล่าสุด) • ";

  if (request.kind === "market") {
    const match = resolveMarketPlanetCopy(dataset, request.itemId, request.code);
    if (!match) {
      await send(buildErrorPayload("ไม่พบดาวสำหรับพืชนี้ในข้อมูลล่าสุด ลองกด **รีเฟรช** ใน /ตลาดสด อีกครั้งครับ"));
      return;
    }
    const { crop, planet, price, replaced } = match;
    const cropEmoji = getCustomEmojiText(crop.emojiName);
    const pct = price.pct > 0 ? `+${price.pct}%` : `${price.pct}%`;
    await send(buildCopyPlanetCodePayload({
      code: planet.code,
      title: `${replaced ? backup : ""}${cropEmoji ? `${cropEmoji} ` : ""}${crop.nameTh}`,
      detailLine: `${money}**${price.coin.toLocaleString("en-US")}** (${pct})`,
      resetUnix: planet.resetPricesAt ?? dataset.resetPricesAt,
    }));
    return;
  }

  const match = resolveGlennPlanetCopy(dataset, request.itemId, request.code);
  if (!match) {
    await send(buildErrorPayload("ไม่พบดาวอื่นที่ลงขายสินค้านี้ในข้อมูลล่าสุด ลองเปิด /ร้านของเกล็น ใหม่อีกครั้งครับ"));
    return;
  }
  const { item, planet, replaced } = match;
  const emoji = getItemEmojiText(item.id);
  const stock = planet.stock === null ? " • ไม่ทราบสต็อก" : ` • เหลือ ${planet.stock} ชิ้น`;
  await send(buildCopyPlanetCodePayload({
    code: planet.code,
    title: `${replaced ? backup : ""}${emoji ? `${emoji} ` : ""}${item.nameTh}`,
    detailLine: `${money}**${planet.price.toLocaleString("en-US")}**${stock}${planet.hot ? " • HOT" : ""}`,
    resetUnix: planet.resetGlennAt ?? dataset.resetGlennAt,
  }));
}

async function handleSelectMenuInteraction(interaction) {
  const parsed = decodeCustomId(interaction.customId);
  if (!parsed) return;

  const messageId = interaction.message?.id;
  clearAutoDelete(messageId);
  if (messageId && closedMessages.has(messageId)) return;
  const selectedValue = interaction.values[0];

  // Both copy menus recheck the selected item against a fresh ASIA market list.
  if (parsed.action === "copy" && (parsed.ns === "gm" || parsed.ns === "gli")) {
    if (interaction.message?.deletable) {
      touchAutoDelete(messageId, () => interaction.message.delete());
    }
    const [cropId, cropCode] = String(selectedValue ?? "").split(":");
    const request = parsed.ns === "gm"
      ? { kind: "market", itemId: Number(cropId), code: cropCode }
      : { kind: "glenn", itemId: parsed.itemId, code: String(selectedValue ?? "") };
    await replyToPlanetCopy(interaction, request);
    return;
  }

  // Glenn's Goods Item Picker dropdown (#1..#6)
  if (parsed.ns === "gl" && parsed.action === "pick") {
    const itemId = Number(selectedValue);
    const dataset = await getAsiaMarketData();
    const item = dataset.glenn.itemById.get(itemId);
    if (!item) {
      await interaction.reply(
        buildErrorPayload("ไม่พบสินค้านี้ในรอบล่าสุด กรุณากด **รีเฟรช**"),
      );
      return;
    }
    await fastUpdateInteraction(interaction, () =>
      buildGlennItemPayload(dataset, item, {
        category: parsed.category,
        subcategory: parsed.subcategory,
        page: parsed.page,
        search: parsed.search,
        ephemeral: false,
      }),
    );
    touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
    return;
  }

  // Encyclopedia (/ดัชนี) Item Picker (#1..#6) -> open pixel-exact multi-page web detail carousel!
  if (parsed.ns === "wk" && parsed.action === "pick") {
    const entryIdx = Number.parseInt(selectedValue, 10);
    await fastUpdateInteraction(interaction, async () => {
      const wiki = await getEncyclopediaData();
      const entry = wiki.entries[entryIdx];
      if (!entry) return buildEncyclopediaHomePayload(wiki, { ephemeral: false });
      return buildEncyclopediaDetailPayload(entry, null, {
        detailPage: 0,
        category: parsed.category,
        page: parsed.page,
        search: parsed.search,
        ephemeral: false,
      });
    });
    touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
  }
}

async function handleModalSubmit(interaction) {
  const parsed = decodeCustomId(interaction.customId);
  if (!parsed || parsed.action !== "modal") return;

  const messageId = interaction.message?.id;
  clearAutoDelete(messageId);
  if (messageId && closedMessages.has(messageId)) return;

  if (parsed.ns === "gl") {
    const search = interaction.fields.getTextInputValue("glenn_search").trim();
    await fastUpdateInteraction(interaction, async () => {
      const dataset = await getAsiaMarketData();
      return buildGlennGridPayload(dataset, {
        category: parsed.category,
        subcategory: parsed.subcategory,
        search,
        page: 1,
        ephemeral: false,
      });
    });
    touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
    return;
  }

  if (parsed.ns === "wk") {
    const search = interaction.fields.getTextInputValue("wiki_search").trim();
    await fastUpdateInteraction(interaction, async () => {
      const wiki = await getEncyclopediaData();
      return buildEncyclopediaGridPayload(wiki, {
        category: parsed.category,
        search,
        page: 1,
        ephemeral: false,
      });
    });
    touchAutoDelete(messageId, () => deleteInteractionMessage(interaction));
  }
}

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isAutocomplete()) {
      await handleAutocomplete(interaction);
    } else if (interaction.isChatInputCommand()) {
      await handleChatInputCommand(interaction);
    } else if (interaction.isButton()) {
      await handleButtonInteraction(interaction);
    } else if (interaction.isStringSelectMenu()) {
      await handleSelectMenuInteraction(interaction);
    } else if (interaction.isModalSubmit()) {
      await handleModalSubmit(interaction);
    }
  } catch (error) {
    if (error?.code === 10008) {
      // Message was already closed or auto-deleted right before this click reached Discord
      if (!interaction.isAutocomplete() && !interaction.replied && !interaction.deferred) {
        try {
          const notice = buildErrorPayload(
            "ข้อความนี้ถูกปิดหรือหมดเวลา 30 วิไปแล้ว กรุณาพิมพ์คำสั่งใหม่อีกครั้งครับ",
          );
          const res = await interaction.reply({ ...notice, withResponse: true });
          const noticeId = res?.resource?.message?.id ?? `expired_${interaction.id}`;
          touchAutoDelete(noticeId, () => interaction.deleteReply(), 6_000);
        } catch {
          // Ignore if interaction token also expired
        }
      }
      return;
    }

    if (IGNORABLE_DISCORD_CODES.has(error?.code)) {
      return;
    }

    console.error("Interaction error:", error);
    if (interaction.isAutocomplete()) return;
    const errPayload = buildErrorPayload(
      `ไม่สามารถโหลดข้อมูลได้ในขณะนี้ (${error.message})`,
    );
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(errPayload);
      } else {
        await interaction.reply(errPayload);
      }
    } catch {
      // Ignore expired interaction
    }
  }
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    await closeWebCaptureBrowser();
    process.exit(0);
  });
}

if (!process.env.DISCORD_TOKEN) {
  console.error("ไม่พบ DISCORD_TOKEN — กรุณาคัดลอก .env.example เป็น .env แล้วใส่ Token ของบอท");
  process.exit(1);
}

client.login(process.env.DISCORD_TOKEN);
