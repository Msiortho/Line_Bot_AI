import { validateSignature, webhook } from "@line/bot-sdk";
import { reply } from "@/lib/line";
import { getFaqCsv } from "@/lib/sheet";
import { askGemini, DEFAULT_REPLY, type Answer } from "@/lib/gemini";
import { notifyStaff, replyInStaffGroup } from "@/lib/staff";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

const REQUIRED_ENV = [
  "LINE_CHANNEL_ACCESS_TOKEN",
  "LINE_CHANNEL_SECRET",
  "GEMINI_API_KEY",
  "SHEET_CSV_URL",
] as const;

const NON_TEXT_REPLY = "ขอบคุณค่ะ 😊 รบกวนพิมพ์คำถามเป็นข้อความได้เลยนะคะ";

async function answerText(text: string): Promise<Answer> {
  const faq = await getFaqCsv();
  if (!faq) return { text: DEFAULT_REPLY, handoff: true };
  return askGemini(faq, text);
}

async function handleEvent(event: webhook.Event): Promise<void> {
  // Group and multi-person chats are for staff only: the bot never answers guests there.
  if (event.source?.type === "group" || event.source?.type === "room") {
    await replyInStaffGroup(event);
    return;
  }

  if (event.type !== "message") return;
  const { replyToken, message } = event as webhook.MessageEvent;
  if (!replyToken) return;
  const userId = event.source?.type === "user" ? event.source.userId : undefined;

  if (message.type !== "text") {
    await reply(replyToken, NON_TEXT_REPLY);
    return;
  }

  const text = (message as webhook.TextMessageContent).text;
  console.log(JSON.stringify({ tag: "incoming", text: text.slice(0, 100) }));
  const answer = await answerText(text);
  await Promise.all([
    reply(replyToken, answer.text),
    answer.handoff ? notifyStaff(userId, text) : Promise.resolve(),
  ]);
}

export async function POST(req: Request): Promise<Response> {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    console.error(`[webhook] missing env: ${missing.join(", ")}`);
    return new Response("Server misconfigured", { status: 500 });
  }

  // Read the raw body first: the signature is computed over the exact bytes LINE sent.
  const body = await req.text();
  const signature = req.headers.get("x-line-signature") ?? "";
  if (!signature || !validateSignature(body, process.env.LINE_CHANNEL_SECRET!, signature)) {
    return new Response("Invalid signature", { status: 401 });
  }

  let events: webhook.Event[];
  try {
    events = (JSON.parse(body) as webhook.CallbackRequest).events ?? [];
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  // The Verify button in LINE Developers Console sends an empty events array.
  if (events.length > 0) {
    const results = await Promise.allSettled(events.map(handleEvent));
    for (const r of results) {
      if (r.status === "rejected") console.error("[webhook] event failed:", r.reason);
    }
  }

  return new Response("OK", { status: 200 });
}
