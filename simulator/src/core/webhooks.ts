import { createHmac, randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { HttpError } from "./http.js";

export function callbackUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new HttpError(400, "Enter a valid webhook URL.");
  }
  if (!["http:", "https:"].includes(url.protocol) ||
      !["127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.hash) {
    throw new HttpError(400, "The webhook must use HTTP(S) on 127.0.0.1 or [::1], without credentials or a fragment.");
  }
  return url;
}

export async function verifyWebhook(endpoint: string, token: string): Promise<void> {
  const url = callbackUrl(endpoint);
  const challenge = randomUUID();
  url.searchParams.set("hub.mode", "subscribe");
  url.searchParams.set("hub.verify_token", token);
  url.searchParams.set("hub.challenge", challenge);
  try {
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      if (await response.text() === challenge) return;
    } else {
      await response.body?.cancel();
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new HttpError(502, `Could not verify the local callback: ${error.message}`);
  }
  throw new HttpError(502, "Verification failed: the callback must return the challenge as plain text.");
}

export async function deliverWebhook(
  endpoint: string,
  secret: string,
  body: string,
  delayMs: number,
): Promise<{ ok: boolean; detail: string }> {
  if (!endpoint) return { ok: false, detail: "No webhook configured. Event saved for replay." };
  const url = callbackUrl(endpoint);
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  await setTimeout(delayMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Signature-256": `sha256=${signature}` },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    return { ok: response.ok, detail: `Callback returned HTTP ${response.status}.` };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { ok: false, detail: `Callback failed: ${error.message}` };
  }
}
