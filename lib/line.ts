import { HTTPFetchError, messagingApi } from "@line/bot-sdk";

let lineClient: messagingApi.MessagingApiClient | null = null;
export function getLineClient(): messagingApi.MessagingApiClient {
  if (!lineClient) {
    lineClient = new messagingApi.MessagingApiClient({
      channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN!,
    });
  }
  return lineClient;
}

export async function reply(replyToken: string, text: string): Promise<void> {
  try {
    await getLineClient().replyMessage({ replyToken, messages: [{ type: "text", text }] });
  } catch (err) {
    logLineError("line-reply", err);
  }
}

export function logLineError(tag: string, err: unknown): void {
  if (err instanceof HTTPFetchError) {
    console.error(JSON.stringify({ tag, status: err.status, body: err.body }));
  } else {
    console.error(JSON.stringify({ tag, error: err instanceof Error ? err.message : String(err) }));
  }
}
