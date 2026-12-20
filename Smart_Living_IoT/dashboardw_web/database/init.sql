-- =====================================================
-- SMART LIVING IoT
-- PostgreSQL 16
-- Hardware Synchronization Schema
-- =====================================================

-- =====================================================
-- 01. DEVICE STATE
-- =====================================================

CREATE TABLE IF NOT EXISTS device_state (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),

    -- Actuator state
    door_state VARCHAR(16),
    light_state VARCHAR(16),
    pump_state VARCHAR(16),
    feeder_state VARCHAR(16),

    visitor_alert VARCHAR(16),

    -- System
    system_status VARCHAR(16) NOT NULL DEFAULT 'OFFLINE',

    -- Operating modes
    light_mode VARCHAR(16),
    watering_mode VARCHAR(16),
    feeder_mode VARCHAR(16),

    -- Soil sensors
    soil_raw INTEGER,
    soil_percent INTEGER,
    soil_threshold INTEGER,

    soil_dry BOOLEAN,
    soil_dry_raw INTEGER,
    soil_wet_raw INTEGER,

    -- Garden
    pump_duration_sec INTEGER,
    pump_auto_s INTEGER,

    last_water_at TIMESTAMPTZ,
    water_today_s INTEGER,

    -- Environment
    distance_cm NUMERIC(6,1),
    ultrasonic_threshold_cm INTEGER,

    temperature_c NUMERIC(4,1),
    humidity_c NUMERIC(4,1),

    -- Security
    auto_close_seconds INTEGER,
    door_close_in_s INTEGER,
    lockout BOOLEAN,

    -- Feeder
    feed_cooldown_sec INTEGER,
    feed_interval_s INTEGER,

    last_feed_at TIMESTAMPTZ,
    next_feed_at TIMESTAMPTZ,
    feeds_today INTEGER,

    -- YoloUNO system
    node_time_valid BOOLEAN,
    node_uptime_s INTEGER,

    -- Connectivity
    gateway_online BOOLEAN NOT NULL DEFAULT FALSE,
    wifi_connected BOOLEAN NOT NULL DEFAULT FALSE,
    espnow_connected BOOLEAN NOT NULL DEFAULT FALSE,
    coreiot_connected BOOLEAN NOT NULL DEFAULT FALSE,

    -- Data quality
    data_origin VARCHAR(16) NOT NULL DEFAULT 'LEGACY',
    data_stale BOOLEAN NOT NULL DEFAULT TRUE,
    telemetry_stale BOOLEAN NOT NULL DEFAULT TRUE,

    -- Last received timestamps
    last_gateway_at TIMESTAMPTZ,
    last_state_at TIMESTAMPTZ,
    last_telemetry_at TIMESTAMPTZ,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO device_state (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- =====================================================
-- 02. SCHEDULES
-- No active backend schedules on fresh installation.
-- =====================================================

CREATE TABLE IF NOT EXISTS schedules (
    device_key VARCHAR(32) PRIMARY KEY,

    enabled BOOLEAN NOT NULL DEFAULT FALSE,

    config JSONB NOT NULL DEFAULT '{}'::jsonb,

    last_triggered_slot VARCHAR(64),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO schedules (
    device_key,
    enabled,
    config
)
VALUES
    ('light', FALSE, '{}'::jsonb),
    ('watering', FALSE, '{}'::jsonb),
    ('feeder', FALSE, '{}'::jsonb)
ON CONFLICT (device_key) DO NOTHING;

-- =====================================================
-- 03. TELEMETRY HISTORY
-- =====================================================

CREATE TABLE IF NOT EXISTS telemetry_history (
    id BIGSERIAL PRIMARY KEY,

    soil_raw INTEGER,
    soil_percent INTEGER,

    distance_cm NUMERIC(6,1),

    temperature_c NUMERIC(4,1),
    humidity_c NUMERIC(4,1),

    data_origin VARCHAR(16) NOT NULL DEFAULT 'LEGACY',

    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telemetry_recorded_at
ON telemetry_history (recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_telemetry_origin_time
ON telemetry_history (data_origin, recorded_at DESC);

-- =====================================================
-- 04. COMMAND HISTORY
-- =====================================================

CREATE TABLE IF NOT EXISTS command_logs (
    command_id VARCHAR(64) PRIMARY KEY,

    source VARCHAR(24) NOT NULL,

    action VARCHAR(48) NOT NULL,

    payload JSONB NOT NULL DEFAULT '{}'::jsonb,

    result VARCHAR(24) NOT NULL DEFAULT 'PENDING',

    reason TEXT,

    latency_ms INTEGER,

    data_origin VARCHAR(16) NOT NULL DEFAULT 'LEGACY',

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_command_created_at
ON command_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_command_origin_time
ON command_logs (data_origin, created_at DESC);

-- =====================================================
-- 05. EVENT HISTORY
-- =====================================================

CREATE TABLE IF NOT EXISTS event_logs (
    id BIGSERIAL PRIMARY KEY,

    event_type VARCHAR(32) NOT NULL,

    severity VARCHAR(16) NOT NULL DEFAULT 'INFO',

    message TEXT NOT NULL,

    buzzer_pattern VARCHAR(64),

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_event_created_at
ON event_logs (created_at DESC);

-- =====================================================
-- 06. RFID CARD REGISTRY
-- Registry synchronization is implemented in Cluster 2.
-- =====================================================

CREATE TABLE IF NOT EXISTS rfid_cards (
    uid VARCHAR(32) PRIMARY KEY,

    owner_name VARCHAR(100) NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================
-- No fake telemetry.
-- No fake RFID cards.
-- No fake online states.
-- No enabled backend schedules.
-- =====================================================
