import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MessageFlags } from "discord.js";

import { getCommandJsonPayload } from "../src/commands/definitions.mjs";
import { getEncyclopediaData } from "../src/service/encyclopedia.mjs";
import { getAsiaMarketData, queryGlennItems } from "../src/service/greenmarket.mjs";
import {
  buildCopyPlanetCodePayload,
  buildEncyclopediaDetailPayload,
  buildEncyclopediaGridPayload,
  buildEncyclopediaHomePayload,
  buildEncyclopediaSearchModal,
  buildGlennGridPayload,
  buildGlennItemPayload,
  buildGlennSearchModal,
  buildGreenMarketPayload,
  decodeCustomId,
} from "../src/ui/componentsV2.mjs";
import {
  captureWikiDetailPanels,
  closeWebCaptureBrowser,
} from "../src/ui/webPanelCapture.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PREVIEW_DIR = resolve(__dirname, "../data");

function walkComponents(list, visitor) {
  for (const item of list) {
    visitor(item);
    if (Array.isArray(item.components)) walkComponents(item.components, visitor);
    if (item.accessory) walkComponents([item.accessory], visitor);
    if (Array.isArray(item.items)) walkComponents(item.items, visitor);
  }
}

function validateV2Payload(
  name,
  payload,
  { expectFile = false, expectClose = true, forbidCategoryDropdown = false } = {},
) {
  assert.ok(
    (payload.flags & MessageFlags.IsComponentsV2) === MessageFlags.IsComponentsV2,
    `${name}: missing MessageFlags.IsComponentsV2`,
  );
  assert.equal(payload.content, undefined, `${name}: must not include legacy content`);
  assert.equal(payload.embeds, undefined, `${name}: must not include legacy embeds`);
  assert.ok(Array.isArray(payload.components) && payload.components.length > 0);
  if (expectFile) {
    assert.ok(Array.isArray(payload.files) && payload.files.length === 1);
    assert.ok(Buffer.isBuffer(payload.files[0].attachment));
    assert.ok(payload.files[0].attachment.length > 5000);
  }

  const jsonComponents = payload.components.map((c) => c.toJSON());

  for (const root of jsonComponents) {
    if (root.type === 17) {
      assert.equal(root.accent_color, undefined, `${name}: must NOT set accent_color`);
    }
  }

  let count = 0;
  let hasClose = false;
  const customIds = new Set();

  walkComponents(jsonComponents, (node) => {
    count += 1;
    if (typeof node.custom_id === "string") {
      if (node.custom_id === "ui:close") hasClose = true;
      if (forbidCategoryDropdown && node.type === 3) {
        assert.ok(
          !node.custom_id.includes(":cat:"),
          `${name}: must NOT use dropdown for categories (${node.custom_id})`,
        );
      }
      assert.ok(
        node.custom_id.length <= 100,
        `${name}: custom_id > 100 chars (${node.custom_id.length}): ${node.custom_id}`,
      );
      assert.ok(!customIds.has(node.custom_id), `${name}: duplicate custom_id: ${node.custom_id}`);
      customIds.add(node.custom_id);
      assert.ok(
        decodeCustomId(node.custom_id) !== null,
        `${name}: custom_id failed to decode: ${node.custom_id}`,
      );
    }
    if (typeof node.content === "string") {
      assert.ok(node.content.length <= 4000, `${name}: TextDisplay > 4000 chars`);
    }
  });

  if (expectClose) assert.ok(hasClose, `${name}: missing Close button (ui:close)`);
  assert.ok(count <= 40, `${name}: exceeds Discord V2 40-component limit (${count})`);
  console.log(`  ✓ ${name}: ${count}/40 components, close=${hasClose}, no accent bar`);
}

