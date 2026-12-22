import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getApiKeys, maskKey } from "../lib/gemini";
import { getStorageMode, loadConfig } from "../lib/store";

export default async function handler(_req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const keys = getApiKeys();
  const cfg = await loadConfig();
  res.status(200).json({
    ok: true,
    keyCount: keys.length,
    keys: keys.map(maskKey),
    storage: getStorageMode(),
    model: cfg.model,
    mode: cfg.mode,
    pinRequired: Boolean((process.env.ADMIN_PIN || "").trim()),
    timestamp: new Date().toISOString(),
  });
}
