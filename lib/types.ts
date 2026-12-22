export type EvalMode = "hybrid" | "prompt";
export type ProviderMode = "auto" | "gemini" | "groq" | "random";

export interface ServiceBenchmarks {
  bikeSaver: number;
  bike: number;
  bikeEnglish: number;
  bikePlus: number;
  food: number;
  express: number;
}

export interface CopilotConfig {
  mode: EvalMode;
  provider: ProviderMode;
  model: string;
  groqModel: string;
  minKm: number;
  tolerancePct: number;
  suburbanPenalty: number;
  benchmarks: ServiceBenchmarks;
  blacklistAreas: string[];
  extraPrompt: string;
  customPromptTemplate: string;
  speakTemplate: string;
  updatedAt: string;
}

export interface OcrResult {
  isValid: boolean;
  service: string;
  baseFare: number;
  bonus: number;
  pickupKm: number;
  dropKm: number;
  destAddress: string;
  zone: "inner" | "suburban" | "unknown";
  paymentMethod?: string;
}

export interface EvaluationResult {
  ok: boolean;
  isValid: boolean;
  speechText: string;
  score: number | null;
  verdict: "INVALID" | "SHORT" | "GREAT" | "GOOD" | "ACCEPTABLE" | "SKIP";
  service?: string;
  serviceBucket?: keyof ServiceBenchmarks;
  totalFare?: number;
  baseFare?: number;
  bonus?: number;
  totalKm?: number;
  pickupKm?: number;
  dropKm?: number;
  ratePerKm?: number;
  benchmark?: number;
  zone?: "inner" | "suburban" | "unknown";
  zoneReason?: string;
  destAddress?: string;
  blacklistedMatch?: string | null;
  latencyMs: number;
  provider?: "gemini" | "groq";
  model: string;
  keyUsed: string;
  attempts: number;
  rawOcr?: OcrResult;
  mode: EvalMode;
  timestamp: string;
}

