# Smart Living IoT

Mô hình nhà thông minh (môn Internet of Things): cửa RFID/PIN, đèn, tưới cây, cho cá ăn.

| Thư mục | Nội dung |
|---|---|
| `YoloUNO/` | Firmware node cảm biến và chấp hành (PlatformIO) |
| `N16R8/` | Firmware gateway: ESP-NOW, TFT, MQTT (PlatformIO) |
| `dashboardw_web/` | Gateway trên PC: backend, dashboard, PostgreSQL, Mosquitto (Docker) |

## Cấu hình

1. Chép `dashboardw_web/.env.example` thành `dashboardw_web/.env` và điền giá trị.
2. Chép `N16R8/include/mqtt_secrets.example.h` thành `N16R8/include/mqtt_secrets.h`. Mật khẩu MQTT phải khớp với `.env`.
3. Đặt IP của máy chạy Docker: `LOCAL_MQTT_DEFAULT_HOST` trong `N16R8/src/coreiot.cpp` và `CORE_IOT_SERVER` trong `N16R8/src/global.cpp`.

## Chạy

```bash
cd dashboardw_web
docker compose up -d --build

cd ../YoloUNO
pio run -e yolo_uno -t upload

cd ../N16R8
pio run -t uploadfs   # chỉ một lần trên board mới, sẽ xóa cấu hình đã lưu
pio run -t upload
```

Nạp cả hai board cùng đợt. Dashboard: http://localhost:8080. Chi tiết: [dashboardw_web/README.md](dashboardw_web/README.md).
