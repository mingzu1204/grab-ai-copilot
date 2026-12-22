const $ = (id) => document.getElementById(id);

let currentBlob = null;
let lastSpeech = "";
let adminPin = localStorage.getItem("grab_copilot_pin") || "";

function headers(extra = {}) {
  const h = { ...extra };
  if (adminPin) h["x-admin-pin"] = adminPin;
  return h;
}

function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add("hidden"), 2200);
}

function speakVi(text) {
  if (!text || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "vi-VN";
  u.rate = 1.1;
  window.speechSynthesis.speak(u);
}

// Tabs
document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tab}`));
    if (tab === "history") loadHistory();
  });
});

// PIN
$("savePinBtn").addEventListener("click", () => {
  adminPin = $("pinInput").value.trim();
  localStorage.setItem("grab_copilot_pin", adminPin);
  updateShortcutUrl();
  toast("Đã lưu PIN trên Safari");
});

function updateShortcutUrl() {
  const base = `${location.origin}/api/check?format=text`;
  const url = adminPin ? `${base}&pin=${encodeURIComponent(adminPin)}` : base;
  $("shortcutUrl").textContent = url;
}

$("copyUrlBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("shortcutUrl").textContent);
    toast("Đã sao chép URL!");
  } catch {
    toast("Giữ vào URL để copy thủ công");
  }
});

// Health & Config
async function loadHealth() {
  try {
    const r = await fetch("/api/health");
    const d = await r.json();
    const provLabel = { auto: "Auto", gemini: "Gemini", groq: "Groq", random: "Random" }[d.provider] || d.provider;
    $("keyBadge").textContent = `${d.geminiKeyCount || 0}G + ${d.groqKeyCount || 0}Q`;
    $("statusLine").textContent = `${provLabel} • ${d.mode === "hybrid" ? "Hybrid" : "Full Prompt"} • ${d.storage}`;
    if (d.pinRequired) {
      $("pinBanner").classList.remove("hidden");
      $("pinInput").value = adminPin;
    }
  } catch {
    $("statusLine").textContent = "Không kết nối được /api/health";
  }
}

async function loadConfigUI() {
  try {
    const r = await fetch("/api/config", { headers: headers() });
    const d = await r.json();
    const sel = $("cfgModel");
    sel.innerHTML = "";
    (d.models || []).forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.label;
      sel.appendChild(opt);
    });
    const gsel = $("cfgGroqModel");
    gsel.innerHTML = "";
    (d.groqModels || []).forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.label;
      gsel.appendChild(opt);
    });
    applyConfigToForm(d.config);
    $("storageBadge").textContent = d.storage === "redis" ? "Redis (bền vững)" : d.storage === "local-file" ? "Local file" : "Memory (tạm)";
    if (d.storage === "memory") {
      $("cfgNotice").textContent = "Lưu ý: Chưa nối Upstash Redis/KV nên cấu hình lưu tạm trên instance Vercel. Nối Upstash miễn phí để lưu vĩnh viễn.";
    }
  } catch (e) {
    toast("Lỗi tải cấu hình");
  }
}

function applyConfigToForm(c) {
  $("cfgMode").value = c.mode;
  $("cfgProvider").value = c.provider || "auto";
  $("cfgModel").value = c.model;
  $("cfgGroqModel").value = c.groqModel || "qwen/qwen3.8-27b";
  $("cfgMinKm").value = c.minKm;
  $("cfgTolerance").value = c.tolerancePct;
  $("cfgPenalty").value = c.suburbanPenalty;
  $("bmBikeSaver").value = c.benchmarks.bikeSaver;
  $("bmBike").value = c.benchmarks.bike;
  $("bmBikeEnglish").value = c.benchmarks.bikeEnglish;
  $("bmBikePlus").value = c.benchmarks.bikePlus;
  $("bmFood").value = c.benchmarks.food;
  $("bmExpress").value = c.benchmarks.express;
  $("cfgBlacklist").value = (c.blacklistAreas || []).join(", ");
  $("cfgExtraPrompt").value = c.extraPrompt || "";
  $("cfgSpeakTemplate").value = c.speakTemplate || "";
  $("cfgCustomPrompt").value = c.customPromptTemplate || "";
}

$("saveCfgBtn").addEventListener("click", async () => {
  const payload = {
    mode: $("cfgMode").value,
    provider: $("cfgProvider").value,
    model: $("cfgModel").value,
    groqModel: $("cfgGroqModel").value,
    minKm: Number($("cfgMinKm").value),
    tolerancePct: Number($("cfgTolerance").value),
    suburbanPenalty: Number($("cfgPenalty").value),
    benchmarks: {
      bikeSaver: Number($("bmBikeSaver").value),
      bike: Number($("bmBike").value),
      bikeEnglish: Number($("bmBikeEnglish").value),
      bikePlus: Number($("bmBikePlus").value),
      food: Number($("bmFood").value),
      express: Number($("bmExpress").value),
    },
    blacklistAreas: $("cfgBlacklist").value.split(",").map((s) => s.trim()).filter(Boolean),
    extraPrompt: $("cfgExtraPrompt").value,
    speakTemplate: $("cfgSpeakTemplate").value,
    customPromptTemplate: $("cfgCustomPrompt").value,
  };

  try {
    const r = await fetch("/api/config", {
      method: "POST",
      headers: headers({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    const d = await r.json();
    if (!r.ok) {
      toast(d.error || "Lưu thất bại");
      return;
    }
    applyConfigToForm(d.config);
    loadHealth();
    toast("Đã lưu cấu hình!");
  } catch {
    toast("Lỗi mạng khi lưu");
  }
});

$("resetCfgBtn").addEventListener("click", async () => {
  if (!confirm("Đưa tất cả ngưỡng & prompt về mặc định tối ưu?")) return;
  try {
    const r = await fetch("/api/config?action=reset", {
      method: "POST",
      headers: headers(),
    });
    const d = await r.json();
    if (!r.ok) {
      toast(d.error || "Không reset được");
      return;
    }
    applyConfigToForm(d.config);
    loadHealth();
    toast("Đã reset về mặc định");
  } catch {
    toast("Lỗi mạng");
  }
});

// Client-side resize to 720px JPEG for blazing-fast Safari upload
function resizeToJpeg(file, maxWidth = 720, quality = 0.65) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxWidth / img.width);
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Canvas export failed"))),
        "image/jpeg",
        quality
      );
    };
    img.onerror = reject;
    img.src = url;
  });
}

$("imageInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    currentBlob = await resizeToJpeg(file);
    $("uploadLabel").textContent = `${file.name} (${Math.round(currentBlob.size / 1024)} KB)`;
    const pUrl = URL.createObjectURL(currentBlob);
    $("previewImg").src = pUrl;
    $("previewImg").classList.remove("hidden");
    $("analyzeBtn").disabled = false;
  } catch {
    toast("Không đọc được ảnh");
  }
});

$("analyzeBtn").addEventListener("click", async () => {
  if (!currentBlob) return;
  const btn = $("analyzeBtn");
  btn.disabled = true;
  btn.textContent = "Đang phân tích...";
  try {
    const r = await fetch("/api/check", {
      method: "POST",
      headers: headers({ "Content-Type": "image/jpeg" }),
      body: currentBlob,
    });
    const d = await r.json();
    if (!r.ok) {
      toast(d.error || "Lỗi phân tích");
      return;
    }
    renderResult(d);
  } catch {
    toast("Lỗi kết nối server");
  } finally {
    btn.disabled = false;
    btn.textContent = "Phân tích ngay";
  }
});

function renderResult(d) {
  $("resultCard").classList.remove("hidden");
  lastSpeech = d.speechText || "";
  $("speechOut").textContent = lastSpeech;

  const sc = $("scoreCircle");
  sc.className = "score-circle " + String(d.verdict || "invalid").toLowerCase();
  sc.textContent = d.score != null ? `${d.score}/10` : d.verdict === "SHORT" ? "<6km" : "!";

  const verdictMap = {
    GREAT: "RẤT NGON",
    GOOD: "KHÁ ỔN",
    ACCEPTABLE: "TẠM CHẤP NHẬN",
    SKIP: "CÂN NHẮC BỎ",
    SHORT: "CUỐC NGẮN",
    INVALID: "KHÔNG HỢP LỆ",
  };
  $("verdictTag").textContent = verdictMap[d.verdict] || d.verdict;

  const rows = [
    ["Dịch vụ", d.service || "-"],
    ["Tổng tiền", d.totalFare ? `${d.totalFare.toLocaleString("vi-VN")}đ${d.bonus ? ` (+${d.bonus.toLocaleString("vi-VN")})` : ""}` : "-"],
    ["Tổng km", d.totalKm != null ? `${d.totalKm} km (${d.pickupKm || 0} + ${d.dropKm || 0})` : "-"],
    ["Đơn giá", d.ratePerKm ? `${d.ratePerKm.toLocaleString("vi-VN")}đ/km` : "-"],
    ["Khu vực", d.zone ? `${d.zone === "suburban" ? "Ngoại thành" : d.zone === "inner" ? "Nội thành" : "Chưa rõ"}` : "-"],
    ["Tốc độ", `${d.latencyMs} ms • ${d.provider || ""} ${d.keyUsed} (lần ${d.attempts})`],
  ];
  if (d.destAddress) rows.push(["Điểm đến", d.destAddress]);

  $("resultGrid").innerHTML = rows
    .map(([k, v]) => `<div class="stat"><div class="k">${escapeHtml(k)}</div><div class="v">${escapeHtml(String(v))}</div></div>`)
    .join("");
  $("rawJsonOut").textContent = JSON.stringify(d, null, 2);
}

$("speakBtn").addEventListener("click", () => speakVi(lastSpeech));

async function loadHistory() {
  try {
    const r = await fetch("/api/history", { headers: headers() });
    const d = await r.json();
    const list = $("historyList");
    if (!d.items || d.items.length === 0) {
      list.innerHTML = '<p class="muted small">Chưa có cuốc nào.</p>';
      return;
    }
    list.innerHTML = d.items
      .map((it) => {
        const time = new Date(it.timestamp).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
        const scoreStr = it.score != null ? `${it.score}/10` : it.verdict;
        return `
          <div class="history-item">
            <div class="top">
              <span>${escapeHtml(scoreStr)} • ${escapeHtml(it.service || "Grab")}</span>
              <span class="muted">${time}</span>
            </div>
            <div class="desc">${escapeHtml(it.speechText || "")}</div>
            <div class="meta">${it.ratePerKm ? `${it.ratePerKm.toLocaleString("vi-VN")}đ/km • ` : ""}${it.latencyMs} ms • ${escapeHtml(it.keyUsed || "")}</div>
          </div>
        `;
      })
      .join("");
  } catch {
    toast("Lỗi tải lịch sử");
  }
}

$("clearHistoryBtn").addEventListener("click", async () => {
  try {
    await fetch("/api/history", { method: "DELETE", headers: headers() });
    loadHistory();
    toast("Đã xóa lịch sử");
  } catch {
    toast("Lỗi xóa lịch sử");
  }
});

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

updateShortcutUrl();
loadHealth();
loadConfigUI();
