import { SlashCommandBuilder } from "discord.js";

const GLENN_CATEGORY_CHOICES = [
  { name: "ทั้งหมด", value: "all" },
  { name: "พืชและเมล็ดพันธุ์", value: "seeds" },
  { name: "ของเบ็ดเตล็ด & วัตถุดิบ", value: "general" },
  { name: "เฟอร์นิเจอร์", value: "h2" },
  { name: "วอลเปเปอร์และกระเบื้อง", value: "h4" },
  { name: "เครื่องแต่งกาย", value: "h5" },
];

const WIKI_CATEGORY_CHOICES = [
  { name: "ทั้งหมด", value: "all" },
  { name: "สิ่งมีชีวิต — ปลา", value: "fish" },
  { name: "สิ่งมีชีวิต — แมลง", value: "bug" },
  { name: "สิ่งมีชีวิต — สัตว์ชายฝั่ง", value: "shore" },
  { name: "พืช — พืชผล", value: "crops" },
  { name: "พืช — ดอกไม้", value: "flowers" },
  { name: "อาหาร — สูตรอาหาร", value: "recipes" },
  { name: "เฟอร์นิเจอร์", value: "furniture" },
  { name: "เครื่องแต่งกาย — เสื้อผ้า", value: "clothes" },
  { name: "เครื่องแต่งกาย — ชุด", value: "outfits" },
  { name: "ของเบ็ดเตล็ด — วัสดุ", value: "materials" },
];

/**
 * 3 Thai Slash Commands (ASIA server locked — always displayed in Thai regardless of Discord UI language):
 * 1. /ตลาดสด
 * 2. /ร้านของเกล็น
 * 3. /ดัชนี
 */
export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName("ตลาดสด")
    .setDescription("ดูราคาตลาดสด Petit Planet (เอเชีย) ที่ดีที่สุด 3 พืช: ข้าวสาลี ข้าว พริก")
    .addBooleanOption((opt) =>
      opt
        .setName("ส่วนตัว")
        .setDescription("แสดงเฉพาะคุณคนเดียว (ค่าเริ่มต้น: ปิด)")
        .setRequired(false),
    ),

  new SlashCommandBuilder()
    .setName("ร้านของเกล็น")
    .setDescription("ดูร้านของเกล็น Petit Planet (เอเชีย) แบบรูปภาพ 6 ชิ้นต่อหน้า พร้อมเมนูคัดลอกรหัสดาว")
    .addStringOption((opt) =>
      opt
        .setName("หมวดหมู่")
        .setDescription("กรองตามหมวดหมู่สินค้า")
        .addChoices(...GLENN_CATEGORY_CHOICES)
        .setRequired(false),
    )
    .addStringOption((opt) =>
      opt
        .setName("ค้นหา")
        .setDescription("พิมพ์ชื่อสินค้าที่ต้องการหา (รองรับค้นหาอัตโนมัติ)")
        .setAutocomplete(true)
        .setMaxLength(28)
        .setRequired(false),
    )
    .addBooleanOption((opt) =>
      opt
        .setName("ส่วนตัว")
        .setDescription("แสดงเฉพาะคุณคนเดียว (ค่าเริ่มต้น: ปิด)")
        .setRequired(false),
    ),

  new SlashCommandBuilder()
    .setName("ดัชนี")
    .setDescription("ดัชนีข้อมูลทั้งหมดใน Petit Planet (ปลา แมลง พืช สูตรอาหาร เฟอร์นิเจอร์ เสื้อผ้า ฯลฯ)")
    .addStringOption((opt) =>
      opt
        .setName("หมวดหมู่")
        .setDescription("เลือกหมวดหมู่ที่ต้องการดู")
        .addChoices(...WIKI_CATEGORY_CHOICES)
        .setRequired(false),
    )
    .addStringOption((opt) =>
      opt
        .setName("ค้นหา")
        .setDescription("พิมพ์ชื่อสิ่งที่ต้องการค้นหาในดัชนี (รองรับค้นหาอัตโนมัติ)")
        .setAutocomplete(true)
        .setMaxLength(28)
        .setRequired(false),
    )
    .addBooleanOption((opt) =>
      opt
        .setName("ส่วนตัว")
        .setDescription("แสดงเฉพาะคุณคนเดียว (ค่าเริ่มต้น: ปิด)")
        .setRequired(false),
    ),
];

export function getCommandJsonPayload() {
  return commandDefinitions.map((cmd) => cmd.toJSON());
}
