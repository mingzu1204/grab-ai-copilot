import type { VercelRequest, VercelResponse } from "@vercel/node";
import { getStorageMode, loadConfig, resetConfig, saveConfig } from "../lib/store";
import { AVAILABLE_GROQ_MODELS, AVAILABLE_MODELS, CopilotConfig, DEFAULT_CONFIG } from "../lib/types";

function checkPin(req: VercelRequest): boolean {
  const required = (process.env.ADMIN_PIN || "").trim();
  if (!required) return true;
  const supplied = String(req.headers["x-admin-pin"] || req.query.pin || "").trim();
  return supplied === required;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-pin");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  if (req.method === "GET") {
    const cfg = await loadConfig();
    res.status(200).json({
      ok: true,
      config: cfg,
      defaults: DEFAULT_CONFIG,
      models: AVAILABLE_MODELS,
      groqModels: AVAILABLE_GROQ_MODELS,
      storage: getStorageMode(),
      pinRequired: Boolean((process.env.ADMIN_PIN || "").trim()),
    });
    return;
  }

  if (req.method === "POST") {
    if (!checkPin(req)) {
      res.status(401).json({ ok: false, error: "Sai mã PIN quản trị." });
      return;
    }

    if (req.query.action === "reset") {
      const cfg = await resetConfig();
      res.status(200).json({ ok: true, config: cfg, storage: getStorageMode() });
      return;
    }

    const body = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as Partial<CopilotConfig>;
    const sanitized: Partial<CopilotConfig> = {};

    if (body.mode === "hybrid" || body.mode === "prompt") sanitized.mode = body.mode;
    if (body.provider === "auto" || body.provider === "gemini" || body.provider === "groq" || body.provider === "random") {
      sanitized.provider = body.provider;
    }
    if (typeof body.model === "string" && AVAILABLE_MODELS.some((m) => m.id === body.model)) {
      sanitized.model = body.model;
    }
    if (typeof body.groqModel === "string" && AVAILABLE_GROQ_MODELS.some((m) => m.id === body.groqModel)) {
      sanitized.groqModel = body.groqModel;
    }
    if (typeof body.minKm === "number" && Number.isFinite(body.minKm)) {
      sanitized.minKm = Math.max(0, Math.min(50, body.minKm));
    }
    if (typeof body.tolerancePct === "number" && Number.isFinite(body.tolerancePct)) {
      sanitized.tolerancePct = Math.max(0, Math.min(50, body.tolerancePct));
    }
    if (typeof body.suburbanPenalty === "number" && Number.isFinite(body.suburbanPenalty)) {
      sanitized.suburbanPenalty = Math.max(0, Math.min(5, body.suburbanPenalty));
    }
    if (body.benchmarks && typeof body.benchmarks === "object") {
      const b = body.benchmarks;
      const num = (v: unknown, fallback: number) =>
        typeof v === "number" && Number.isFinite(v) ? Math.max(1000, Math.min(50000, Math.round(v))) : fallback;
      const cur = await loadConfig();
      sanitized.benchmarks = {
        bikeSaver: num(b.bikeSaver, cur.benchmarks.bikeSaver),
        bike: num(b.bike, cur.benchmarks.bike),
        bikeEnglish: num(b.bikeEnglish, cur.benchmarks.bikeEnglish),
        bikePlus: num(b.bikePlus, cur.benchmarks.bikePlus),
        food: num(b.food, cur.benchmarks.food),
        express: num(b.express, cur.benchmarks.express),
      };
    }
    if (Array.isArray(body.blacklistAreas)) {
      sanitized.blacklistAreas = body.blacklistAreas.map((s) => String(s).trim()).filter(Boolean).slice(0, 50);
    }
    if (typeof body.extraPrompt === "string") sanitized.extraPrompt = body.extraPrompt.slice(0, 2000);
    if (typeof body.customPromptTemplate === "string" && body.customPromptTemplate.trim()) {
      sanitized.customPromptTemplate = body.customPromptTemplate.slice(0, 4000);
    }
    if (typeof body.speakTemplate === "string" && body.speakTemplate.trim()) {
      sanitized.speakTemplate = body.speakTemplate.slice(0, 300);
    }

    const updated = await saveConfig(sanitized);
    res.status(200).json({ ok: true, config: updated, storage: getStorageMode() });
    return;
  }

  res.status(405).json({ ok: false, error: "Method not allowed" });
}
