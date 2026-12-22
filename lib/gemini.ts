import { AVAILABLE_MODELS, ProviderMode } from "./types";

let geminiIndex = 0;
let groqIndex = 0;

function splitKeys(raw: string): string[] {
  return raw
    .split(/[,\n;\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 10);
}

export function getApiKeys(): string[] {
  return splitKeys(process.env.GEMINI_API_KEYS || process.env.GEMINI_API_KEY || "");
}

export function getGroqKeys(): string[] {
  return splitKeys(process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY || "");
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

export interface VisionCallOutput {
  text: string;
  provider: "gemini" | "groq";
  keyUsed: string;
  attempts: number;
  latencyMs: number;
  model: string;
}

export type GeminiCallOutput = VisionCallOutput;

export async function callGeminiVision(params: {
  base64Image: string;
  mimeType: string;
  prompt: string;
  model: string;
  maxOutputTokens?: number;
  perKeyTimeoutMs?: number;
}): Promise<VisionCallOutput> {
  const keys = getApiKeys();
  if (keys.length === 0) {
    throw new Error("GEMINI_API_KEYS is not configured on the server");
  }

  const startIndex = geminiIndex % keys.length;
  geminiIndex = (geminiIndex + 1) % keys.length;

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
        lastError = `Gemini ${masked} HTTP ${resp.status}: ${errBody.slice(0, 140)}`;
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
        lastError = `Gemini ${masked} returned empty text`;
        continue;
      }

      return {
        text,
        provider: "gemini",
        keyUsed: masked,
        attempts: i + 1,
        latencyMs: Date.now() - t0,
        model,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = `Gemini ${masked} error: ${msg}`;
      if (i === keys.length - 1) {
        throw new Error(lastError);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(lastError);
}

export async function callGroqVision(params: {
  base64Image: string;
  mimeType: string;
  prompt: string;
  model: string;
  maxOutputTokens?: number;
  perKeyTimeoutMs?: number;
}): Promise<VisionCallOutput> {
  const keys = getGroqKeys();
  if (keys.length === 0) {
    throw new Error("GROQ_API_KEYS is not configured on the server");
  }

  const startIndex = groqIndex % keys.length;
  groqIndex = (groqIndex + 1) % keys.length;

  const model = params.model || "qwen/qwen3.8-27b";
  const timeoutMs = params.perKeyTimeoutMs ?? 9000;
  const maxTokens = params.maxOutputTokens ?? 260;

  const payload = {
    model,
    temperature: 0,
    max_tokens: maxTokens,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: params.prompt },
          {
            type: "image_url",
            image_url: { url: `data:${params.mimeType || "image/jpeg"};base64,${params.base64Image}` },
          },
        ],
      },
    ],
  };

  const t0 = Date.now();
  let lastError = "Unknown Groq error";
  // Cap retries to 5 keys per request so we never blow Vercel timeout
  const maxAttempts = Math.min(keys.length, 5);

  for (let i = 0; i < maxAttempts; i++) {
    const key = keys[(startIndex + i) % keys.length];
    const masked = maskKey(key);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "User-Agent": "GrabAICopilot/1.0",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => "");
        lastError = `Groq ${masked} HTTP ${resp.status}: ${errBody.slice(0, 140)}`;
        if ([401, 403, 429, 500, 502, 503, 504].includes(resp.status) && i < maxAttempts - 1) {
          continue;
        }
        throw new Error(lastError);
      }

      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (!text) {
        lastError = `Groq ${masked} returned empty text`;
        continue;
      }

      return {
        text,
        provider: "groq",
        keyUsed: masked,
        attempts: i + 1,
        latencyMs: Date.now() - t0,
        model,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = `Groq ${masked} error: ${msg}`;
      if (i === maxAttempts - 1) {
        throw new Error(lastError);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(lastError);
}

export async function callVisionProvider(params: {
  provider: ProviderMode;
  base64Image: string;
  mimeType: string;
  prompt: string;
  geminiModel: string;
  groqModel: string;
  maxOutputTokens?: number;
}): Promise<VisionCallOutput> {
  const hasGemini = getApiKeys().length > 0;
  const hasGroq = getGroqKeys().length > 0;

  let order: Array<"gemini" | "groq">;
  if (params.provider === "gemini") {
    order = ["gemini"];
  } else if (params.provider === "groq") {
    order = ["groq"];
  } else if (params.provider === "random") {
    const avail: Array<"gemini" | "groq"> = [];
    if (hasGemini) avail.push("gemini");
    if (hasGroq) avail.push("groq");
    if (avail.length === 2 && Math.random() < 0.5) {
      order = ["groq", "gemini"];
    } else {
      order = avail.length > 0 ? avail : ["gemini"];
    }
  } else {
    // "auto": Gemini primary (3x faster), Groq automatic failover
    order = [];
    if (hasGemini) order.push("gemini");
    if (hasGroq) order.push("groq");
    if (order.length === 0) order = ["gemini"];
  }

  let lastError = "No API keys configured";
  for (const p of order) {
    try {
      if (p === "gemini") {
        return await callGeminiVision({
          base64Image: params.base64Image,
          mimeType: params.mimeType,
          prompt: params.prompt,
          model: params.geminiModel,
          maxOutputTokens: params.maxOutputTokens,
        });
      }
      return await callGroqVision({
        base64Image: params.base64Image,
        mimeType: params.mimeType,
        prompt: params.prompt,
        model: params.groqModel,
        maxOutputTokens: params.maxOutputTokens,
      });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  throw new Error(lastError);
}
