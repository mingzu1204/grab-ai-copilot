import {
  CopilotConfig,
  EvaluationResult,
  INNER_CITY_KEYWORDS,
  OcrResult,
  SUBURBAN_KEYWORDS,
  ServiceBenchmarks,
} from "./types";

export function parseOcrJson(rawText: string): OcrResult {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error(`Could not parse OCR JSON: ${rawText.slice(0, 120)}`);
    }
    obj = JSON.parse(match[0]) as Record<string, unknown>;
  }

  const toNum = (v: unknown): number => {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string") {
      const normalized = v.replace(/[^\d.,-]/g, "");
      if (!normalized) return 0;
      // Handle VN dot thousands (e.g. 123.900) vs decimal (e.g. 22.03 or 22,03)
      if (/^\d{1,3}(\.\d{3})+$/.test(normalized)) {
        return Number(normalized.replace(/\./g, ""));
      }
      return Number(normalized.replace(",", ".")) || 0;
    }
    return 0;
  };

  const zoneRaw = String(obj.zone || "").toLowerCase();
  const zone: "inner" | "suburban" | "unknown" =
    zoneRaw === "inner" ? "inner" : zoneRaw === "suburban" ? "suburban" : "unknown";

  return {
    isValid: Boolean(obj.is_valid),
    service: String(obj.service || "Bike").trim(),
    baseFare: Math.max(0, Math.round(toNum(obj.base_fare))),
    bonus: Math.max(0, Math.round(toNum(obj.bonus))),
    pickupKm: Math.max(0, Number(toNum(obj.pickup_km).toFixed(2))),
    dropKm: Math.max(0, Number(toNum(obj.drop_km).toFixed(2))),
    destAddress: String(obj.dest_address || "").trim(),
    zone,
    paymentMethod: obj.payment ? String(obj.payment).trim() : undefined,
  };
}

export function resolveServiceBucket(serviceName: string): keyof ServiceBenchmarks {
  const s = serviceName.toLowerCase();
  if (s.includes("tiết kiệm") || s.includes("tiet kiem") || s.includes("saver") || s.includes("siêu rẻ")) {
    return "bikeSaver";
  }
  if (s.includes("plus")) return "bikePlus";
  if (s.includes("english") || s.includes("tiếng anh") || s.includes("tieng anh")) return "bikeEnglish";
  if (s.includes("food")) return "food";
  if (s.includes("express") || s.includes("giao")) return "express";
  return "bike";
}

