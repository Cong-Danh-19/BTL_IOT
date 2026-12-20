# Những điểm code hiện tại khác code gốc

Tài liệu dành cho người làm lại các thay đổi trên bản code gốc. Nội dung lấy từ việc so sánh (diff) trực tiếp các thư mục, ngày 20/12/2026. Chưa biên dịch hay nạp lại board khi viết tài liệu này.

## 1. Thư mục nào là bản nào

| Thư mục (tính từ `Downloads/`) | Là gì |
|---|---|
| `btl_da_don/btl/` | **Code gốc**, dùng làm điểm xuất phát |
| `btl_da_don/backup_truoc_khi_bo_do_am_dat/` | Gốc + thay đổi A, B (mục 3, 4) |
| `btl_da_don/backup_truoc_khi_sua_coreiot/` | Thêm thay đổi C (mục 5) |
| `btl/Smart_Living_IoT/` | **Bản hiện tại**, đủ A, B, C, D: `YoloUNO/`, `N16R8/`, `dashboardw_web/` |

Đường dẫn `YoloUNO/...` và `N16R8/...` bên dưới tính từ `Smart_Living_IoT/`.

Xem diff của một file bất kỳ (chạy trong `Downloads/`):

```bash
git diff --no-index btl_da_don/btl/YoloUNO/src/pump_control.cpp btl/Smart_Living_IoT/YoloUNO/src/pump_control.cpp
```

## 2. Tóm tắt

| | Code gốc | Code hiện tại |
|---|---|---|
| **A. Mở cửa từ xa** | Bị cấm hoàn toàn | Cho phép từ Web và CoreIOT, phải nhập PIN |
| **B. Cho ăn bằng tay khi đang AUTO** | Chờ hết `feed_cooldown_sec` | Chỉ chờ tối đa 10 giây |
| **C. Cảm biến độ ẩm đất** | Có, tưới AUTO theo độ ẩm | Đã bỏ. Tưới theo lệnh hoặc theo lịch |
| **D. Lịch tưới / cho ăn** | Không chạy, web không sửa được | YoloUNO tự chạy, đặt được từ Web và CoreIOT |
| **D. Dashboard CoreIOT** | Nhiều lệnh bị từ chối | Dùng được lịch, cấu hình, công tắc tổng, thao tác nhanh |

Nên làm theo thứ tự A → B → C → D vì D sửa tiếp lên các file của A và C.

## 3. Thay đổi A: mở cửa từ xa bằng PIN

Nguyên tắc: **YoloUNO là nơi duy nhất kiểm tra PIN.** Các tầng khác chỉ chuyển tiếp.

**YoloUNO**
- `include/config_store.h`: thêm `CFG_REMOTE_DOOR 1`. `src/config_store.cpp`: `normalize()` gán `allow_remote_door` theo hằng này.
- `src/door_control.cpp`, `include/door_control.h`: thêm `door_open_remote(src, pin)`. Trả `RS_FORBIDDEN`, `RS_LOCKED`, `RS_BUSY`, `RS_BAD_PIN` hoặc `RS_OK`. Sai 3 lần thì khóa 30 giây, tăng dần.
- `authFail()` nhận thêm tham số `src` để ghi đúng nguồn nhập sai.
- `src/espnow_node.cpp`: lệnh mở cửa gọi `door_open_remote()`, chỉ nhận nguồn `SRC_WEB` và `SRC_COREIOT`. Bỏ dòng ép `allow_remote_door = 0`.

**N16R8**
- `include/yolo_profile.h`: `YP_REMOTE_DOOR` đổi từ 0 thành 1.
- `src/espnow_gateway.cpp`: cho phép lệnh mở cửa từ Web/CoreIOT, chép PIN vào gói lệnh, **không in PIN ra log**.
- `src/tft_display.cpp`: dòng trạng thái mở cửa từ xa hiện `ON (PIN)`.

**Backend** (`Smart_Living_IoT/dashboardw_web/backend/src/modules/`)
- `gateway/protocol.js`: thêm `UNLOCK_DOOR` → `ACT_DOOR_OPEN`, PIN phải gồm 4–8 chữ số.
- `command/command.manager.js`: thêm `redactPayload()`, PIN lưu vào DB và log dưới dạng `***`.
- `coreiot/coreiot.protocol.js`: `openDoor` / `unlockDoor` bắt buộc có `pin`. `setDoorLocked` chỉ dùng để khóa, không mở được.
- `security/security.routes.js`, `simulator/simulator.service.js`: bật cờ `remote_door_open`, thêm mô phỏng `UNLOCK_DOOR`.

**Kiểm tra:** PIN đúng thì cửa mở. PIN sai thì cửa không mở và báo `Sai mat khau`. Sai 3 lần thì bị khóa tạm. Xem `command_logs` không thấy PIN thật.

## 4. Thay đổi B: khoảng nghỉ khi cho ăn bằng tay

