# Giao tiếp ESP-NOW giữa N16R8 (Gateway) và YoloUNO (Node)

Tài liệu này mô tả cách hai board trong dự án Smart Living IoT trao đổi dữ liệu qua ESP-NOW: giao thức, cách ghép cặp, luồng lệnh, đồng bộ cấu hình, và các hạn chế hiện tại.

**Mã nguồn liên quan**

| Thành phần | File |
|---|---|
| Giao thức dùng chung | [N16R8/lib/SmartProto/SmartProto.h](../../N16R8/lib/SmartProto/SmartProto.h), [YoloUNO/lib/SmartProto/SmartProto.h](../../YoloUNO/lib/SmartProto/SmartProto.h) |
| Gateway (N16R8) | [N16R8/src/espnow_gateway.cpp](../../N16R8/src/espnow_gateway.cpp) |
| Node (YoloUNO) | [YoloUNO/src/espnow_node.cpp](../../YoloUNO/src/espnow_node.cpp) |
| Chế độ WiFi của gateway | [N16R8/src/task_wifi.cpp](../../N16R8/src/task_wifi.cpp) |

> Hai bản `SmartProto.h` phải luôn giống nhau ở phần struct (`#pragma pack`). Khi sửa giao thức, sửa đồng thời cả hai file.

---

## 1. Tổng quan

```
 Web / TFT / CoreIOT
          │
          ▼
 ┌─────────────────────┐        ESP-NOW         ┌──────────────────────┐
 │  N16R8  (Gateway)   │ ── CMD / CONFIG / ───▶ │  YoloUNO  (Node)     │
 │  WiFi AP + STA      │    TIME / HELLO_ACK    │  WiFi STA (không     │
 │  Web server, TFT,   │                        │  kết nối router)     │
 │  CoreIOT MQTT       │ ◀── STATE / EVENT / ── │  Điều khiển cửa, đèn,│
 └─────────────────────┘     ACK / HELLO        │  bơm, feeder, cảm biến│
                                                └──────────────────────┘
```

- Hệ thống có **một gateway** và **một node**, giao tiếp unicast sau khi đã ghép cặp.
- **YoloUNO quyết định cuối cùng.** Gateway chỉ gửi lệnh và chờ ACK, không tự báo "thành công". Trạng thái trên web, TFT và CoreIOT luôn lấy từ gói `STATE` mà YoloUNO gửi lên.
- Liên kết hiện **chưa mã hoá** (`encrypt = false`).

---

## 2. Định dạng gói tin

### 2.1 Header chung

Mọi gói đều bắt đầu bằng `SpHeader` (8 byte):

| Trường | Kiểu | Ý nghĩa |
|---|---|---|
| `magic` | `uint16_t` | Luôn là `0x5A4C`. Gói có magic khác sẽ bị bỏ qua. |
| `version` | `uint8_t` | Phiên bản giao thức, hiện là `1`. |
| `type` | `uint8_t` | Loại gói (`SpMsgType`). |
| `seq` | `uint32_t` | Số thứ tự tăng dần của bên gửi, được gán ngay trước khi gửi. |

Tất cả struct đều `packed` và có `static_assert` bảo đảm không vượt quá 250 byte (giới hạn payload của ESP-NOW).

### 2.2 Các loại gói

| `type` | Tên | Chiều | Struct | Kích thước | Mục đích |
|---|---|---|---|---|---|
| 1 | `SP_HELLO` | Node → GW | `SpHello` | 9 B | Tìm gateway; sau khi link thì dùng làm heartbeat |
| 2 | `SP_HELLO_ACK` | GW → Node | `SpHello` | 9 B | Gateway trả lời, kèm kênh WiFi đang dùng |
| 3 | `SP_STATE` | Node → GW | `SpState` | 51 B | Ảnh chụp toàn bộ trạng thái thiết bị |
| 4 | `SP_EVENT` | Node → GW | `SpEventMsg` | 66 B | Sự kiện (RFID, PIN, khách, tưới, cho ăn…) |
| 5 | `SP_CMD` | GW → Node | `SpCmd` | 27 B | Lệnh điều khiển có `command_id` |
| 6 | `SP_ACK` | Node → GW | `SpAck` | 15 B | Kết quả thực thi lệnh (ACK/NACK + lý do) |
| 7 | `SP_CONFIG` | GW → Node | `SpConfigMsg` | 74 B | Cấu hình mới đầy đủ |
| 8 | `SP_CONFIG_REQ` | GW → Node | `SpHeader` | 8 B | Xin cấu hình hiện tại |
| 9 | `SP_CONFIG_REP` | Node → GW | `SpConfigMsg` | 74 B | Cấu hình hiện tại (PIN đã bị xoá) |
| 10 | `SP_TIME` | GW → Node | `SpTime` | 16 B | Đồng bộ giờ (epoch UTC + múi giờ) |

