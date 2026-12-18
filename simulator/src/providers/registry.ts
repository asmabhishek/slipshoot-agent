import { callbackUrl } from "../core/webhooks.js";
import type { ChannelProvider } from "./types.js";
import { createWhatsApp, type WhatsAppDefaults } from "./whatsapp/provider.js";

// Register new channel simulators here. Each needs a provider module and a public/<id>/ UI.
export function createProviders(env: NodeJS.ProcessEnv = process.env): ChannelProvider[] {
  return [createWhatsApp(whatsappDefaults(env))];
}

// Lets scripts point the simulator at a local backend and share its test credentials.
function whatsappDefaults(env: NodeJS.ProcessEnv): Partial<WhatsAppDefaults> {
  const defaults: Partial<WhatsAppDefaults> = {};
  if (env.SIM_WEBHOOK_URL) defaults.webhook = callbackUrl(env.SIM_WEBHOOK_URL).href;
  if (env.SIM_APP_SECRET) defaults.appSecret = env.SIM_APP_SECRET;
  if (env.SIM_VERIFY_TOKEN) defaults.verifyToken = env.SIM_VERIFY_TOKEN;
  if (env.SIM_ACCESS_TOKEN) defaults.accessToken = env.SIM_ACCESS_TOKEN;
  if (env.SIM_AUTO_STATUS === "1") defaults.autoStatus = 1;
  if (env.SIM_TEMPLATES) {
    const entries = env.SIM_TEMPLATES.trim().split(/\s+/);
    if (!entries.every((item) => /^[a-z0-9_]+\/[a-z]{2,3}(?:_[A-Z]{2})?$/.test(item))) {
      throw new Error("SIM_TEMPLATES must be space-separated template/language entries.");
    }
    defaults.templates = entries.join(" ");
  }
  return defaults;
}
