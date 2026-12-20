const pool = require('../../db/pool');
const env = require('../../config/env');

const SENSOR_FIELDS = [
  'distance_cm',
  'temperature_c',
  'humidity_c',
];

const DEVICE_FIELDS = [
  'door_state',
  'light_state',
  'pump_state',
  'feeder_state',
  'visitor_alert',

  'light_mode',
  'feeder_mode',

  'door_close_in_s',
  'lockout',

  'last_feed_at',
  'next_feed_at',
  'last_water_at',

  'water_today_s',
  'feeds_today',

  'node_time_valid',
  'node_uptime_s',

  'pump_duration_sec',
  'auto_close_seconds',
  'feed_cooldown_sec',
  'ultrasonic_threshold_cm',

  'feed_interval_s',
];

// Cột cũ vẫn còn trong DB để giữ lịch sử, nhưng không trả ra ngoài.
const RETIRED_FIELDS = [
  'soil_raw',
  'soil_percent',
  'soil_threshold',
  'soil_dry',
  'soil_dry_raw',
  'soil_wet_raw',
  'watering_mode',
  'pump_auto_s',
];

function publicState(row) {
  if (!row) return row;

  const state = { ...row };

  for (const key of RETIRED_FIELDS) {
    delete state[key];
  }

  return state;
}

const ALLOWED_FIELDS = new Set([
  ...SENSOR_FIELDS,
  ...DEVICE_FIELDS,

  'system_status',
  'gateway_online',
  'wifi_connected',
  'espnow_connected',
  'coreiot_connected',

  'data_origin',
  'data_stale',
  'telemetry_stale',

  'last_gateway_at',
  'last_state_at',
  'last_telemetry_at',
]);

// =====================================================
// GET CURRENT STATE
// =====================================================

async function getCurrentState() {
  const { rows } = await pool.query(
    'SELECT * FROM device_state WHERE id = 1'
  );

  return publicState(rows[0]);
}

// =====================================================
// SAFE STATE UPDATE
// =====================================================

async function patchState(fields, db = pool) {
  if (
    !fields ||
    typeof fields !== 'object' ||
    Array.isArray(fields)
  ) {
    throw new Error('Invalid state patch');
  }

  const data = {};

  for (const [key, value] of Object.entries(fields)) {
    if (ALLOWED_FIELDS.has(key) && value !== undefined) {
      data[key] = value;
    }
  }

  const keys = Object.keys(data);

  if (!keys.length) {
    const { rows } = await db.query(
      'SELECT * FROM device_state WHERE id = 1'
    );

    return publicState(rows[0]);
  }

  // SQL column names are restricted by ALLOWED_FIELDS.
  const sets = keys.map(
    (key, index) => `${key} = $${index + 1}`
  );

  const values = keys.map(key => data[key]);

  const { rows } = await db.query(
    `
    UPDATE device_state
    SET ${sets.join(', ')},
        updated_at = NOW()
    WHERE id = 1
    RETURNING *
    `,
    values
  );

  return publicState(rows[0]);
}

// =====================================================
// RESET LIVE STATE ON BACKEND STARTUP
// =====================================================

async function resetRuntimeState() {
  const unknown = {};

  for (const key of [
    ...SENSOR_FIELDS,
    ...DEVICE_FIELDS,
  ]) {
    unknown[key] = null;
  }

  return patchState({
    ...unknown,

    system_status: 'OFFLINE',

    gateway_online: false,
    espnow_connected: false,
    wifi_connected: false,
    coreiot_connected: false,

    data_stale: true,
    telemetry_stale: true,
    data_origin: env.mode,

    last_gateway_at: null,
    last_state_at: null,
    last_telemetry_at: null,
  });
}

// =====================================================
// RECORD REAL SENSOR TELEMETRY
// =====================================================

async function recordTelemetry(data) {
  if (
    !data ||
    typeof data !== 'object' ||
    !SENSOR_FIELDS.some(
      key => Object.prototype.hasOwnProperty.call(data, key)
    )
  ) {
    throw new Error('Telemetry has no sensor fields');
  }

  const sample = {};

  for (const key of SENSOR_FIELDS) {
    sample[key] = data[key] ?? null;
  }

  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    await db.query(
      `
      INSERT INTO telemetry_history (
        distance_cm,
        temperature_c,
        humidity_c,
        data_origin
      )
      VALUES ($1, $2, $3, $4)
      `,
      [
        sample.distance_cm,
        sample.temperature_c,
        sample.humidity_c,
        env.mode,
      ]
    );

    const state = await patchState({
      ...sample,

      data_origin: env.mode,
      last_telemetry_at: new Date().toISOString(),
      telemetry_stale: false,

    }, db);

    await db.query('COMMIT');

    return state;

  } catch (error) {
    await db.query('ROLLBACK');
    throw error;

  } finally {
    db.release();
  }
}

// =====================================================
// HISTORY
// =====================================================

async function getHistory(limit = 40) {
  const parsed = Number(limit);

  const safeLimit = Number.isFinite(parsed)
    ? Math.min(200, Math.max(1, Math.floor(parsed)))
    : 40;

  const { rows } = await pool.query(
    `
    SELECT *
    FROM (
      SELECT
        id,
        distance_cm,
        temperature_c,
        humidity_c,
        recorded_at,
        data_origin
      FROM telemetry_history
      WHERE data_origin = $2
      ORDER BY recorded_at DESC, id DESC
      LIMIT $1
    ) history
    ORDER BY recorded_at ASC, id ASC
    `,
    [safeLimit, env.mode]
  );

  return rows;
}

module.exports = {
  getCurrentState,
  patchState,
  resetRuntimeState,
  recordTelemetry,
  getHistory,
};