### 2.3 Nội dung chính của từng gói

**`SpState`**: trạng thái thực tế do YoloUNO đo hoặc điều khiển.
- Hệ thống: `uptime_s`, `epoch`, `time_valid`
- Cửa: `door_state`, `door_close_in_s` (đếm ngược tự đóng), `lockout`
- Đèn: `light_state`, `light_mode`
- Vườn: `pump_state`, `last_water_at`, `water_today_s`
- Hồ cá: `feeder_state`, `feed_mode`, `last_feed_at`, `next_feed_at`, `feeds_today`
- Môi trường: `temperature_x10`, `humidity_x10`. Giá trị `INT16_MIN` nghĩa là không có cảm biến DHT20.
- An ninh: `visitor_alert`, `distance_cm`. Giá trị `-1` nghĩa là không đo được khoảng cách.

**`SpCmd`**: `command_id`, `source` (`SpSource`), `action` (`SpAction`), `arg`, `pin[9]`.

**`SpAck`**: `command_id`, `action`, `ok` (1 = thành công), `reason` (`SpReason`).

**`SpEventMsg`**: `event` (`SpEvent`), `source`, `value`, `epoch`, `text[48]`.

**`SpConfig`**: gồm các nhóm cấu hình sau.
- Đèn: chế độ, giờ bật, giờ tắt
- Tưới: chế độ, ngưỡng độ ẩm, hiệu chuẩn ADC, thời lượng mỗi đợt bơm, thời gian chờ thấm, giới hạn giây bơm/ngày, 2 mốc lịch
- Cho ăn: chế độ, thời gian mở, khoảng cách tối thiểu giữa 2 lần, số lần tối đa/ngày, 3 mốc lịch
- Cửa: thời gian tự đóng, `allow_remote_door`, số lần sai tối đa, thời gian khoá, PIN
- Siêu âm: ngưỡng khoảng cách phát hiện khách, thời gian cooldown

### 2.4 Bảng mã

| Enum | Giá trị |
|---|---|
| `SpSource` | `LOCAL`=0, `TFT`=1, `WEB`=2, `COREIOT`=3, `SCHEDULE`=4, `AUTO`=5 |
| `SpAction` | `LIGHT_SET`=1, `LIGHT_TOGGLE`=2, `WATER_NOW`=3, `PUMP_STOP`=4, `FEED_NOW`=5, `FEED_MODE`=7, `DOOR_OPEN`=8, `DOOR_CLOSE`=9, `CLEAR_ALERT`=10, `LIGHT_MODE`=11 |
| `SpMode` | `MANUAL`=0, `AUTO`=1, `SCHEDULE`=2 |
| `SpReason` | `OK`=0, `BUSY`=1, `COOLDOWN`=2, `LIMIT`=3, `FORBIDDEN`=4, `BAD_PIN`=5, `BAD_ARG`=6, `DUPLICATE`=7, `TIMEOUT`=8 (GW gán), `NO_LINK`=9 (GW gán), `LOCKED`=10 |

---

## 3. Ghép cặp và dò kênh

ESP-NOW chỉ hoạt động khi hai bên ở **cùng kênh WiFi**. Gateway chạy AP+STA, nên kênh của gateway là kênh của router mà nó kết nối. Kênh này không biết trước, vì vậy YoloUNO phải tự dò.

```mermaid
sequenceDiagram
    participant Y as YoloUNO
    participant G as N16R8

    Note over Y: Khởi động: lấy kênh đã lưu (NVS "ch"), mặc định kênh 1
    loop Mỗi 250 ms khi chưa link
        Y->>G: SP_HELLO (broadcast FF:FF:FF:FF:FF:FF)
        Note over Y: Sau 2 lần không có trả lời: chuyển kênh 1→2→…→13→1
    end
    G->>G: Ghi nhận MAC node, add peer
    G->>Y: SP_HELLO_ACK (kèm kênh)
    Y->>Y: Lưu MAC gateway, add peer, lưu kênh vào NVS
    Y->>G: SP_CONFIG_REP
    Y->>G: SP_STATE
    G->>Y: SP_TIME (nếu NTP đã đồng bộ)
    G->>Y: SP_CONFIG_REQ
```

- Kênh tìm được được lưu vào NVS. Lần khởi động sau, YoloUNO thử kênh này trước, nên thường ghép cặp gần như ngay lập tức.
- Gateway nhận MAC của **node gần nhất gửi `HELLO`** làm node đang dùng.
- Sau khi đã link, YoloUNO chỉ nhận gói từ đúng MAC gateway đã lưu.

