import "dotenv/config";
import {
  EMOJI_CACHE_PATH,
  syncAllItemEmojis,
  syncBaseApplicationEmojis,
} from "../src/service/emojis.mjs";
import { getAsiaMarketData } from "../src/service/greenmarket.mjs";

const includeAllItems = process.argv.includes("--all-items");

const baseResult = await syncBaseApplicationEmojis();
console.log(`ซิงก์ไอคอนเว็บ + ปุ่ม Minimal เสร็จสิ้น (${EMOJI_CACHE_PATH})`);
console.log(
  `  - อัปโหลดใหม่: ${baseResult.uploaded} | มีอยู่แล้ว: ${baseResult.reused} | ทั้งหมด: ${baseResult.total}`,
);
if (baseResult.failed.length > 0) {
  console.warn("  - ไม่สำเร็จ:", baseResult.failed);
}

if (includeAllItems) {
  console.log("กำลังดึงรายชื่อสินค้าทั้งหมดจากร้านของเกล็น (เอเชีย) เพื่ออัปโหลดรูปสินค้าจริงเป็น Custom Emoji...");
  const dataset = await getAsiaMarketData({ forceRefresh: true });
  const itemIds = dataset.glenn.items.map((it) => it.id);
  const itemResult = await syncAllItemEmojis(itemIds, {
    onProgress: ({ done, total, uploaded, reused, failed }) => {
      console.log(
        `  ความคืบหน้า: ${done}/${total} (ใหม่ ${uploaded}, มีแล้ว ${reused}, พลาด ${failed})`,
      );
    },
  });
  console.log(
    `ซิงก์รูปสินค้าทั้งหมดเสร็จสิ้น: ใหม่ ${itemResult.uploaded} | มีแล้ว ${itemResult.reused} | รวม ${itemResult.total}`,
  );
  if (itemResult.failed.length > 0) {
    console.warn(`  - ไม่สำเร็จ ${itemResult.failed.length} ชิ้น`);
  }
}
