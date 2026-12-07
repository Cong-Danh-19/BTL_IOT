# SMART LIVING IoT — Modular WebServer (Docker) & CORE IoT Dashboard

## 1. Khởi chạy bằng Docker Compose
```bash
cp .env.example .env
docker compose up -d --build
```

Thiết lập tenant CoreIoT và tự nhập dashboard cho thành viên mới: [coreiot/TEAM_SETUP_GUIDE.md](coreiot/TEAM_SETUP_GUIDE.md).
- **WebServer UI**: http://localhost:8080
- **Backend API**: http://localhost:4000/api/state
- **Mosquitto MQTT**: `localhost:1883`
- **PostgreSQL 16**: `localhost:5433` (host port; container port is 5432)

## 2. Cấu trúc Module bám sát 5 Use Case (chống phình to)
- `backend/src/modules/telemetry`: [UC1] Giám sát số đo cảm biến & trạng thái thực tế.
- `backend/src/modules/command`: [UC2 & UC3] Quản lý `command_id` (`PENDING → ACK/NACK/TIMEOUT`).
- `backend/src/modules/schedule`: [UC4] Lập lịch tự động lưu vết `last_triggered_slot` chống lặp.
- `backend/src/modules/security`: [UC5] Quản lý thẻ RFID, nhật ký sự kiện & xuất báo cáo JSON (`/api/export/json`).
- `backend/src/modules/gateway` & `coreiot`: Cầu nối MQTT 2 chiều xuống ESP32-S3 N16R8 và đồng bộ IoT Gateway + 4 thiết bị con trên CORE IoT (`v1/gateway/connect`, `telemetry`, `attributes`, `rpc`).

## 3. Chạy với mạch thật

Hướng dẫn cấu hình Wi-Fi/MQTT, tắt simulator, nạp N16R8 và các giới hạn firmware hiện có: [docs/RUN_WITH_REAL_HARDWARE.md](docs/RUN_WITH_REAL_HARDWARE.md).
