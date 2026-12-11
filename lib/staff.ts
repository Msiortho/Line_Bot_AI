// Tell hotel staff, in their own LINE group, when a guest needs a person.
//
// Setup: invite the bot into the staff LINE group, type "รหัสกลุ่ม" there, and put the
// ID the bot replies with into the STAFF_GROUP_ID environment variable on Vercel.

import type { webhook } from "@line/bot-sdk";
import { getLineClient, logLineError, reply } from "@/lib/line";

const GROUP_ID_COMMANDS = ["รหัสกลุ่ม", "groupid", "group id"];
// One alert per guest within this window, so a guest sending several follow-ups
// does not flood the group or use up the monthly message quota. Best effort: it is
// kept in memory, so a new server instance may alert once more.
const ALERT_COOLDOWN_MS = 10 * 60_000;
const MAX_QUOTED_CHARS = 300;

const lastAlertAt = new Map<string, number>();

function staffGroupId(): string | undefined {
  return process.env.STAFF_GROUP_ID?.trim() || undefined;
}

function chatId(source: webhook.Source | undefined): string | undefined {
  if (source?.type === "group") return source.groupId;
  if (source?.type === "room") return source.roomId;
  return undefined;
}

function setupText(id: string): string {
  return [
    "รหัสของกลุ่มนี้คือ",
    id,
    "",
    "นำรหัสนี้ไปใส่ใน Vercel → Environment Variables ชื่อ STAFF_GROUP_ID แล้วกด Redeploy",
    "จากนั้นเมื่อแขกถามเรื่องที่บอทตอบไม่ได้หรือต้องการจองห้อง บอทจะแจ้งเตือนในกลุ่มนี้ค่ะ",
  ].join("\n");
}

/** Handle any event from a group or room. The bot only answers setup commands there. */
export async function replyInStaffGroup(event: webhook.Event): Promise<void> {
  const id = chatId(event.source);
  if (!id) return;

  if (event.type === "join") {
    const { replyToken } = event as webhook.JoinEvent;
    const isStaffGroup = id === staffGroupId();
    await reply(
      replyToken,
      isStaffGroup
        ? "สวัสดีค่ะ บอทจะแจ้งเตือนในกลุ่มนี้เมื่อแขกต้องการเจ้าหน้าที่ค่ะ"
        : `สวัสดีค่ะ 🙏\n${setupText(id)}`
    );
    return;
  }

  if (event.type !== "message") return;
  const { replyToken, message } = event as webhook.MessageEvent;
  if (!replyToken || message.type !== "text") return;
  const text = (message as webhook.TextMessageContent).text.trim().toLowerCase();
  if (GROUP_ID_COMMANDS.includes(text)) await reply(replyToken, setupText(id));
}

async function displayName(userId: string): Promise<string> {
  try {
    return (await getLineClient().getProfile(userId)).displayName;
  } catch (err) {
    logLineError("line-profile", err);
    return "(ไม่ทราบชื่อ)";
  }
}

function bangkokTime(): string {
  return new Date().toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Push an alert to the staff group. Never throws: the guest's reply must not depend on it. */
export async function notifyStaff(userId: string | undefined, guestText: string): Promise<void> {
  const to = staffGroupId();
  if (!to) {
    console.warn(JSON.stringify({ tag: "staff-alert", skipped: "STAFF_GROUP_ID is not set" }));
    return;
  }

  const now = Date.now();
  if (userId) {
    const last = lastAlertAt.get(userId);
    if (last && now - last < ALERT_COOLDOWN_MS) {
      console.log(JSON.stringify({ tag: "staff-alert", skipped: "cooldown" }));
      return;
    }
    lastAlertAt.set(userId, now);
  }

  const name = userId ? await displayName(userId) : "(ไม่ทราบชื่อ)";
  const quoted = guestText.length > MAX_QUOTED_CHARS ? `${guestText.slice(0, MAX_QUOTED_CHARS)}…` : guestText;
  const text = [
    "🔔 แขกต้องการเจ้าหน้าที่",
    `ชื่อ: ${name}`,
    `เวลา: ${bangkokTime()}`,
    `ข้อความ: ${quoted}`,
    "",
    "👉 ตอบแขกได้ในแอป LINE OA หรือ manager.line.biz เมนูแชท",
  ].join("\n");

  try {
    await getLineClient().pushMessage({ to, messages: [{ type: "text", text }] });
    console.log(JSON.stringify({ tag: "staff-alert", sent: true }));
  } catch (err) {
    if (userId) lastAlertAt.delete(userId);
    logLineError("staff-alert", err);
  }
}
