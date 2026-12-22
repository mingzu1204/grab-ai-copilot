import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getApiKeys, getGroqKeys, maskKey } from "../lib/gemini";
import { getStorageMode, loadConfig } from "../lib/store";

export default async function handler(_req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const geminiKeys = getApiKeys();
  const groqKeys = getGroqKeys();
  const cfg = await loadConfig();
  res.status(200).json({
    ok: true,
    keyCount: geminiKeys.length + groqKeys.length,
    geminiKeyCount: geminiKeys.length,
    groqKeyCount: groqKeys.length,
    geminiKeys: geminiKeys.map(maskKey),
    groqKeys: groqKeys.map(maskKey),
    storage: getStorageMode(),
    provider: cfg.provider,
    model: cfg.model,
    groqModel: cfg.groqModel,
    mode: cfg.mode,
    pinRequired: Boolean((process.env.ADMIN_PIN || "").trim()),
    timestamp: new Date().toISOString(),
  });
}
