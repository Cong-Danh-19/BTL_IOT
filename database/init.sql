-- Smart Living IoT Database Schema (PostgreSQL 16)
-- Khoa cung 6 bang bam sat 5 Use Case cua WebServer (chong phinh to)

CREATE TABLE IF NOT EXISTS device_state (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    door_state VARCHAR(16) NOT NULL DEFAULT 'CLOSED',
    light_state VARCHAR(16) NOT NULL DEFAULT 'OFF',
    pump_state VARCHAR(16) NOT NULL DEFAULT 'OFF',
    feeder_state VARCHAR(16) NOT NULL DEFAULT 'IDLE',
    visitor_alert VARCHAR(16) NOT NULL DEFAULT 'NONE',
    system_status VARCHAR(16) NOT NULL DEFAULT 'ONLINE',
    watering_mode VARCHAR(16) NOT NULL DEFAULT 'AUTO',
    feeder_mode VARCHAR(16) NOT NULL DEFAULT 'AUTO',
    soil_raw INTEGER NOT NULL DEFAULT 2450,
    soil_percent INTEGER NOT NULL DEFAULT 42,
    soil_threshold INTEGER NOT NULL DEFAULT 35,
    pump_duration_sec INTEGER NOT NULL DEFAULT 5,
    distance_cm NUMERIC(6,1) NOT NULL DEFAULT 125.0,
    ultrasonic_threshold_cm INTEGER NOT NULL DEFAULT 30,
    temperature_c NUMERIC(4,1) NOT NULL DEFAULT 29.5,
    humidity_c NUMERIC(4,1) NOT NULL DEFAULT 68.0,
    auto_close_seconds INTEGER NOT NULL DEFAULT 5,
    feed_cooldown_sec INTEGER NOT NULL DEFAULT 30,
    espnow_connected BOOLEAN NOT NULL DEFAULT TRUE,
    wifi_connected BOOLEAN NOT NULL DEFAULT TRUE,
    coreiot_connected BOOLEAN NOT NULL DEFAULT FALSE,
    last_feed_at TIMESTAMPTZ,
    next_feed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO device_state (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS schedules (
    device_key VARCHAR(32) PRIMARY KEY, -- 'light', 'watering', 'feeder'
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    config JSONB NOT NULL,
    last_triggered_slot VARCHAR(64),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO schedules (device_key, enabled, config) VALUES
('light', TRUE, '{"on_time": "18:00", "off_time": "22:30", "days": [1,2,3,4,5,6,7]}'::jsonb),
('watering', TRUE, '{"slots": ["07:00", "17:30"], "days": [1,2,3,4,5,6,7], "duration_sec": 5, "only_when_dry": true}'::jsonb),
('feeder', TRUE, '{"slots": ["08:00", "18:00"], "days": [1,2,3,4,5,6,7], "min_interval_min": 60}'::jsonb)
ON CONFLICT (device_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS telemetry_history (
    id BIGSERIAL PRIMARY KEY,
    soil_raw INTEGER NOT NULL,
    soil_percent INTEGER NOT NULL,
    distance_cm NUMERIC(6,1) NOT NULL,
    temperature_c NUMERIC(4,1) NOT NULL,
    humidity_c NUMERIC(4,1) NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telemetry_recorded_at ON telemetry_history(recorded_at DESC);

CREATE TABLE IF NOT EXISTS command_logs (
    command_id VARCHAR(64) PRIMARY KEY,
    source VARCHAR(24) NOT NULL,
    action VARCHAR(48) NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    result VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    reason TEXT,
    latency_ms INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_command_created_at ON command_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS event_logs (
    id BIGSERIAL PRIMARY KEY,
    event_type VARCHAR(32) NOT NULL,
    severity VARCHAR(16) NOT NULL DEFAULT 'INFO',
    message TEXT NOT NULL,
    buzzer_pattern VARCHAR(64),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_event_created_at ON event_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS rfid_cards (
    uid VARCHAR(32) PRIMARY KEY,
    owner_name VARCHAR(100) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO rfid_cards (uid, owner_name, is_active) VALUES
('A1B2C3D4', 'Hồ Công Danh (Thẻ chính)', TRUE),
('E5F60718', 'Thành viên nhóm IoT', TRUE),
('99887766', 'Thẻ khách (Đã khóa)', FALSE)
ON CONFLICT (uid) DO NOTHING;

INSERT INTO telemetry_history (soil_raw, soil_percent, distance_cm, temperature_c, humidity_c, recorded_at)
SELECT
    2400 + (random() * 200)::int,
    38 + (random() * 12)::int,
    110 + (random() * 30)::numeric(6,1),
    28.5 + (random() * 2.0)::numeric(4,1),
    64.0 + (random() * 8.0)::numeric(4,1),
    NOW() - (g * INTERVAL '10 minutes')
FROM generate_series(1, 18) AS g;

INSERT INTO event_logs (event_type, severity, message, buzzer_pattern) VALUES
('SYSTEM', 'INFO', 'Khởi tạo hệ thống Smart Living IoT Modular WebServer & Database thành công', NULL);
