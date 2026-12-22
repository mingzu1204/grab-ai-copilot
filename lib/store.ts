import * as fs from "fs";
import * as path from "path";
import { CopilotConfig, DEFAULT_CONFIG, EvaluationResult } from "./types";

const CONFIG_KEY = "grab_copilot:config:v1";
const HISTORY_KEY = "grab_copilot:history:v1";
const MAX_HISTORY = 50;

const LOCAL_DIR = path.join(process.cwd(), ".data");
const LOCAL_CONFIG_FILE = path.join(LOCAL_DIR, "config.json");
const LOCAL_HISTORY_FILE = path.join(LOCAL_DIR, "history.json");

let memConfig: CopilotConfig = { ...DEFAULT_CONFIG, benchmarks: { ...DEFAULT_CONFIG.benchmarks } };
let memHistory: EvaluationResult[] = [];

function getRedisCreds(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
  if (url && token) {
    return { url: url.replace(/\/+$/, ""), token };
  }
  return null;
}

export function getStorageMode(): "redis" | "local-file" | "memory" {
  if (getRedisCreds()) return "redis";
  if (!process.env.VERCEL) return "local-file";
  return "memory";
}

async function redisCmd(args: (string | number)[]): Promise<unknown> {
  const creds = getRedisCreds();
  if (!creds) throw new Error("Redis not configured");
  const resp = await fetch(creds.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${creds.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!resp.ok) {
    throw new Error(`Redis HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as { result: unknown; error?: string };
  if (data.error) throw new Error(data.error);
  return data.result;
}

function mergeWithDefaults(partial: Partial<CopilotConfig> | null | undefined): CopilotConfig {
  const p = partial || {};
  return {
    ...DEFAULT_CONFIG,
    ...p,
    benchmarks: {
      ...DEFAULT_CONFIG.benchmarks,
      ...(p.benchmarks || {}),
    },
    blacklistAreas: Array.isArray(p.blacklistAreas)
      ? p.blacklistAreas.map((s) => String(s).trim()).filter(Boolean)
      : [...DEFAULT_CONFIG.blacklistAreas],
  };
}

function ensureLocalDir(): void {
  if (!fs.existsSync(LOCAL_DIR)) {
    fs.mkdirSync(LOCAL_DIR, { recursive: true });
  }
}

export async function loadConfig(): Promise<CopilotConfig> {
  const mode = getStorageMode();
  if (mode === "redis") {
    try {
      const raw = (await redisCmd(["GET", CONFIG_KEY])) as string | null;
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CopilotConfig>;
        memConfig = mergeWithDefaults(parsed);
        return memConfig;
      }
    } catch {
      // fall through to memory copy
    }
    return memConfig;
  }

  if (mode === "local-file") {
    try {
      if (fs.existsSync(LOCAL_CONFIG_FILE)) {
        const raw = fs.readFileSync(LOCAL_CONFIG_FILE, "utf8");
        memConfig = mergeWithDefaults(JSON.parse(raw) as Partial<CopilotConfig>);
      }
    } catch {
      // ignore corrupt local file
    }
  }
  return memConfig;
}

export async function saveConfig(next: Partial<CopilotConfig>): Promise<CopilotConfig> {
  const current = await loadConfig();
  const merged = mergeWithDefaults({
    ...current,
    ...next,
    benchmarks: {
      ...current.benchmarks,
      ...(next.benchmarks || {}),
    },
    updatedAt: new Date().toISOString(),
  });
  memConfig = merged;

  const mode = getStorageMode();
  if (mode === "redis") {
    await redisCmd(["SET", CONFIG_KEY, JSON.stringify(merged)]);
  } else if (mode === "local-file") {
    ensureLocalDir();
    fs.writeFileSync(LOCAL_CONFIG_FILE, JSON.stringify(merged, null, 2), "utf8");
  }
  return merged;
}

export async function resetConfig(): Promise<CopilotConfig> {
  const fresh: CopilotConfig = {
    ...DEFAULT_CONFIG,
    benchmarks: { ...DEFAULT_CONFIG.benchmarks },
    blacklistAreas: [...DEFAULT_CONFIG.blacklistAreas],
    updatedAt: new Date().toISOString(),
  };
  memConfig = fresh;
  const mode = getStorageMode();
  if (mode === "redis") {
    await redisCmd(["SET", CONFIG_KEY, JSON.stringify(fresh)]);
  } else if (mode === "local-file") {
    ensureLocalDir();
    fs.writeFileSync(LOCAL_CONFIG_FILE, JSON.stringify(fresh, null, 2), "utf8");
  }
  return fresh;
}

export async function loadHistory(): Promise<EvaluationResult[]> {
  const mode = getStorageMode();
  if (mode === "redis") {
    try {
      const raw = (await redisCmd(["GET", HISTORY_KEY])) as string | null;
      if (raw) {
        memHistory = JSON.parse(raw) as EvaluationResult[];
      }
    } catch {
      // fall through
    }
    return memHistory;
  }
  if (mode === "local-file") {
    try {
      if (fs.existsSync(LOCAL_HISTORY_FILE)) {
        memHistory = JSON.parse(fs.readFileSync(LOCAL_HISTORY_FILE, "utf8")) as EvaluationResult[];
      }
    } catch {
      // ignore
    }
  }
  return memHistory;
}

export async function appendHistory(item: EvaluationResult): Promise<void> {
  const list = await loadHistory();
  const next = [item, ...list].slice(0, MAX_HISTORY);
  memHistory = next;
  const mode = getStorageMode();
  if (mode === "redis") {
    try {
      await redisCmd(["SET", HISTORY_KEY, JSON.stringify(next)]);
    } catch {
      // don't break /api/check if logging fails
    }
  } else if (mode === "local-file") {
    try {
      ensureLocalDir();
      fs.writeFileSync(LOCAL_HISTORY_FILE, JSON.stringify(next, null, 2), "utf8");
    } catch {
      // ignore
    }
  }
}

export async function clearHistory(): Promise<void> {
  memHistory = [];
  const mode = getStorageMode();
  if (mode === "redis") {
    await redisCmd(["DEL", HISTORY_KEY]);
  } else if (mode === "local-file") {
    try {
      if (fs.existsSync(LOCAL_HISTORY_FILE)) fs.unlinkSync(LOCAL_HISTORY_FILE);
    } catch {
      // ignore
    }
  }
}
