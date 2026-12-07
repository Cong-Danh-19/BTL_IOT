# Hướng dẫn Cài đặt WebServer & Đồng bộ IoT Gateway + Thiết bị con trên CORE IoT

## Phần 1: Tạo thiết bị IoT Gateway và lấy Access Token trên CORE IoT

1. Truy cập CORE IoT tại địa chỉ https://app.coreiot.io và đăng nhập vào tài khoản của bạn.
2. Ở menu bên trái, chọn **Entities → Devices**.
3. Bấm nút **+** (góc trên bên phải) → chọn **Add new device**:
   - **Name**: `SmartLiving_Gateway_N16R8`
   - **Device profile**: giữ nguyên `default`
   - **QUAN TRỌNG**: Tích chọn ô **Is gateway** (đánh dấu thiết bị này là IoT Gateway).
4. Bấm **Add**.
5. Tại danh sách **Devices**, mở chi tiết `SmartLiving_Gateway_N16R8` vừa tạo → bấm **Copy access token** để sao chép token của Gateway.

> **Lưu ý về các thiết bị con (Child Devices):**
> Bạn **không cần** tạo thủ công các thiết bị con trên CORE IoT. Ngay khi Gateway local kết nối thành công bằng token của `SmartLiving_Gateway_N16R8`, hệ thống tự động gửi bản tin `v1/gateway/connect` để tạo và liên kết (`Contains`) **4 thiết bị con** dưới Gateway:
> - `SmartLiving_Door_Security` (Cửa thông minh, RFID/Keypad, HC-SR04 Ultrasonic)
> - `SmartLiving_Lighting` (Nhóm 3 đèn LED & Touch vật lý)
> - `SmartLiving_Garden` (Cảm biến độ ẩm đất, DHT20, Bơm tưới AUTO/MANUAL)
> - `SmartLiving_Fish_Feeder` (Bộ cho cá ăn Servo đĩa xoay)

---

## Phần 2: Cấu hình Token & Khởi chạy IoT Gateway + WebServer (Docker)

1. Mở thư mục gốc của dự án WebServer trên máy tính, tạo file `.env` từ file mẫu `.env.example` (nếu chưa có):

```bash
cp .env.example .env
```

2. Mở file `.env` và dán chuỗi Access Token vừa copy ở Phần 1 vào biến `COREIOT_ACCESS_TOKEN`:

```env
COREIOT_ENABLED=true
COREIOT_HOST=app.coreiot.io
COREIOT_PORT=1883
COREIOT_ACCESS_TOKEN=DÁN_ACCESS_TOKEN_GATEWAY_CỦA_BẠN_VÀO_ĐÂY
COREIOT_GATEWAY_NAME=SmartLiving_Gateway_N16R8
COREIOT_CHILD_DOOR=SmartLiving_Door_Security
COREIOT_CHILD_LIGHT=SmartLiving_Lighting
COREIOT_CHILD_GARDEN=SmartLiving_Garden
COREIOT_CHILD_FEEDER=SmartLiving_Fish_Feeder
```

*(Lưu ý: Không thêm dấu ngoặc kép hoặc khoảng trắng thừa ở hai đầu chuỗi token).*

3. Mở Terminal / PowerShell tại thư mục gốc chứa file `docker-compose.yml`, chạy lệnh build và khởi động toàn bộ dự án:

```bash
docker compose up -d --build
```

4. Kiểm tra trên CORE IoT (**Entities → Devices** và tab **Relations** của `SmartLiving_Gateway_N16R8`):
   - Thấy thiết bị Gateway `SmartLiving_Gateway_N16R8` ở trạng thái **Active**.
   - Thấy 4 thiết bị con tự động xuất hiện và có quan hệ `Contains` từ Gateway.
   - Khi thử ngắt kết nối ESP-NOW (Simulator T09 hoặc ngắt phần cứng), Gateway local gửi `v1/gateway/disconnect` để đồng bộ trạng thái offline của các thiết bị con lên CORE IoT; khi khôi phục sẽ gửi lại `v1/gateway/connect`.

---

## Phần 3: Import Dashboard JSON & Kiểm tra Entity Aliases