function classifyZone(
  destAddress: string,
  modelZone: "inner" | "suburban" | "unknown",
  blacklistAreas: string[]
): { zone: "inner" | "suburban" | "unknown"; reason: string; blacklistedMatch: string | null } {
  const addrLower = destAddress.toLowerCase();

  for (const area of blacklistAreas) {
    const a = area.trim().toLowerCase();
    if (a && addrLower.includes(a)) {
      return { zone: "suburban", reason: `khu hạn chế: ${area}`, blacklistedMatch: area };
    }
  }

  for (const kw of SUBURBAN_KEYWORDS) {
    if (addrLower.includes(kw)) {
      return { zone: "suburban", reason: `khớp từ khóa ngoại thành (${kw})`, blacklistedMatch: null };
    }
  }

  for (const kw of INNER_CITY_KEYWORDS) {
    if (addrLower.includes(kw)) {
      return { zone: "inner", reason: `khớp nội thành (${kw})`, blacklistedMatch: null };
    }
  }

  if (modelZone === "suburban") {
    return { zone: "suburban", reason: "AI nhận diện ngoại thành", blacklistedMatch: null };
  }
  if (modelZone === "inner") {
    return { zone: "inner", reason: "AI nhận diện nội thành", blacklistedMatch: null };
  }
  return { zone: "unknown", reason: "chưa rõ khu vực", blacklistedMatch: null };
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function formatSpeech(template: string, vars: Record<string, string | number>): string {
  let out = template;
  for (const [k, v] of Object.entries(vars)) {
    out = out.replaceAll(`{${k}}`, String(v));
  }
  return out.replace(/\s+/g, " ").trim();
}

export function renderCustomPrompt(config: CopilotConfig): string {
  let prompt = config.customPromptTemplate
    .replaceAll("{{minKm}}", String(config.minKm))
    .replaceAll("{{tolerancePct}}", String(config.tolerancePct))
    .replaceAll("{{suburbanPenalty}}", String(config.suburbanPenalty))
    .replaceAll("{{bikeSaver}}", String(config.benchmarks.bikeSaver))
    .replaceAll("{{bike}}", String(config.benchmarks.bike))
    .replaceAll("{{bikeEnglish}}", String(config.benchmarks.bikeEnglish))
    .replaceAll("{{bikePlus}}", String(config.benchmarks.bikePlus))
    .replaceAll("{{food}}", String(config.benchmarks.food))
    .replaceAll("{{express}}", String(config.benchmarks.express));

  if (config.blacklistAreas.length > 0) {
    prompt += `\nKhu vực tránh/hạn chế (trừ thêm điểm): ${config.blacklistAreas.join(", ")}.`;
  }
  if (config.extraPrompt.trim()) {
    prompt += `\nLưu ý riêng của tài xế: ${config.extraPrompt.trim()}`;
  }
  return prompt;
}

export function scoreFromOcr(
  ocr: OcrResult,
  config: CopilotConfig,
  meta: { latencyMs: number; keyUsed: string; attempts: number; model: string; provider?: "gemini" | "groq" }
): EvaluationResult {
  const timestamp = new Date().toISOString();
  const totalFare = ocr.baseFare + ocr.bonus;
  const totalKm = Number((ocr.pickupKm + ocr.dropKm).toFixed(2));

  if (!ocr.isValid || totalFare <= 0 || totalKm <= 0) {
    return {
      ok: true,
      isValid: false,
      speechText: "Ảnh không phải cuốc.",
      score: null,
      verdict: "INVALID",
      ...meta,
      rawOcr: ocr,
      mode: "hybrid",
      timestamp,
    };
  }

  const ratePerKm = Math.round(totalFare / totalKm);
  const serviceBucket = resolveServiceBucket(ocr.service);
  const benchmark = config.benchmarks[serviceBucket];
  const zoneInfo = classifyZone(ocr.destAddress, ocr.zone, config.blacklistAreas);
  const zoneLabel =
    zoneInfo.zone === "suburban" ? "Ngoại thành" : zoneInfo.zone === "inner" ? "Nội thành" : "Chưa rõ khu";

  // Short trip (< minKm)
  if (totalKm < config.minKm) {
    const rateK = round1(ratePerKm / 1000);
    const speechText = `Ngắn ${round1(totalKm)}km (<${config.minKm}km) | ${rateK}k/km | ${zoneLabel}: chạy nhanh gọn`;
    return {
      ok: true,
      isValid: true,
      speechText,
      score: null,
      verdict: "SHORT",
      service: ocr.service,
      serviceBucket,
      totalFare,
      baseFare: ocr.baseFare,
      bonus: ocr.bonus,
      totalKm,
      pickupKm: ocr.pickupKm,
      dropKm: ocr.dropKm,
      ratePerKm,
      benchmark,
      zone: zoneInfo.zone,
      zoneReason: zoneInfo.reason,
      destAddress: ocr.destAddress,
      blacklistedMatch: zoneInfo.blacklistedMatch,
      ...meta,
      rawOcr: ocr,
      mode: "hybrid",
      timestamp,
    };
  }

  // Deterministic 10-point scoring calibrated to real VN Grab driver net rates
  const ratio = ratePerKm / benchmark;
  const acceptFloor = 1 - config.tolerancePct / 100;

  let baseScore: number;
  if (ratio >= 1.3) {
    baseScore = 10;
  } else if (ratio >= 1.12) {
    baseScore = 9;
  } else if (ratio >= 1.0) {
    baseScore = 8;
  } else if (ratio >= acceptFloor) {
    // Slightly below benchmark -> 6..7 ("tạm ổn, chạy được")
    const progress = config.tolerancePct > 0 ? (ratio - acceptFloor) / (1 - acceptFloor) : 0;
    baseScore = 6 + progress * 1.4;
  } else {
    // Well below benchmark -> 1..5
    const progress = acceptFloor > 0 ? ratio / acceptFloor : 0;
    baseScore = 1 + clamp(progress, 0, 1) * 4.2;
  }

  // Suburban / empty-return penalty + blacklist extra penalty
  let finalScore = baseScore;
  if (zoneInfo.zone === "suburban") {
    finalScore -= config.suburbanPenalty;
  }
  if (zoneInfo.blacklistedMatch) {
    finalScore -= 1;
  }
  const roundedScore = Math.round(clamp(finalScore, 1, 10));

  let verdict: EvaluationResult["verdict"];
  let note: string;
  if (zoneInfo.blacklistedMatch) {
    verdict = roundedScore >= 6 ? "ACCEPTABLE" : "SKIP";
    note = `dính ${zoneInfo.blacklistedMatch}, cân nhắc kỹ`;
  } else if (roundedScore >= 9) {
    verdict = "GREAT";
    note = zoneInfo.zone === "suburban" ? "giá ngon, bù được chiều về" : "rất ngon, nhận liền";
  } else if (roundedScore >= 8) {
    verdict = "GOOD";
    note = zoneInfo.zone === "suburban" ? "ổn, coi chừng rỗng về" : "ổn, nhận tốt";
  } else if (roundedScore >= 6) {
    verdict = "ACCEPTABLE";
    note = zoneInfo.zone === "suburban" ? "tạm ổn, hơi xa" : "tạm ổn, chạy được";
  } else {
    verdict = "SKIP";
    note = zoneInfo.zone === "suburban" ? "bèo lại xa, bỏ" : "giá thấp, cân nhắc bỏ";
  }

  const rateThousand = round1(ratePerKm / 1000);
  const kmDisplay = round1(totalKm);
  const speechText = formatSpeech(config.speakTemplate, {
    score: roundedScore,
    service: ocr.service,
    km: kmDisplay,
    rate: rateThousand,
    fare: Math.round(totalFare / 1000),
    zone: zoneLabel,
    note,
  });

  return {
    ok: true,
    isValid: true,
    speechText,
    score: roundedScore,
    verdict,
    service: ocr.service,
    serviceBucket,
    totalFare,
    baseFare: ocr.baseFare,
    bonus: ocr.bonus,
    totalKm,
    pickupKm: ocr.pickupKm,
    dropKm: ocr.dropKm,
    ratePerKm,
    benchmark,
    zone: zoneInfo.zone,
    zoneReason: zoneInfo.reason,
    destAddress: ocr.destAddress,
    blacklistedMatch: zoneInfo.blacklistedMatch,
    ...meta,
    rawOcr: ocr,
    mode: "hybrid",
    timestamp,
  };
}