Ở chế độ AUTO, `feed_cooldown_sec` cũng là chu kỳ cho ăn, nên lệnh tay gần như luôn bị từ chối.

- `YoloUNO/include/feeder_control.h`: thêm `FEED_MANUAL_GAP_MS 10000UL`.
- `YoloUNO/src/feeder_control.cpp`: khi đang AUTO, khoảng nghỉ là số nhỏ hơn giữa `feed_cooldown_sec` và 10 giây. Khi MANUAL thì giữ nguyên `feed_cooldown_sec`.

**Kiểm tra:** đang AUTO, bấm cho ăn cách lần trước hơn 10 giây thì servo chạy.

## 5. Thay đổi C: bỏ cảm biến độ ẩm đất

**YoloUNO**
- `include/global.h`: xóa `SOIL_MOISTURE_PIN` (GPIO1), các hằng hiệu chuẩn, ngưỡng và `PUMP_TIME_MS`.
- `src/temp_humi_monitor.cpp` và `.h`: xóa phần đọc ADC đất, chỉ còn DHT20.
- `src/pump_control.cpp` và `.h`: viết gọn lại. Bỏ AUTO theo độ ẩm, đếm mẫu khô/ướt và khóa an toàn. Bơm chỉ chạy khi có lệnh và luôn tự dừng: theo `duration_sec` trong lệnh, hoặc `pump_duration_sec` đã lưu nếu lệnh không ghi.
- `src/config_store.cpp`, `src/espnow_node.cpp`, `src/main.cpp`, `src/global.cpp`: bỏ biến, log và trường dữ liệu về đất.

**Giao thức** (`lib/SmartProto/SmartProto.h`, phải giống hệt nhau ở hai board)
- Bỏ `ACT_WATER_MODE` (số 6 để trống, không dùng lại) và `RS_SOIL_WET`.
- Các trường đất được **thay bằng byte dự phòng, không xóa**: `reserved_mode`, `reserved_env[3]`, `reserved_garden[7]`. Nếu xóa, kích thước gói tin đổi và cấu hình đã lưu trong NVS không đọc được.

**N16R8:** bỏ phần đất trong `include/global.h`, `include/yolo_profile.h`, `src/coreiot.cpp`, `src/espnow_gateway.cpp`, `src/tft_display.cpp`. Ô "SOIL" trên màn hình Home thay bằng "DISTANCE".

**Backend và dashboard**
- Bỏ lệnh `SET_WATERING_MODE`, RPC `setWateringMode`, kịch bản mô phỏng `T06_DRY_SOIL` và các trường `soil_*`.
- `telemetry/telemetry.service.js`: thêm `RETIRED_FIELDS`. Cột `soil_*` **vẫn còn trong DB** để giữ lịch sử nhưng API không trả ra.
- File dashboard trong `coreiot/`: bỏ các widget độ ẩm đất.
- Trên tenant CoreIOT phải làm tay: xóa alarm rule "đất khô" trong Device Profile và đóng các alarm đất còn treo.

**Kiểm tra:** bấm tưới thì bơm chạy rồi tự dừng đúng thời lượng. TFT, web và CoreIOT không còn mục độ ẩm đất.

## 6. Thay đổi D: lịch tự động và CoreIOT

Nguyên tắc: **lịch lưu và chạy trên YoloUNO**, backend chỉ gửi lịch xuống và hiển thị lịch mà YoloUNO báo về.

**YoloUNO**
- `src/schedule_task.cpp`: chạy khung giờ tưới và cho ăn (trước đây chỉ có đèn), bất kể đang AUTO hay MANUAL. Nếu thiết bị bận thì thử lại mỗi giây, tối đa 60 lần.
- `src/pump_control.cpp`, `src/feeder_control.cpp`: chấp nhận nguồn `SRC_SCHEDULE`.
- `src/config_store.cpp`: thêm `normalizeSlot()` để loại khung giờ sai. Lần đầu chạy bản mới (`schedVer < 1`), tắt các khung giờ cũ trong NVS để bơm không tự chạy bất ngờ.

**N16R8**
- `src/coreiot.cpp`: thêm lệnh `SET_SCHEDULE`, gửi kèm `schedules` trong gói `state`. Bộ đệm JSON tăng từ 1024 lên 3072 byte.
- `src/espnow_gateway.cpp`: gửi và so sánh thêm `water_slots`, `feed_slots`. Chỉ báo ACK khi YoloUNO trả về cấu hình khớp.

**Định dạng lệnh `SET_SCHEDULE`**

```json
{"device":"light","enabled":true,"days":[1,2,3],"on_time":"18:00","off_time":"22:30"}
{"device":"watering","enabled":true,"days":[1,3,5],"slots":["07:00","17:30"]}
{"device":"feeder","enabled":true,"days":[1,2,3,4,5,6,7],"slots":["07:30","18:00"]}
```

