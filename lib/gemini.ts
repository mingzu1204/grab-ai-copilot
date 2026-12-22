import { AVAILABLE_MODELS } from "./types";

let roundRobinIndex = 0;

export function getApiKeys(): string[] {
  const raw = process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || "";
  return raw
    .split(/[,\n;\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 10);
}

export function maskKey(key: string): string {
  if (key.length <= 12) return "***";
  return `${key.slice(0, 8)}...${key.slice(-4)}`;
}

function buildThinkingConfig(model: string): Record<string, unknown> {
  const meta = AVAILABLE_MODELS.find((m) => m.id === model);
  if (meta?.thinking === "BUDGET0" || model.startsWith("gemini-2.5")) {
    return { thinkingBudget: 0 };
  }
  return { thinkingLevel: "MINIMAL" };
}

export interface GeminiCallOutput {
  text: string;
  keyUsed: string;
  attempts: number;
  latencyMs: number;
  model: string;
}

export async function callGeminiVision(params: {
  base64Image: string;
  mimeType: string;
  prompt: string;
  model: string;
  maxOutputTokens?: number;
  perKeyTimeoutMs?: number;
}): Promise<GeminiCallOutput> {
  const keys = getApiKeys();
  if (keys.length === 0) {
    throw new Error("GEMINI_API_KEYS is not configured on the server");
  }

  const startIndex = roundRobinIndex % keys.length;
  roundRobinIndex = (roundRobinIndex + 1) % keys.length;

  const model = params.model || "gemini-3.1-flash-lite";
  const timeoutMs = params.perKeyTimeoutMs ?? 7000;
  const maxOutputTokens = params.maxOutputTokens ?? 220;

  const payload = {
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: params.mimeType || "image/jpeg",
              data: params.base64Image,
            },
          },
          { text: params.prompt },
        ],
      },
    ],
    generationConfig: {
      maxOutputTokens,
      temperature: 0,
      thinkingConfig: buildThinkingConfig(model),
    },
  };

  const t0 = Date.now();
  let lastError = "Unknown Gemini error";

  for (let i = 0; i < keys.length; i++) {
    const key = keys[(startIndex + i) % keys.length];
    const masked = maskKey(key);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => "");
        lastError = `Key ${masked} HTTP ${resp.status}: ${errBody.slice(0, 160)}`;
        // Retry next key on rate limit / transient server error / bad key
        if ([400, 403, 429, 500, 502, 503, 504].includes(resp.status) && i < keys.length - 1) {
          continue;
        }
        throw new Error(lastError);
      }

      const data = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) {
        lastError = `Key ${masked} returned empty text`;
        continue;
      }

      return {
        text,
        keyUsed: masked,
        attempts: i + 1,
        latencyMs: Date.now() - t0,
        model,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = `Key ${masked} error: ${msg}`;
      if (i === keys.length - 1) {
        throw new Error(lastError);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(lastError);
}
