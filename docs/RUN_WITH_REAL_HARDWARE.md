# Chạy Smart Living IoT với mạch thật

## Trạng thái mã nguồn hiện tại

Trong repo hiện chỉ có sketch mẫu cầu nối N16R8 tại `firmware_gateway_snippet/n16r8_mqtt_espnow_bridge.ino`. Repo chưa có firmware YoloUNO điều khiển RFID, keypad, servo, LED, bơm, cảm biến và trả ACK/telemetry. Sketch N16R8 còn MAC/Wi-Fi mẫu, chỉ nhận lệnh MQTT, chưa xử lý sự kiện ESP-NOW hoặc gói đồng bộ thẻ RFID, và đang gửi độ ẩm không khí cố định `68.0`.

Vì vậy WebServer có thể chạy với `SIMULATOR_ENABLED=false`, nhưng repo hiện chưa đủ firmware để chạy trọn vẹn các use case trên mạch. Cần nạp firmware YoloUNO tương ứng và hoàn thiện luồng sự kiện/RFID trên N16R8. Lịch chạy theo kiến trúc hiện tại cần backend local hoạt động; không lấy ACK giả lập làm bằng chứng mạch đã thực thi.

## 1. Chuẩn bị kết nối mạng

1. Kết nối máy tính chạy Docker và N16R8 vào cùng mạng Wi-Fi/LAN.
2. Trên Windows, chạy `ipconfig` và lấy địa chỉ IPv4 của máy tính trong mạng đó, ví dụ `192.168.1.25`.
3. Đảm bảo firewall cho phép kết nối TCP cục bộ tới cổng MQTT `1883` từ N16R8. Không mở cổng này ra Internet.
4. MQTT_HOST trong sketch N16R8 phải là IPv4 của máy tính, không phải `localhost`, `127.0.0.1` hay tên service Docker `mosquitto`.

## 2. Điền cấu hình N16R8

Mở `firmware_gateway_snippet/n16r8_mqtt_espnow_bridge.ino` và thay:

- `WIFI_SSID`, `WIFI_PASS`: Wi-Fi của mô hình.
- `MQTT_HOST`: IPv4 máy tính chạy Docker.
- `YOLOUNO_MAC`: MAC Wi-Fi thực tế của YoloUNO, lấy từ Serial Monitor hoặc firmware YoloUNO.

Hai ESP32 phải dùng cùng kênh Wi-Fi cho ESP-NOW. Firmware YoloUNO phải dùng đúng cấu trúc `EspNowPacket` trong sketch N16R8: cùng thứ tự trường và kích thước; phản hồi ACK/NACK phải giữ nguyên `command_id`. N16R8 dùng `msg_type=2` cho ACK/NACK và `msg_type=3` cho telemetry; telemetry hiện ánh xạ `value1=soil_raw`, `value2=soil_percent`, `float1=distance_cm`, `float2=temperature_c`.

Lịch hiện được lưu trong PostgreSQL của backend. Bộ lập lịch backend phát lệnh thiết bị qua MQTT vào đúng giờ, vì vậy N16R8 không cần nhận gói cấu hình `smartliving/n16r8/schedule` để chạy lịch theo kiến trúc hiện tại; backend và MQTT local phải đang hoạt động. Nếu muốn lịch vẫn chạy khi backend tắt, nhóm phần cứng cần bổ sung lưu và thực thi lịch trong firmware. Danh sách UID vẫn cần xử lý `smartliving/n16r8/rfid_sync` trong firmware đầy đủ. Sketch mẫu cũng chưa xử lý `msg_type=4` (event).

## 3. Chuyển backend sang mạch thật

Sửa `.env` trong thư mục dự án, giữ kín các token và PIN:

```dotenv
SIMULATOR_ENABLED=false
COREIOT_ENABLED=true
COREIOT_ACCESS_TOKEN=token_MQTT_cua_gateway
DOOR_REMOTE_PIN=PIN_mo_cua_tu_Web
```

Nếu chưa nối CoreIoT, đặt `COREIOT_ENABLED=false`. Giữ `LOCAL_MQTT_URL` trong Docker là `mqtt://mosquitto:1883`; chỉ sketch N16R8 dùng IPv4 máy tính. `DOOR_REMOTE_PIN` là PIN mà Web yêu cầu khi mở cửa từ xa. Lệnh mở cửa từ CoreIoT dùng xác thực tài khoản CoreIoT và gateway lấy PIN từ backend.

Khởi động hoặc dựng lại các dịch vụ:

```powershell
docker compose up -d --build
docker compose ps
docker compose logs -f backend mosquitto
```

WebServer: `http://localhost:8080`.

## 4. Nạp và bật mạch

1. Nạp sketch N16R8 sau khi thay Wi-Fi, IP MQTT và MAC.
2. Nạp firmware YoloUNO có cùng giao thức gói tin và các lệnh Smart Living. Repo này hiện không kèm firmware đó.
3. Mở Serial Monitor ở `115200` baud và xác nhận N16R8 vào Wi-Fi, kết nối MQTT, khởi tạo ESP-NOW và thêm được peer YoloUNO.
4. Bật YoloUNO; xác nhận nó ở cùng kênh và gửi telemetry thật. Trên Web cần thấy trạng thái ESP-NOW hoạt động và số đo thay đổi theo cảm biến.
5. Thử lần lượt đèn, trạng thái cửa, rồi servo cho cá khi chưa đổ thức ăn. Kiểm tra tín hiệu điều khiển bơm bằng đồng hồ hoặc đèn báo trước; khi chạy bơm, mồi nước và dẫn ống vào khay để tránh chạy khô/tràn.
6. Khi CoreIoT được cấu hình, dùng công tắc `feeder_auto` sẵn có để chọn AUTO/MANUAL. Lịch cho cá được sửa từ thao tác “Điều chỉnh lịch” trên widget lịch hiện có; không còn công tắc bật/tắt lịch. MANUAL bỏ qua lịch, còn AUTO chạy theo các mốc đã lưu.

Nếu dashboard CoreIoT đã tồn tại, chế độ import `ensure` không ghi đè dashboard cũ. Hãy import file `coreiot/smart_living_iot_-_gateway_&_child_devices.json` vào dashboard đang dùng, hoặc dùng `COREIOT_DASHBOARD_IMPORT_MODE=replace` cho một lần bootstrap có chủ ý rồi trả về `ensure`.

## 5. RFID và giới hạn hiện tại

Danh sách RFID trên Web là whitelist UID: thêm UID để cấp quyền, khóa UID để từ chối thẻ đó. Backend hiện phát thay đổi lên MQTT topic `smartliving/n16r8/rfid_sync`, nhưng sketch N16R8 chưa subscribe topic này và firmware YoloUNO không có trong repo. Vì vậy thao tác thêm/khóa thẻ hiện chưa đủ để cập nhật whitelist trong mạch thật; cần hoàn thiện cả hai firmware trước khi dựa vào danh sách này để kiểm soát cửa.

## An toàn phần cứng

- Không cấp nguồn bơm hoặc servo trực tiếp từ GPIO/nguồn 3.3V của ESP32; dùng nguồn và driver phù hợp, nối mass chung theo sơ đồ mạch.
- Bơm cần MOSFET/driver và diode bảo vệ theo thiết kế.
- HC-SR04 thường có chân ECHO 5V; hạ mức xuống 3.3V trước khi vào ESP32-S3.
- Kiểm tra pin GPIO theo đúng board YoloUNO và dây thực tế; repo không kèm sơ đồ pin hoàn chỉnh.
