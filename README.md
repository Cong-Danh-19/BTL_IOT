## Cấu hình & Tích hợp CORE IoT

Hệ thống kết nối lên CORE IoT theo mô hình **Gateway Device (`SmartLiving_Gateway_N16R8`)** quản lý **4 thiết bị con** thông qua MQTT Gateway API (`v1/gateway/*`). Để đồng bộ đầy đủ dữ liệu, điều khiển RPC 2 chiều và 3 luồng cảnh báo tự động (`Soil Moisture Low`, `Visitor Detected Alert`, `Access Denied Alert`), thực hiện đúng theo 4 bước sau:

### Bước 1: Tạo thiết bị Gateway trên CORE IoT
1. Đăng nhập vào [CORE IoT](https://app.coreiot.io), vào mục **Entities → Devices** và bấm **+ (Add new device)**.
2. Nhập tên thiết bị là `SmartLiving_Gateway_N16R8` và **bắt buộc tick chọn `Is gateway`**.
3. Mở chi tiết thiết bị vừa tạo, chọn **Copy access token**.

### Bước 2: Nạp `Root Rule Chain`
1. Vào mục **Rule chains → Root Rule Chain**.
2. Chọn biểu tượng **Import rule chain** (mũi tên hướng lên) và nạp tệp `docs/coreiot/root_rule_chain.json` từ mã nguồn dự án.
3. Bấm nút dấu tích xanh **Apply changes** ở góc dưới bên phải để kích hoạt sơ đồ xử lý.

### Bước 3: Cấu hình biến môi trường và khởi chạy Backend
1. Sao chép tệp `.env.example` thành `.env` và dán Access Token ở Bước 1 vào biến `COREIOT_ACCESS_TOKEN`.
2. Cài đặt thư viện và khởi động server:
   ```bash
   npm install
   npm start