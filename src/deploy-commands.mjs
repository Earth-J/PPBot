import "dotenv/config";
import { REST, Routes } from "discord.js";
import { getCommandJsonPayload } from "./commands/definitions.mjs";

export async function deploySlashCommands({
  token = process.env.DISCORD_TOKEN,
  clientId = process.env.DISCORD_CLIENT_ID,
  guildId = process.env.DISCORD_GUILD_ID,
} = {}) {
  if (!token || !clientId) {
    throw new Error("กรุณาตั้งค่า DISCORD_TOKEN และ DISCORD_CLIENT_ID ในไฟล์ .env");
  }

  const rest = new REST({ version: "10" }).setToken(token);
  const body = getCommandJsonPayload();

  if (guildId && guildId.trim().length > 0) {
    const result = await rest.put(
      Routes.applicationGuildCommands(clientId.trim(), guildId.trim()),
      { body },
    );
    console.log(`✅ ลงทะเบียน ${result.length} Slash Commands ให้เซิร์ฟเวอร์ ${guildId} เรียบร้อยแล้ว`);
    return result;
  }

  const result = await rest.put(Routes.applicationCommands(clientId.trim()), { body });
  console.log(`✅ ลงทะเบียน ${result.length} Global Slash Commands เรียบร้อยแล้ว`);
  return result;
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));

if (isDirectRun) {
  deploySlashCommands().catch((err) => {
    console.error("❌ ลงทะเบียนคำสั่งไม่สำเร็จ:", err);
    process.exit(1);
  });
}