try {
  console.log("Verifying Pixel-Exact Web Panel Capture + All 3 Commands...");

  const commands = getCommandJsonPayload();
  assert.equal(commands.length, 3);
  console.log(`  ✓ Commands (3): ${commands.map((c) => `/${c.name}`).join(", ")}`);

  const [dataset, wiki] = await Promise.all([getAsiaMarketData(), getEncyclopediaData()]);
  await mkdir(PREVIEW_DIR, { recursive: true });

  validateV2Payload("ตลาดสด", await buildGreenMarketPayload(dataset), { expectFile: true });
  validateV2Payload(
    "ร้านของเกล็น-grid(all)",
    await buildGlennGridPayload(dataset, { category: "all", page: 1 }),
    { expectFile: true, forbidCategoryDropdown: true },
  );
  for (const [cat, sub] of [
    ["seeds", "all"],
    ["seeds", "b10"],
    ["seeds", "b16"],
    ["general", "all"],
    ["general", "b100"],
    ["h2", "all"],
    ["h2", "f0"],
    ["h4", "all"],
    ["h4", "k12"],
    ["h5", "all"],
    ["h5", "top"],
    ["h5", "mid"],
    ["h5", "bot"],
    ["h5", "foot"],
  ]) {
    const q = queryGlennItems(dataset, { category: cat, subcategory: sub, page: 1, pageSize: 6 });
    assert.ok(q.totalItems > 0, `Glenn ${cat}:${sub} should have live items`);
    const payload = await buildGlennGridPayload(dataset, { category: cat, subcategory: sub, page: 1 });
    validateV2Payload(
      `ร้านของเกล็น-grid(${cat}:${sub}, ${q.totalItems})`,
      payload,
      { expectFile: true, forbidCategoryDropdown: true },
    );
    const allIds = [];
    walkComponents(payload.components.map((c) => c.toJSON()), (n) => {
      if (typeof n.custom_id === "string") allIds.push(n.custom_id);
    });
    assert.ok(
      !allIds.some((id) => id.startsWith("gl:srch:") || id.startsWith("gl:ref:") || id.startsWith("gl:clr:")),
      `Glenn ${cat}:${sub} must NOT have search/refresh buttons`,
    );
  }
  validateV2Payload(
    "ร้านของเกล็น-item(h5:mid)",
    await buildGlennItemPayload(dataset, dataset.glenn.items[0], {
      category: "h5",
      subcategory: "mid",
      page: 2,
    }),
    { expectFile: true },
  );
  // Verify customId round-trip for subcategory filters
  const decodedSub = decodeCustomId("gl:subb:h5:mid:เสื้อ");
  assert.deepEqual(decodedSub, {
    ns: "gl",
    action: "subb",
    category: "h5",
    subcategory: "mid",
    page: 1,
    search: "เสื้อ",
  });
  const decodedBack = decodeCustomId("gli:back:h5:mid:2:เสื้อ");
  assert.deepEqual(decodedBack, {
    ns: "gli",
    action: "back",
    category: "h5",
    subcategory: "mid",
    page: 2,
    search: "เสื้อ",
  });
  validateV2Payload(
    "copy-card",
    buildCopyPlanetCodePayload({
      code: dataset.bestThree[0].bestPlanet.code,
      title: dataset.bestThree[0].nameTh,
      detailLine: "24 (+100%)",
      resetUnix: dataset.resetPricesAt,
    }),
  );
  validateV2Payload("ดัชนี-home", await buildEncyclopediaHomePayload(wiki), {
    expectFile: true,
    forbidCategoryDropdown: true,
  });
  validateV2Payload(
    "ดัชนี-grid(fish)",
    await buildEncyclopediaGridPayload(wiki, { category: "fish", page: 1 }),
    { expectFile: true, forbidCategoryDropdown: true },
  );

  // Test the EXACT recipe from the user's screenshots: ชาหอมละมุน (Blissful Floral & Fruit Tea)
  const tea = wiki.byCategory.get("recipes")[0];
  const t0 = performance.now();
  const teaDoc = await captureWikiDetailPanels(tea, { forceRefresh: true });
  const coldMs = performance.now() - t0;
  assert.equal(teaDoc.pages.length, 4, `Expected 4 panels for ${tea.nameTh}, got ${teaDoc.pages.length}`);
  console.log(
    `  ✓ Pixel-exact capture (${tea.nameTh}): ${teaDoc.pages.length} panels in ${Math.round(coldMs)}ms -> [${teaDoc.pages.map((p) => p.tabTitle).join(" | ")}]`,
  );

  for (let i = 0; i < teaDoc.pages.length; i += 1) {
    const tFlip = performance.now();
    const payload = await buildEncyclopediaDetailPayload(tea, null, {
      detailPage: i,
      category: "recipes",
      page: 1,
    });
    const flipMs = performance.now() - tFlip;
    validateV2Payload(
      `ชาหอมละมุน p${i + 1}/4 (${flipMs.toFixed(1)}ms, ${Math.round(payload.files[0].attachment.length / 1024)} KB)`,
      payload,
      { expectFile: true },
    );
    await writeFile(resolve(PREVIEW_DIR, `preview-tea-web-p${i + 1}.jpg`), payload.files[0].attachment);
  }

  // Test ปลาคาร์ปสามสี (3 web panels: Hero + ที่อยู่และราคา + ภารกิจแกลลอรีโอมนิ)
  const koi = wiki.byCategory.get("fish")[0];
  const koiDoc = await captureWikiDetailPanels(koi, { forceRefresh: true });
  console.log(
    `  ✓ Pixel-exact capture (${koi.nameTh}): ${koiDoc.pages.length} panels -> [${koiDoc.pages.map((p) => p.tabTitle).join(" | ")}]`,
  );
  for (let i = 0; i < koiDoc.pages.length; i += 1) {
    const payload = await buildEncyclopediaDetailPayload(koi, null, {
      detailPage: i,
      category: "fish",
      page: 1,
    });
    await writeFile(resolve(PREVIEW_DIR, `preview-koi-web-p${i + 1}.jpg`), payload.files[0].attachment);
  }

  assert.equal(buildGlennSearchModal({ category: "all" }).toJSON().components.length, 1);
  assert.equal(buildEncyclopediaSearchModal({ category: "all" }).toJSON().components.length, 1);

  console.log("All pixel-exact web panel verifications passed!");
} finally {
  await closeWebCaptureBrowser();
}
