import type { VercelRequest, VercelResponse } from "@vercel/node";
import { callVisionProvider } from "../lib/gemini";
import { parseOcrJson, renderCustomPrompt, scoreFromOcr } from "../lib/scorer";
import { appendHistory, loadConfig } from "../lib/store";
import { DEFAULT_OCR_PROMPT, EvaluationResult } from "../lib/types";

export const config = {
  api: {
    bodyParser: false,
  },
};

function readRawBody(req: VercelRequest): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function extractMultipartFile(buf: Buffer, contentType: string): { data: Buffer; mimeType: string } | null {
  const bMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!bMatch) return null;
  const boundary = `--${bMatch[1] || bMatch[2]}`;
  const bBuf = Buffer.from(boundary);
  const sep = Buffer.from("\r\n\r\n");

  let offset = 0;
  while (offset < buf.length) {
    const start = buf.indexOf(bBuf, offset);
    if (start === -1) break;
    const partStart = start + bBuf.length;
    if (buf.subarray(partStart, partStart + 2).toString() === "--") break;
    const nextStart = buf.indexOf(bBuf, partStart);
    if (nextStart === -1) break;

    const part = buf.subarray(partStart, nextStart);
    const headerEnd = part.indexOf(sep);
    if (headerEnd !== -1) {
      const headers = part.subarray(0, headerEnd).toString("utf8");
      if (/content-type:\s*image\//i.test(headers) || /filename=/i.test(headers)) {
        const mimeMatch = headers.match(/content-type:\s*([^\r\n;]+)/i);
        const mimeType = mimeMatch ? mimeMatch[1].trim() : "image/jpeg";
        // strip trailing CRLF before next boundary
        let body = part.subarray(headerEnd + 4);
        if (body.length >= 2 && body[body.length - 2] === 13 && body[body.length - 1] === 10) {
          body = body.subarray(0, body.length - 2);
        }
        return { data: body, mimeType };
      }
    }
    offset = nextStart;
  }
  return null;
}

function detectMimeFromMagic(buf: Buffer, fallback = "image/jpeg"): string {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") {
    return "image/webp";
  }
  return fallback;
}

async function parseIncomingImage(req: VercelRequest): Promise<{ base64: string; mimeType: string }> {
  const raw = await readRawBody(req);
  if (raw.length === 0) {
    throw new Error("Empty request body — send image bytes, multipart file, or JSON { image: base64 }");
  }

  const ct = String(req.headers["content-type"] || "").toLowerCase();

  if (ct.includes("multipart/form-data")) {
    const file = extractMultipartFile(raw, String(req.headers["content-type"] || ""));
    if (!file || file.data.length === 0) {
      throw new Error("No image file found in multipart/form-data body");
    }
    return {
      base64: file.data.toString("base64"),
      mimeType: detectMimeFromMagic(file.data, file.mimeType),
    };
  }

  if (ct.includes("application/json")) {
    const parsed = JSON.parse(raw.toString("utf8")) as { image?: string; data?: string; mimeType?: string; mime_type?: string };
    let img = parsed.image || parsed.data || "";
    let mime = parsed.mimeType || parsed.mime_type || "image/jpeg";
    if (img.startsWith("data:")) {
      const m = img.match(/^data:([^;]+);base64,(.+)$/s);
      if (m) {
        mime = m[1];
        img = m[2];
      }
    }
    img = img.replace(/\s+/g, "");
    if (!img) throw new Error("Missing 'image' base64 field in JSON body");
    const decoded = Buffer.from(img, "base64");
    return { base64: img, mimeType: detectMimeFromMagic(decoded, mime) };
  }

  // Raw binary image body (e.g. iOS Shortcuts Request Body: File -> Screenshot)
  // Also tolerate raw base64 string pasted as text/plain
  if (ct.includes("text/plain")) {
    const text = raw.toString("utf8").trim().replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
    const decoded = Buffer.from(text, "base64");
    return { base64: text, mimeType: detectMimeFromMagic(decoded, "image/jpeg") };
  }

  return {
    base64: raw.toString("base64"),
    mimeType: detectMimeFromMagic(raw, ct.startsWith("image/") ? ct.split(";")[0] : "image/jpeg"),
  };
}

function checkPin(req: VercelRequest): boolean {
  const required = (process.env.ADMIN_PIN || "").trim();
  if (!required) return true;
  const supplied = String(req.headers["x-admin-pin"] || req.query.pin || "").trim();
  return supplied === required;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-admin-pin");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed. Use POST." });
    return;
  }

  if (!checkPin(req)) {
    const wantsText = req.query.format === "text";
    if (wantsText) {
      res.status(401).setHeader("Content-Type", "text/plain; charset=utf-8").send("Sai mã PIN.");
    } else {
      res.status(401).json({ ok: false, error: "Invalid PIN" });
    }
    return;
  }

  const wantsText =
    req.query.format === "text" ||
    String(req.headers.accept || "").toLowerCase().includes("text/plain");

  try {
    const [{ base64, mimeType }, cfg] = await Promise.all([parseIncomingImage(req), loadConfig()]);

    let result: EvaluationResult;

    if (cfg.mode === "prompt") {
      const prompt = renderCustomPrompt(cfg);
      const ai = await callVisionProvider({
        provider: cfg.provider,
        base64Image: base64,
        mimeType,
        prompt,
        geminiModel: cfg.model,
        groqModel: cfg.groqModel,
        maxOutputTokens: 90,
      });
      const isInvalid = /không phải cuốc/i.test(ai.text);
      const scoreMatch = ai.text.match(/\b(10|[1-9])\s*\/\s*10\b/);
      result = {
        ok: true,
        isValid: !isInvalid,
        speechText: ai.text,
        score: scoreMatch ? Number(scoreMatch[1]) : null,
        verdict: isInvalid ? "INVALID" : scoreMatch && Number(scoreMatch[1]) >= 8 ? "GOOD" : scoreMatch && Number(scoreMatch[1]) >= 6 ? "ACCEPTABLE" : "SKIP",
        latencyMs: ai.latencyMs,
        provider: ai.provider,
        model: ai.model,
        keyUsed: ai.keyUsed,
        attempts: ai.attempts,
        mode: "prompt",
        timestamp: new Date().toISOString(),
      };
    } else {
      // Hybrid mode (DEFAULT): strict JSON OCR -> exact deterministic TS math & HCMC zone rules
      const extraNote = cfg.extraPrompt.trim() ? `\nLưu ý thêm: ${cfg.extraPrompt.trim()}` : "";
      const ai = await callVisionProvider({
        provider: cfg.provider,
        base64Image: base64,
        mimeType,
        prompt: DEFAULT_OCR_PROMPT + extraNote,
        geminiModel: cfg.model,
        groqModel: cfg.groqModel,
        maxOutputTokens: 260,
      });
      const ocr = parseOcrJson(ai.text);
      result = scoreFromOcr(ocr, cfg, {
        latencyMs: ai.latencyMs,
        provider: ai.provider,
        keyUsed: ai.keyUsed,
        attempts: ai.attempts,
        model: ai.model,
      });
    }

    await appendHistory(result);

    if (wantsText) {
      res.status(200).setHeader("Content-Type", "text/plain; charset=utf-8").send(result.speechText);
      return;
    }

    res.status(200).json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (wantsText) {
      res.status(500).setHeader("Content-Type", "text/plain; charset=utf-8").send("Lỗi kết nối AI, thử lại.");
      return;
    }
    res.status(500).json({ ok: false, error: message });
  }
}