- Tối đa 2 mốc tưới, 3 mốc cho ăn.
- Trong JSON, ngày 1 là thứ Hai, 7 là Chủ nhật. Trong `SpSlot.days`, bit 0 là Chủ nhật, bit 1 là thứ Hai. N16R8 đổi bằng `1 << (d % 7)`.

**Backend**
- `schedule/schedule.service.js`, `schedule.routes.js`: viết lại. `PUT /schedules/:deviceKey` chỉ báo thành công khi YoloUNO xác nhận.
- `gateway/protocol.js`, `gateway/n16r8.mqtt.js`: kiểm tra lịch gửi đi, đọc lịch báo về và phát sự kiện `schedule:update`.
- `coreiot/coreiot.protocol.js`: thêm RPC `setLightSchedule`, `setWateringSchedule`, `setFeedSchedule`, `updateConfig`, `setPanelSwitch`, `triggerScene`. `waterNow` không còn cố định 5 giây.
- `coreiot/coreiot.bridge.js`: đồng bộ lại sau mỗi lệnh 400 ms để công tắc không nhảy ngược. Gửi thêm thuộc tính lịch, trạng thái cửa và phát hiện vật thể.
- `coreiot/*.json`: cập nhật widget cho khớp các RPC trên.

**Kiểm tra:** đặt lịch tưới sau 2 phút, bơm chạy đúng một lần. Khởi động lại YoloUNO, lịch vẫn còn. Công tắc trên CoreIOT không nhảy ngược sau khi bấm.

## 7. Lưu ý khi làm lại

1. **Nạp cả hai board cùng đợt.** `SP_VERSION` vẫn là 1 và kích thước gói không đổi, nên hai bản firmware lệch nhau không bị phát hiện qua số phiên bản.
2. **Web đang chạy là `frontend_old/`**, bản đã build sẵn. Mã nguồn React `frontend/` không được Docker dùng nên đã chuyển sang `btl_da_don/khong_dung/`.
3. **Đổi IP máy chạy Docker** trong `N16R8/src/coreiot.cpp` (`LOCAL_MQTT_DEFAULT_HOST`) và `N16R8/src/global.cpp` (`CORE_IOT_SERVER`). IP hiện tại chỉ đúng với mạng cũ.
4. **Xác thực API đang tắt mặc định** (`API_AUTH_DISABLED` là `true`) vì web cũ không gửi token. Chỉ mở web và backend trên `127.0.0.1`.
5. **Không gửi kèm hay đưa lên Git:** `.env`, `N16R8/include/mqtt_secrets.h` (gồm cả Wi-Fi). Mỗi người chép từ file `.example` rồi tự điền.
6. Trang web của N16R8 được tạo trong `src/task_handler.cpp`. Thư mục `N16R8/data/` chỉ để tạo phân vùng LittleFS trên board mới.

Lệnh nạp và chạy:

```bash
cd Smart_Living_IoT/YoloUNO && pio run -e yolo_uno -t upload
cd ../N16R8 && pio run -e esp32-s3-devkitc-1 -t upload
cd ../dashboardw_web && docker compose up -d --build
docker compose exec backend npm run test:unit
```

## 8. Những chỗ báo cáo PDF chưa khớp code hiện tại

| Báo cáo ghi | Code hiện tại |
|---|---|
| Tưới AUTO theo độ ẩm đất (F05, T06) | Đã bỏ, xem mục 5 |
| Keypad hoạt động (F01, T04) | Tắt: `ENABLE_KEYPAD 0` trong `door_control.cpp` |
| WebServer N16R8 điều khiển qua WebSocket (T07) | Chỉ xem trạng thái và cấu hình, `/ws` trả 403 |
| Có OTA, dùng ElegantOTA (T14) | Tắt, `/update` trả 403 |
| Chân TFT 38/47/48/21/18/17/9/10 | MOSI 11, SCK 12, MISO 13, CS 10, DC 9, RST 14, T_CS 15 |
| Siêu âm lọc trung vị 5 mẫu; Bảng 4.2: < 25 cm, 5 tiếng còi | Báo ngay từ 1 mẫu, ngưỡng 10 cm, 3 tiếng |
| Bảng 4.2: quẹt thẻ kêu 1 tiếng 1 giây | 2 tiếng |
| Gửi lại lệnh sau 900 ms; in struct `EspNowPacket_t` | 300 ms; không có struct này |
| Lịch chạy bằng cron trên Gateway | Chạy trên YoloUNO |
| Topic `smartliving/telemetry`... | `smartliving/n16r8/telemetry`, `state`, `ack`, `command` |
| Bảng `security_events` | `event_logs` |
| Dashboard cổng 5173 | Cổng 8080 |
| `SmartLiving_Door`, `_Lights`, `_Feeder` | `SmartLiving_Door_Security`, `_Lighting`, `_Fish_Feeder` |

Số liệu Chương 4 cần đo lại trên firmware hiện tại: `docs/TEST_REPORT.md` vẫn ghi "NOT RUN" cho toàn bộ phép thử phần cứng.
