-- =====================================================
-- MIGRATION 001
-- HARDWARE SYNCHRONIZATION
-- Safe migration for existing PostgreSQL database.
-- =====================================================

BEGIN;

-- =====================================================
-- 01. DEVICE STATE — NEW FIELDS
-- =====================================================

ALTER TABLE device_state
    ADD COLUMN IF NOT EXISTS light_mode VARCHAR(16),

    ADD COLUMN IF NOT EXISTS door_close_in_s INTEGER,

    ADD COLUMN IF NOT EXISTS lockout BOOLEAN,

    ADD COLUMN IF NOT EXISTS soil_dry BOOLEAN,

    ADD COLUMN IF NOT EXISTS soil_dry_raw INTEGER,

    ADD COLUMN IF NOT EXISTS soil_wet_raw INTEGER,

    ADD COLUMN IF NOT EXISTS pump_auto_s INTEGER,

    ADD COLUMN IF NOT EXISTS feed_interval_s INTEGER,

    ADD COLUMN IF NOT EXISTS last_water_at TIMESTAMPTZ,

    ADD COLUMN IF NOT EXISTS water_today_s INTEGER,

    ADD COLUMN IF NOT EXISTS feeds_today INTEGER,

    ADD COLUMN IF NOT EXISTS node_time_valid BOOLEAN,

    ADD COLUMN IF NOT EXISTS node_uptime_s INTEGER,

    ADD COLUMN IF NOT EXISTS gateway_online
        BOOLEAN NOT NULL DEFAULT FALSE,

    ADD COLUMN IF NOT EXISTS data_origin
        VARCHAR(16) NOT NULL DEFAULT 'LEGACY',

    ADD COLUMN IF NOT EXISTS data_stale
        BOOLEAN NOT NULL DEFAULT TRUE,

    ADD COLUMN IF NOT EXISTS telemetry_stale
        BOOLEAN NOT NULL DEFAULT TRUE,

    ADD COLUMN IF NOT EXISTS last_gateway_at TIMESTAMPTZ,

    ADD COLUMN IF NOT EXISTS last_state_at TIMESTAMPTZ,

    ADD COLUMN IF NOT EXISTS last_telemetry_at TIMESTAMPTZ;

-- =====================================================
-- 02. REMOVE FAKE DEFAULT DEVICE VALUES
-- NULL means unknown/not received/invalid.
-- =====================================================

DO $$
DECLARE
    field_name TEXT;
BEGIN
    FOREACH field_name IN ARRAY ARRAY[
        'door_state',
        'light_state',
        'pump_state',
        'feeder_state',
        'visitor_alert',
        'light_mode',
        'watering_mode',
        'feeder_mode',
        'soil_raw',
        'soil_percent',
        'soil_threshold',
        'pump_duration_sec',
        'distance_cm',
        'ultrasonic_threshold_cm',
        'temperature_c',
        'humidity_c',
        'auto_close_seconds',
        'feed_cooldown_sec'
    ]
    LOOP
        EXECUTE format(
            'ALTER TABLE device_state
             ALTER COLUMN %I DROP NOT NULL,
             ALTER COLUMN %I DROP DEFAULT',
            field_name,
            field_name
        );
    END LOOP;
END $$;

ALTER TABLE device_state
    ALTER COLUMN system_status SET DEFAULT 'OFFLINE',

    ALTER COLUMN espnow_connected SET DEFAULT FALSE,

    ALTER COLUMN wifi_connected SET DEFAULT FALSE,

    ALTER COLUMN coreiot_connected SET DEFAULT FALSE;

-- =====================================================
-- 03. TELEMETRY HISTORY
-- Existing historical records become LEGACY.
-- No historical record is deleted.
-- =====================================================

ALTER TABLE telemetry_history
    ADD COLUMN IF NOT EXISTS data_origin
        VARCHAR(16) NOT NULL DEFAULT 'LEGACY';

ALTER TABLE telemetry_history
    ALTER COLUMN soil_raw DROP NOT NULL,

    ALTER COLUMN soil_percent DROP NOT NULL,

    ALTER COLUMN distance_cm DROP NOT NULL,

    ALTER COLUMN temperature_c DROP NOT NULL,

    ALTER COLUMN humidity_c DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_telemetry_origin_time
ON telemetry_history (
    data_origin,
    recorded_at DESC
);

-- =====================================================
-- 04. COMMAND HISTORY
-- Preserve previous command logs.
-- =====================================================

ALTER TABLE command_logs
    ADD COLUMN IF NOT EXISTS data_origin
        VARCHAR(16) NOT NULL DEFAULT 'LEGACY';

CREATE INDEX IF NOT EXISTS idx_command_origin_time
ON command_logs (
    data_origin,
    created_at DESC
);

-- =====================================================
-- 05. SCHEDULE DEFAULTS
-- Keep existing schedule records.
-- Backend will not execute schedules in Cluster 1.
-- =====================================================

ALTER TABLE schedules
    ALTER COLUMN enabled SET DEFAULT FALSE,

    ALTER COLUMN config SET DEFAULT '{}'::jsonb;

-- =====================================================
-- 06. INITIALIZE SINGLE STATE ROW IF MISSING
-- =====================================================

INSERT INTO device_state (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

COMMIT;

-- =====================================================
-- MIGRATION COMPLETED
-- =====================================================

SELECT '001_hardware_sync completed' AS migration_status;