export const AVAILABLE_MODELS = [
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite (Nhanh nhất ~1.1–1.5s)", thinking: "MINIMAL" },
  { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite (~1.7s)", thinking: "BUDGET0" },
  { id: "gemini-3-flash-preview", label: "Gemini 3 Flash Preview (~2.0s)", thinking: "MINIMAL" },
  { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (~2.8s)", thinking: "BUDGET0" },
] as const;

export const AVAILABLE_GROQ_MODELS = [
  { id: "qwen/qwen3.8-27b", label: "Qwen 3.8 27B Vision (~3.4s)" },
] as const;

export const DEFAULT_OCR_PROMPT = `Đọc màn hình nhận cuốc xe/đơn hàng Grab Việt Nam (bạn am hiểu địa giới TP.HCM mới sau sáp nhập 2025 gồm TP.HCM + Bình Dương + BR-VT, bỏ cấp quận/huyện, chia theo 168 phường/xã/đặc khu mới).
Trả về DUY NHẤT JSON hợp lệ, KHÔNG markdown, KHÔNG giải thích:
{
  "is_valid": true/false,
  "service": "tên dịch vụ hiển thị trên màn hình (vd: Bike, Bike Tiết Kiệm, Bike Plus, Bike English, GrabFood, GrabExpress)",
  "base_fare": số tiền chính VNĐ (số nguyên, vd 123900),
  "bonus": số tiền thưởng thêm VNĐ (số nguyên, 0 nếu không có),
  "pickup_km": số km đón (float, vd 0.69),
  "drop_km": số km giao/chở (float, vd 22.03),
  "dest_address": "địa chỉ điểm đến/trả khách (cuối cùng)",
  "zone": "inner" hoặc "suburban" hoặc "unknown",
  "payment": "Tiền mặt / Thẻ / Ví"
}
Quy tắc:
- Nếu KHÔNG phải màn hình chờ nhận cuốc/đơn Grab (thiếu giá tiền hoặc thiếu km), đặt "is_valid": false và các trường còn lại mặc định 0 hoặc "".
- Với "zone":
  + "inner": các phường nội đô TP.HCM cũ (Sài Gòn, Bến Thành, Tân Định, Cầu Ông Lãnh, Bàn Cờ, Xuân Hòa, Nhiêu Lộc, Q.4/5/6/7/8/10/11, Tân Bình, Tân Phú, Phú Nhuận, Bình Thạnh, Gò Vấp, Bình Tân, khu trung tâm Thủ Đức/An Khánh/Bình Trưng...) — dễ bắt cuốc chiều về.
  + "suburban": các xã vùng ven (Củ Chi, Hóc Môn, Bình Chánh, Nhà Bè, Cần Giờ, Thạnh An), khu Bình Dương cũ (Thuận An, Dĩ An, Thủ Dầu Một, Bến Cát, Tân Uyên, Bàu Bàng, Dầu Tiếng, Phú Giáo), khu BR-VT cũ (Phú Mỹ, Bà Rịa, Vũng Tàu, Long Sơn, Châu Đức, Xuyên Mộc, Đất Đỏ, Côn Đảo), hoặc tỉnh lân cận (Đồng Nai, Biên Hòa, Long Thành, Nhơn Trạch, Tây Ninh, Long An) hay huyện ngoại thành Hà Nội (Gia Lâm, Đông Anh, Sóc Sơn, Hoài Đức, Thanh Trì, Đan Phượng...) — khó bắt cuốc về.`;

export const DEFAULT_CUSTOM_PROMPT = `Bạn là trợ lý tài xế Grab VN (am hiểu địa giới TP.HCM mới sau sáp nhập 2025 gồm TP.HCM + Bình Dương + BR-VT, 168 phường/xã mới).
1) Nếu KHÔNG phải màn hình chờ nhận cuốc/đơn Grab (thiếu giá tiền hoặc km), trả lời ĐÚNG 1 câu: 'Ảnh không phải cuốc'.
2) Tính Tổng tiền = giá chính + thưởng thêm (nếu có); Tổng km = km đón + km giao.
3) Nếu Tổng km < {{minKm}}km: chỉ trả lời 'Cuốc ngắn Xkm (<{{minKm}}km), chạy nhanh gọn.'
4) Nếu Tổng km >= {{minKm}}km: tính đơn giá k/km = (Tổng tiền / Tổng km) / 1000. Chấm điểm /10 thực tế theo mặt bằng tài xế Grab VN thực nhận:
- Bike Tiết Kiệm chuẩn ~{{bikeSaver}}đ/km
- Bike thường / Bike English / GrabFood chuẩn ~{{bike}}đ/km
- GrabExpress chuẩn ~{{express}}đ/km
- Bike Plus chuẩn ~{{bikePlus}}đ/km
Vượt chuẩn >=15%: 9-10/10 (rất ngon). Đạt chuẩn trở lên: 8/10 (ổn, nhận tốt). Hơi thấp (~{{tolerancePct}}%): 6-7/10 (tạm ổn, chạy được). Thấp nhiều: 1-5/10 (bèo, cân nhắc bỏ).
5) Đánh giá điểm đến Nội thành hay Ngoại thành theo TP.HCM mới (nếu ngoại thành/tỉnh xa dễ chạy rỗng về thì trừ {{suburbanPenalty}} điểm).
Trả lời ĐÚNG 1 dòng gọn đẹp dạng: 'X/10 | [dịch vụ] [tổng km]km | [X.X]k/km | [Nội/Ngoại thành]: [đánh giá ngắn].'`;

export const DEFAULT_CONFIG: CopilotConfig = {
  mode: "hybrid",
  provider: "auto",
  model: "gemini-3.1-flash-lite",
  groqModel: "qwen/qwen3.8-27b",
  minKm: 6,
  tolerancePct: 18,
  suburbanPenalty: 1,
  benchmarks: {
    bikeSaver: 3200,
    bike: 4000,
    bikeEnglish: 4000,
    bikePlus: 5000,
    food: 4000,
    express: 4200,
  },
  blacklistAreas: ["Cần Giờ", "Củ Chi", "Bàu Bàng", "Dầu Tiếng", "Phú Giáo", "Xuyên Mộc"],
  extraPrompt: "",
  customPromptTemplate: DEFAULT_CUSTOM_PROMPT,
  speakTemplate: "{score}/10 | {service} {km}km | {rate}k/km | {zone}: {note}",
  updatedAt: new Date(0).toISOString(),
};

export const SUBURBAN_KEYWORDS: string[] = [
  // Old HCMC suburban communes
  "củ chi", "cu chi", "hóc môn", "hoc mon", "bình chánh", "binh chanh",
  "nhà bè", "nha be", "cần giờ", "can gio", "thạnh an", "thanh an",
  // Former Binh Duong (merged into new TP.HCM)
  "bình dương", "binh duong", "thuận an", "thuan an", "dĩ an", "di an",
  "thủ dầu một", "thu dau mot", "bến cát", "ben cat", "tân uyên", "tan uyen",
  "bàu bàng", "bau bang", "dầu tiếng", "dau tieng", "phú giáo", "phu giao",
  // Former Ba Ria - Vung Tau (merged into new TP.HCM)
  "vũng tàu", "vung tau", "bà rịa", "ba ria", "phú mỹ", "phu my",
  "long sơn", "long son", "châu đức", "chau duc", "xuyên mộc", "xuyen moc",
  "đất đỏ", "dat do", "long điền", "long dien", "côn đảo", "con dao",
  // Neighboring provinces
  "đồng nai", "dong nai", "biên hòa", "bien hoa", "long thành", "long thanh",
  "nhơn trạch", "nhon trach", "trảng bom", "trang bom", "tây ninh", "tay ninh",
  "long an", "bến lức", "ben luc", "đức hòa", "duc hoa", "cần giuộc", "can giuoc",
  // Hanoi outer districts (so test images like cuoc.jpg / Ocean Park classify accurately)
  "gia lâm", "gia lam", "đông anh", "dong anh", "sóc sơn", "soc son",
  "hoài đức", "hoai duc", "đan phượng", "dan phuong", "thanh trì", "thanh tri",
  "chương mỹ", "chuong my", "mê linh", "me linh", "ocean park", "vinhomes ocean",
];

export const INNER_CITY_KEYWORDS: string[] = [
  "sài gòn", "sai gon", "bến thành", "ben thanh", "tân định", "tan dinh",
  "cầu ông lãnh", "cau ong lanh", "bàn cờ", "ban co", "xuân hòa", "xuan hoa",
  "nhiêu lộc", "nhieu loc", "quận 1", "quận 3", "quận 4", "quận 5", "quận 6",
  "quận 7", "quận 8", "quận 10", "quận 11", "phú nhuận", "phu nhuan",
  "bình thạnh", "binh thanh", "tân bình", "tan binh", "tân phú", "tan phu",
  "gò vấp", "go vap", "bình tân", "binh tan", "thủ đức", "thu duc",
  "an khánh", "an khanh", "thảo điền", "thao dien", "bình trưng", "binh trung",
  "cát lái", "cat lai", "chợ lớn", "cho lon", "vĩnh hội", "vinh hoi",
  "khánh hội", "khanh hoi", "đức nhuận", "duc nhuan", "gia định", "gia dinh",
  "ba đình", "hoàn kiếm", "đống đa", "hai bà trưng", "cầu giấy", "thanh xuân",
];
