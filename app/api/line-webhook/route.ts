import { HTTPFetchError, messagingApi, validateSignature, webhook } from "@line/bot-sdk";
import { getFaqCsv } from "@/lib/sheet";
import { askGemini, DEFAULT_REPLY } from "@/lib/gemini";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const REQUIRED_ENV = [
  "LINE_CHANNEL_ACCESS_TOKEN",
  "LINE_CHANNEL_SECRET",
  "GEMINI_API_KEY",
  "SHEET_CSV_URL",
] as const;

const NON_TEXT_REPLY = "ขอบคุณค่ะ 😊 รบกวนพิมพ์คำถามเป็นข้อความได้เลยนะคะ";

let lineClient: messagingApi.MessagingApiClient | null = null;
function getLineClient(): messagingApi.MessagingApiClient {
  if (!lineClient) {
    lineClient = new messagingApi.MessagingApiClient({
      channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN!,
    });
  }
  return lineClient;
}

async function reply(replyToken: string, text: string): Promise<void> {
  try {
    await getLineClient().replyMessage({ replyToken, messages: [{ type: "text", text }] });
  } catch (err) {
    if (err instanceof HTTPFetchError) {
      console.error(JSON.stringify({ tag: "line-reply", status: err.status, body: err.body }));
    } else {
      console.error(JSON.stringify({ tag: "line-reply", error: err instanceof Error ? err.message : String(err) }));
    }
  }
}

async function answerText(text: string): Promise<string> {
  const faq = await getFaqCsv();
  if (!faq) return DEFAULT_REPLY;
  return askGemini(faq, text);
}

async function handleEvent(event: webhook.Event): Promise<void> {
  if (event.type !== "message") return;
  const { replyToken, message } = event as webhook.MessageEvent;
  if (!replyToken) return;

  if (message.type !== "text") {
    await reply(replyToken, NON_TEXT_REPLY);
    return;
  }

  const text = (message as webhook.TextMessageContent).text;
  console.log(JSON.stringify({ tag: "incoming", text: text.slice(0, 100) }));
  await reply(replyToken, await answerText(text));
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
