# Kaho — Kahoot trên Cloudflare (Internal Real-time Quiz Platform)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**Kaho** là ứng dụng web thi đấu trắc nghiệm thời gian thực (tương tự Kahoot) được thiết kế để chạy hoàn toàn trên hạ tầng **Cloudflare Serverless** (Workers, Durable Objects, D1 và Workers Static Assets). Dự án hướng tới nhu cầu đào tạo, onboarding, team building nội bộ công ty với chi phí tối ưu và độ ổn định cao ngay cả khi đường truyền Internet văn phòng không ổn định.

---

## Tính năng chính

- **100% Cloudflare Serverless:** Không cần thuê VPS hay bảo trì server nội bộ.
- **Chịu tải tới 350 người chơi đồng thời/phòng:** Sử dụng **Cloudflare Durable Objects (SQLite + WebSocket Hibernation API)** và `setAlarm()` để đếm ngược thời gian phía server chính xác, tối ưu payload broadcast.
- **Tham gia tức thì qua Mã PIN hoặc QR Code:** Người chơi không cần tạo tài khoản — chỉ cần quét QR hoặc nhập mã PIN 6 số + tên hiển thị (tùy chọn yêu cầu Mã NV / Email công ty & khóa 1 tab/thiết bị).
- **Đa dạng chế độ & loại câu hỏi:** Trắc nghiệm 4 đáp án, Đúng/Sai, Chọn nhiều đáp án (`multi_select`), Gõ đáp án ngắn (`type_answer`), Bình chọn nhanh (`poll`) và **Word Cloud**.
- **Âm thanh Game Show & Vận hành chuyên nghiệp:** Mặc định đếm ngược `3-2-1`, hiện câu hỏi trên điện thoại, xáo trộn đáp án, tự động chuyển màn hình (`3s / 5s / 6s / 10s`), cấu hình trực tiếp ở bước tạo bộ câu hỏi để màn hình chờ tập trung hiển thị người chơi đang vào; hiển thị **người trả lời nhanh nhất** kèm điểm & thời gian và đồng hồ đếm ngược chuyển câu tiếp theo; **Host Session Recovery** và **Chạy thử 10 Bot ảo**.
- **Upload ảnh 0đ & Import/Export Excel (`.xlsx` / `.csv`):** Kéo-thả hoặc `Ctrl+V` dán ảnh trực tiếp (tự nén `< 400KB`, lưu Cloudflare D1 + Edge Cache, không cần R2/thẻ tín dụng); xuất báo cáo `.xlsx` 3 sheet chi tiết từng câu hỏi; quản lý & xóa lịch sử câu hỏi đã chơi.
- **Trang Admin bảo mật bằng Cloudflare Access (Email WAF):** Chỉ nhân viên có email công ty hợp lệ (xác thực qua Cloudflare Zero Trust Access + kiểm tra chữ ký JWT `Cf-Access-Jwt-Assertion` trong Worker) mới truy cập được `/admin` và `/host`; hỗ trợ chia sẻ/riêng tư, nhân bản bộ đề và sắp xếp thứ tự câu hỏi.
- **Đa ngôn ngữ (i18n):** Ưu tiên số 1 **Tiếng Việt (`vi`)** và hỗ trợ chuyển đổi **Tiếng Anh (`en`)**.

---

## Kiến trúc hệ thống

```text
Player (Mobile 4G/Wi-Fi) ──(PIN / QR, Public)──▶ Workers Static Assets (React SPA)
                                                        │
                                                 WSS /api/rooms/:pin/ws
                                                        ▼
Admin / Host (Email) ──▶ Cloudflare Access ──▶ Hono API Worker ──▶ Durable Object (QuizRoom)
                              (JWT Check)               │                (SQLite + Hibernation)
                                                        ▼
                                                 Cloudflare D1
                                              (Quizzes, Questions, Sessions)
```

---

## Yêu cầu chuẩn bị (Prerequisites)

- **Node.js** `>= 20.x` và **npm** `>= 10.x` (hoặc `pnpm`)
- **Git** (để quản lý mã nguồn)
- Tài khoản **Cloudflare** (Free tier đã có sẵn Workers, Durable Objects SQLite, D1 và Zero Trust Access cho tối đa 50 Admin/Host)
- Một **Custom Domain** quản lý DNS trên Cloudflare (ví dụ: `kaho.ism.io.vn`) để gắn **Cloudflare Access** cho trang `/admin`

---

## Hướng dẫn Cài đặt & Chạy Local (Development)

### 1. Clone repository & cài dependencies

```bash
git clone https://github.com/likemoue/kaho.git
cd kaho
npm install
```

