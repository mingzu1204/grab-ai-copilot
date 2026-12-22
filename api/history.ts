import type { VercelRequest, VercelResponse } from "@vercel/node";
import { clearHistory, getStorageMode, loadHistory } from "../lib/store";

function checkPin(req: VercelRequest): boolean {
  const required = (process.env.ADMIN_PIN || "").trim();
  if (!required) return true;
  const supplied = String(req.headers["x-admin-pin"] || req.query.pin || "").trim();
  return supplied === required;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-pin");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  if (req.method === "GET") {
    const items = await loadHistory();
    res.status(200).json({ ok: true, items, storage: getStorageMode() });
    return;
  }

  if (req.method === "DELETE") {
    if (!checkPin(req)) {
      res.status(401).json({ ok: false, error: "Sai mã PIN." });
      return;
    }
    await clearHistory();
    res.status(200).json({ ok: true, items: [] });
    return;
  }

  res.status(405).json({ ok: false, error: "Method not allowed" });
}
