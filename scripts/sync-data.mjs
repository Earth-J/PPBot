import { WIKI_SNAPSHOT_PATH, getEncyclopediaData } from "../src/service/encyclopedia.mjs";
import { SNAPSHOT_PATH, syncAsiaSnapshot } from "../src/service/greenmarket.mjs";
import { ensureWebFonts } from "../src/ui/cardRenderer.mjs";

const [snapshot, wiki, fonts] = await Promise.all([
  syncAsiaSnapshot(SNAPSHOT_PATH),
  getEncyclopediaData({ forceRefresh: true }),
  ensureWebFonts(),
]);

const bestSummary = snapshot.asia.bestThree
  .map((b) => `${b.nameTh}: ${b.coin} (${b.code ?? "-"})`)
  .join(" | ");

console.log(`ดูดข้อมูลตลาดสด + ร้านของเกล็น (เอเชีย) -> ${SNAPSHOT_PATH}`);
console.log(
  `  - ASIA: ตลาดสด ${snapshot.asia.openGreenMarketCount}/${snapshot.asia.totalPlanets} ดาว (${bestSummary}) • ร้านเกล็น ${snapshot.asia.glennItemCount} สินค้า`,
);
console.log(`ดูดข้อมูลดัชนีทั้งหมด -> ${WIKI_SNAPSHOT_PATH}`);
console.log(
  `  - ดัชนีทั้งหมด ${wiki.entries.length} รายการ:`,
  Object.entries(wiki.counts)
    .filter(([k]) => k !== "all")
    .map(([k, v]) => `${k}=${v}`)
    .join(", "),
);
console.log(
  `ฟอนต์เว็บ (PPH / PPB): ${fonts.usingWebFonts ? "พร้อมใช้งาน 100%" : "ใช้ฟอนต์สำรอง"}`,
);