### 2. Cấu hình biến môi trường local

Sao chép file mẫu `.dev.vars.example` thành `.dev.vars` ở thư mục gốc:

```bash
cp .dev.vars.example .dev.vars
```

Nội dung `.dev.vars` cho môi trường local dev:

```ini
# Chỉ bật ở local dev để giả lập email đã qua Cloudflare Access
DEV_AUTH_BYPASS=true
DEV_AUTH_EMAIL=admin@company.com

# Khi test JWT thật hoặc deploy production, điền thông tin Cloudflare Access:
CF_ACCESS_TEAM_DOMAIN=https://<your-team-name>.cloudflareaccess.com
CF_ACCESS_AUD=<your-access-application-aud-tag>
```

> **Lưu ý bảo mật:** Không bao giờ bật `DEV_AUTH_BYPASS=true` trên môi trường production!

### 3. Khởi tạo D1 database local

```bash
npx wrangler d1 migrations apply kaho-db --local
```

### 4. Chạy dev server & kiểm thử

```bash
# Chạy Worker + Frontend đã build ở local
npm run dev

# Chạy toàn bộ unit & Worker/Durable Object test (Vitest)
npm run test

# Hoặc chạy riêng từng bộ test
npm run test:unit
npm run test:worker

# Chạy giả lập tải 350 WebSocket players đồng thời (cần wrangler dev đang chạy ở cổng 8787)
npm run test:load350
```

---

## Hướng dẫn Deploy lên Cloudflare Production

### Bước 1: Đăng nhập Wrangler & tạo D1 database

```bash
npx wrangler login
npx wrangler d1 create kaho-db
```

Cập nhật `database_id` trả về vào file `wrangler.jsonc`, sau đó chạy migration lên D1 production:

```bash
npx wrangler d1 migrations apply kaho-db --remote
```

### Bước 2: Cấu hình Custom Domain & Secrets

Trong `wrangler.jsonc`, khai báo route/custom domain (ví dụ `kaho.ism.io.vn`):

```jsonc
{
  "routes": [
    { "pattern": "kaho.ism.io.vn", "custom_domain": true }
  ]
}
```

Thiết lập secrets cho Cloudflare Access JWT verification:

```bash
npx wrangler secret put CF_ACCESS_TEAM_DOMAIN
npx wrangler secret put CF_ACCESS_AUD
```

### Bước 3: Build & Deploy

```bash
npm run build
npx wrangler deploy
```

---

## Hướng dẫn cấu hình Cloudflare Access (WAF Email cho `/admin` và `/host`)

Để bảo vệ trang quản trị mà vẫn mở công khai cho 350 người chơi quét QR:

1. Vào **Cloudflare Dashboard → Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Tạo Application bảo vệ các đường dẫn Admin & Host:
   - Domain: `kaho.ism.io.vn`
   - Paths: `/admin`, `/admin/*`, `/api/admin/*`, `/host`, `/host/*`, `/api/host/*`
3. Thêm Policy:
   - **Action:** `Allow`
   - **Include:** `Emails ending in` → `@<ten-mien-cong-ty>` (hoặc danh sách email Admin cụ thể).
   - **Authentication:** `One-time PIN` (gửi mã OTP qua email) hoặc tích hợp Google Workspace / Microsoft Entra ID.
4. Copy **Application Audience (AUD) Tag** và **Team Domain** (`https://<team>.cloudflareaccess.com`) để nạp vào Wrangler secrets ở Bước 2 phía trên.
5. Đảm bảo các đường dẫn dành cho người chơi (`/`, `/play`, `/play/*`, `/api/rooms/*`) **không** nằm trong rule chặn của Access để người chơi vào trực tiếp bằng PIN/QR.

---

## Lộ trình phát triển & Kiểm thử theo giai đoạn

- **Giai đoạn 1:** Khởi tạo Monorepo, Cloudflare Worker + D1 + Đa ngôn ngữ (`vi` / `en`).
- **Giai đoạn 2:** Middleware xác thực Cloudflare Access JWT & Trang Admin CRUD/Import câu hỏi.
- **Giai đoạn 3:** Durable Object `QuizRoom` (SQLite + WebSocket Hibernation + Alarm) & Load test 350 người chơi.
- **Giai đoạn 4:** Giao diện Host (QR Code, PIN lớn, biểu đồ, Podium Top 3, CSV) & Player (Mobile + Reconnect).
- **Giai đoạn 5:** Deploy production lên `kaho.ism.io.vn` & cấu hình Cloudflare Zero Trust Access.

---

## Giấy phép (License)

Dự án được phát hành theo giấy phép **MIT** — xem chi tiết tại file [LICENSE](./LICENSE).