1. Trên giao diện CORE IoT, chọn menu **Dashboards** ở thanh bên trái.
2. Bấm nút **+** (góc trên bên phải) → chọn **Import dashboard**.
3. Kéo thả hoặc chọn file `coreiot/smart_living_iot_-_gateway_&_child_devices.json` đi kèm trong thư mục dự án → bấm **Import**.
4. **Kiểm tra Entity Aliases**:
   Dashboard đã cấu hình sẵn **6 Entity Aliases** theo bộ lọc `entityName` (tự động khớp tên thiết bị mà không phụ thuộc UUID tài khoản):
   - `gateway_n16r8` → Device `SmartLiving_Gateway_N16R8`
   - `child_door_security` → Device `SmartLiving_Door_Security`
   - `child_lighting` → Device `SmartLiving_Lighting`
   - `child_garden` → Device `SmartLiving_Garden`
   - `child_fish_feeder` → Device `SmartLiving_Fish_Feeder`
   - `all_smartliving_devices` → Tất cả thiết bị bắt đầu bằng `SmartLiving_` (Gateway + 4 thiết bị con cho widget Tổng quan thiết bị, Ảnh mô hình & Cảnh báo)

   Nếu bạn đổi tên Gateway hoặc thiết bị con trong `.env`, hãy mở Dashboard → bấm biểu tượng **Edit mode** (cây bút màu cam) → **Entity aliases** để chỉnh lại tên khớp với `.env` rồi bấm **Save** → **Apply changes (✓)**.

---

## Phần 4: Luồng đồng bộ dữ liệu & lệnh điều khiển 2 chiều qua Gateway

- **Chiều lên (Local Devices → Local Gateway → CORE IoT):**
  - `YoloUNO` → `ESP-NOW` → `N16R8` → `Local Mosquitto` → `coreiot.bridge.js` → publish `v1/gateway/telemetry` & `v1/gateway/attributes` phân tách theo từng thiết bị con, đồng thời cập nhật trạng thái cầu nối lên `v1/devices/me/telemetry` & `v1/devices/me/attributes` của Gateway.
- **Chiều xuống (CORE IoT → Local Gateway → Local Devices):**
  - Khi người dùng bấm nút điều khiển trên widget của thiết bị con ở Dashboard CORE IoT, CORE IoT gửi RPC qua topic `v1/gateway/rpc` kèm tên thiết bị con (`device`) và `method/params`.
  - Gateway local (`coreiot.bridge.js`) tiếp nhận, tạo `command_id` qua `CommandManager`, chuyển xuống `Local Mosquitto (smartliving/n16r8/command)` → `N16R8` → `ESP-NOW` → `YoloUNO`.
  - Sau khi `YoloUNO` thực thi và trả `ACK/NACK`, Gateway local trả kết quả RPC về `v1/gateway/rpc` và đồng bộ trạng thái thực tế lên cả WebServer lẫn CORE IoT.

Dashboard đi kèm có các lệnh RPC `setLight`, `setWateringMode`, `waterNow`, `setFeedMode`, `feedNow`, `unlockDoor`, cùng `setLightSchedule`, `setWateringSchedule`, `setFeedSchedule` và `updateConfig`. Biểu mẫu lịch cho chọn ngày áp dụng; lịch cho cá ăn có thể đặt khoảng nghỉ tối thiểu. Khi lưu từ CoreIoT, backend ghi lịch vào PostgreSQL dùng chung với WebServer; bộ lập lịch cục bộ đọc lịch này và phát lệnh qua MQTT đến N16R8 vào thời điểm đã đặt. Đây không phải lịch được lưu độc lập trên cloud CoreIoT. `temperature_c` chỉ là dữ liệu tùy chọn nếu dùng DHT20; đề tài không cần ngưỡng hoặc alarm nhiệt độ. Nếu dashboard cùng tên đã có trên tenant, dùng chế độ `replace` theo [TEAM_SETUP_GUIDE.md](TEAM_SETUP_GUIDE.md) sau khi export bản hiện tại để nhận biểu mẫu lịch mới.

## Door access and PIN alarm
See [COREIOT_DOOR_SECURITY.md](COREIOT_DOOR_SECURITY.md) for account-authorized remote door access and the additional alarm rule for SmartLiving_Door_Profile.

For a repeatable team setup with automatic dashboard import, see [TEAM_SETUP_GUIDE.md](TEAM_SETUP_GUIDE.md).