---

## 4. Duy trì kết nối

| Tham số | Bên | Giá trị | Ý nghĩa |
|---|---|---|---|
| `HELLO_MS` | Node | 250 ms | Chu kỳ gửi `HELLO` khi đang dò gateway |
| `HEARTBEAT_MS` | Node | 2 s | Chu kỳ gửi `HELLO` và `STATE` khi đã link |
| `LINK_TIMEOUT_MS` | Node | 15 s | Không nhận được gì từ GW thì coi là mất link |
| Link timeout | Gateway | 6 s | Không nhận được gì từ node thì coi là mất link |
| Time sync | Gateway | 60 s | Chu kỳ gửi `SP_TIME` |

Khi **mất liên kết**:
- **Gateway** đặt `linked = false`, hiện toast "Mất kết nối ESP-NOW", ghi log, gửi trạng thái `offline` lên web và CoreIOT. Mọi lệnh mới bị từ chối ngay với lý do `RS_NO_LINK`.
- **YoloUNO** xoá hàng đợi sự kiện rồi quay lại dò kênh. **Các chức năng tại chỗ vẫn chạy bình thường**: RFID, keypad, cảm ứng, tưới tự động và cho ăn theo lịch.

`STATE` được gửi theo chu kỳ heartbeat. Ngoài ra, YoloUNO gửi `STATE` ngay sau khi xử lý một lệnh, nhận cấu hình mới, hoặc nhận đồng bộ giờ, để giao diện cập nhật nhanh.

---

## 5. Luồng lệnh điều khiển

```mermaid
sequenceDiagram
    participant UI as Web / TFT / CoreIOT
    participant G as N16R8
    participant Y as YoloUNO

    UI->>G: gateway_send_cmd(source, action, arg)
    alt Chưa link
        G-->>UI: cmd_result: fail (RS_NO_LINK)
    else Đủ 8 lệnh đang chờ
        G-->>UI: cmd_result: fail (RS_BUSY)
    else
        G-->>UI: cmd_pending ("Đang xử lý…")
        G->>Y: SP_CMD #id
        opt Chưa có ACK sau 900 ms
            G->>Y: SP_CMD #id (gửi lại)
            Note over Y: Đã có #id trong ackCache: chỉ gửi lại ACK cũ, không chạy lại
        end
        Y->>Y: executeCommand()
        Y->>G: SP_ACK #id (ok, reason)
        Y->>G: SP_STATE
        G-->>UI: cmd_result: success / fail + reason
    end
    Note over G: Quá 3 s không có ACK: cmd_result fail (RS_TIMEOUT)
```

### 5.1 Phía gateway
- `command_id` tăng dần, bắt đầu từ 1.
- Bảng `pending[8]` giữ các lệnh đang chờ ACK, kèm `rpcId` nếu lệnh đến từ RPC của CoreIOT.
- Mỗi 10 ms, gateway kiểm tra bảng `pending`: chưa có ACK sau **900 ms** thì gửi lại, quá **3 s** thì báo thất bại `RS_TIMEOUT`.
- Mỗi kết quả (`publishResult`) được đưa ra 4 nơi: toast trên TFT và web, nhật ký sự kiện, WebSocket (`page: "cmd_result"`), và CoreIOT (`coreiot_on_cmd_result`).

### 5.2 Phía YoloUNO
- **Chống lệnh trùng**: `ackCache` lưu kết quả của 16 lệnh gần nhất. Lệnh có `command_id` đã xử lý thì chỉ được gửi lại ACK cũ, nên việc gateway gửi lại lệnh không làm thiết bị chạy hai lần.
- Chỉ chấp nhận lệnh có `source` là `TFT`, `WEB` hoặc `COREIOT`.
- Lệnh có `command_id = 0` bị từ chối với `RS_BAD_ARG`.

| Action | Xử lý tại YoloUNO |
|---|---|
| `LIGHT_SET` | `arg` phải là 0 hoặc 1 |
| `LIGHT_TOGGLE` | Đảo trạng thái đèn |
| `WATER_NOW` | `arg` là 0 (dùng thời lượng đã cấu hình) hoặc 2–15 giây. Có thể bị từ chối với `BUSY`, `COOLDOWN` |
| `PUMP_STOP` | Dừng bơm |
| `FEED_NOW` | Cho cá ăn. Có thể bị từ chối với `COOLDOWN` hoặc `LIMIT` |
| `LIGHT_MODE` | Chỉ nhận `MANUAL` hoặc `SCHEDULE`; lưu vào NVS |
| `FEED_MODE` | Chỉ nhận `MANUAL` hoặc `AUTO`; lưu vào NVS |
| `DOOR_OPEN` | Chỉ nhận từ Web. Lần lượt kiểm tra `allow_remote_door`, lockout, PIN rồi mở cửa |
| `DOOR_CLOSE` | Đóng cửa |
| `CLEAR_ALERT` | Xoá cảnh báo có khách |

