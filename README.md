# Grab AI Copilot (Vercel API + Safari Dashboard)

API trung gian trên Vercel giúp tài xế Grab VN phân tích màn hình cuốc xe trong ~1–2 giây bằng pool **5 Gemini API key** (round-robin + auto failover), tính toán chuẩn xác theo từng dịch vụ (`Bike Tiết Kiệm`, `Bike`, `Bike English`, `Bike Plus`, `GrabFood`, `GrabExpress`) và địa giới **TP.HCM mới sau sáp nhập 2025** (TP.HCM + Bình Dương + BR-VT).

## 1. Cấu trúc
- `api/check.ts` — `POST /api/check` (nhận raw binary image, `multipart/form-data`, hoặc JSON `{ image: base64 }`). Thêm `?format=text` để trả thẳng 1 dòng text tiếng Việt cho iOS Shortcuts.
- `api/config.ts` — `GET/POST /api/config` (đọc/lưu/reset cấu hình).
- `api/history.ts` — `GET/DELETE /api/history` (lịch sử các cuốc đã quét).
- `api/health.ts` — `GET /api/health` (kiểm tra key pool đã che + storage mode).
- `public/` — Bảng điều khiển tối ưu cho iPhone Safari.

## 2. Đẩy lên GitHub (KHÔNG bao giờ commit `.env.local`!)
```powershell
cd C:\tools\grab-ai-copilot
git remote add origin https://github.com/<USERNAME>/<REPO>.git
git branch -M main
git push -u origin main
```

## 3. Deploy lên Vercel
1. Vào [vercel.com/new](https://vercel.com/new) → Import repo GitHub vừa đẩy.
2. Trong mục **Environment Variables**, thêm:
   - `GEMINI_API_KEYS` = 5 key cách nhau bởi dấu phẩy (`key1,key2,key3,key4,key5`)
   - `ADMIN_PIN` = *(tùy chọn)* mã PIN bảo vệ bảng điều khiển và `/api/check`
3. *(Tùy chọn để lưu cấu hình & lịch sử vĩnh viễn)*: Trong Vercel Dashboard → **Storage** → nối **Upstash Redis** miễn phí (tự inject `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN`).
4. Bấm **Deploy**.

## 4. Tạo iOS Shortcut (chỉ 4 bước)
1. Mở app **Phím tắt (Shortcuts)** → bấm **+** → đặt tên **Check cuốc**.
2. Thêm **Chụp ảnh màn hình** (*Take Screenshot*).
3. Thêm **Lấy nội dung của URL** (*Get Contents of URL*):
   - URL: `https://<ten-project>.vercel.app/api/check?format=text`
   - Method: `POST`
   - Request Body: **File** (*Tệp*) → chọn biến **Screenshot** (*Ảnh màn hình*)
4. Thêm **Đọc văn bản** (*Speak Text*) → Ngôn ngữ **Tiếng Việt**, tốc độ ~`1.1x`.

Gắn vào **AssistiveTouch (Chạm một lần)** để bấm 1 chạm khi có cuốc!