---

## 6. Đồng bộ cấu hình

1. Web gửi JSON cấu hình. Gateway chuyển JSON thành struct bằng `gateway_config_from_json()`. Mỗi trường được giới hạn trong khoảng hợp lệ (ví dụ `pump_burst_s` từ 1 đến 15). PIN chỉ được nhận nếu dài 3 đến 8 ký tự và chỉ gồm các chữ số `1`–`6` (keypad có 6 phím).
2. Gateway gửi `SP_CONFIG` và hiện "Đang gửi cấu hình…".
3. YoloUNO **ghi đè PIN thành `"12345"`**, đặt `allow_remote_door = 1`, lưu vào NVS, rồi gửi lại `SP_CONFIG_REP` và `SP_STATE`.
4. Gateway nhận `CONFIG_REP` thì cập nhật bản sao cấu hình, hiện "Cấu hình đã được YoloUNO lưu", gửi `device_config` lên web và đánh dấu CoreIOT cần cập nhật.

PIN **không bao giờ** đi ra giao diện: YoloUNO xoá PIN trước khi gửi `CONFIG_REP`, và `gateway_config_to_json()` không xuất trường `pin`.

---

## 7. Sự kiện

- Module trên YoloUNO gọi `node_send_event(ev, src, value, text)`. Sự kiện được đưa vào hàng đợi 24 phần tử, và mỗi vòng lặp 20 ms gửi đi một sự kiện. Khi chưa link, sự kiện chỉ được in ra Serial, không được gửi.
- Gateway (`handleEvent`) xử lý như sau:
  - `VISITOR`, `LOCKOUT`, `WATER_ERROR`: cập nhật `lastAlert`.
  - `RFID_OK/FAIL`, `PIN_OK/FAIL`: cập nhật `lastAuth` (kèm thời gian). Trường hợp FAIL cũng cập nhật `lastAlert`.
  - Mọi sự kiện, trừ `EV_KEY` (từng phím bấm), đều được ghi log và đẩy lên CoreIOT.
  - Mọi sự kiện được gửi lên web qua WebSocket với `page: "event"`.

---

## 8. Mô hình xử lý (FreeRTOS)

- Callback nhận ESP-NOW (`onRecv`) chạy trong ngữ cảnh của WiFi task, nên **chỉ copy gói vào queue** (`xRxQueue`). Callback không điều khiển phần cứng và không lấy mutex.
- Mỗi bên có một task riêng đọc queue và xử lý:
  - Gateway: `espnow_gateway_task`, priority 4, chạy mỗi 10 ms.
  - Node: `espnow_node_task`, chạy mỗi 20 ms, xử lý tối đa 8 gói mỗi vòng.
- Dữ liệu dùng chung được bảo vệ bằng recursive mutex: `xGwMutex` ở gateway, `xStateMutex` ở YoloUNO.
- Code hỗ trợ cả Arduino-ESP32 core 2.x và 3.x, vì chữ ký callback nhận khác nhau giữa hai phiên bản (`#if ESP_ARDUINO_VERSION_MAJOR >= 3`).

---

## 9. Hạn chế hiện tại

| Hạn chế | Hệ quả | Hướng cải thiện |
|---|---|---|
| Không mã hoá, không xác thực | Thiết bị nào gửi `SP_HELLO` đúng `magic` cũng có thể thế chỗ node; gói có thể bị nghe lén | Bật `encrypt` với PMK/LMK, hoặc thêm HMAC vào header |
| Mở cửa từ Web bằng PIN | PIN đi qua ESP-NOW không mã hoá | Nên mã hoá kênh trước khi dùng thật |
| PIN cấu hình từ web bị bỏ qua | YoloUNO luôn dùng PIN `12345` | Bỏ đoạn ghi đè PIN khi đã có mã hoá |
| Chỉ hỗ trợ 1 node | Không mở rộng thêm thiết bị được | Quản lý danh sách peer theo MAC |
| Gateway chưa kiểm tra độ dài chính xác của từng loại gói (chỉ kiểm tra `>=`) | Chấp nhận gói dài hơn mong đợi | Kiểm tra `len == sizeof(...)` như phía YoloUNO |
| Gửi `SP_CONFIG` không retry | Nếu mất gói, cấu hình không được áp dụng; người dùng chỉ thấy vì không có thông báo "đã lưu" | Retry cho đến khi nhận `CONFIG_REP` khớp với cấu hình đã gửi |
