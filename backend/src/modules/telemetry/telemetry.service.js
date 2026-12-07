const pool = require('../../db/pool');

async function getCurrentState() {
  const { rows } = await pool.query('SELECT * FROM device_state WHERE id = 1');
  return rows[0];
}

async function patchState(fields) {
  const keys = Object.keys(fields);
  if (keys.length === 0) return getCurrentState();
  const sets = keys.map((k, idx) => `${k} = $${idx + 1}`);
  const values = keys.map((k) => fields[k]);
  const { rows } = await pool.query(
    `UPDATE device_state SET ${sets.join(', ')}, updated_at = NOW() WHERE id = 1 RETURNING *`,
    values
  );
  return rows[0];
}

async function recordTelemetry({ soil_raw, soil_percent, distance_cm, temperature_c, humidity_c }) {
  await pool.query(
    `INSERT INTO telemetry_history (soil_raw, soil_percent, distance_cm, temperature_c, humidity_c)
     VALUES ($1, $2, $3, $4, $5)`,
    [soil_raw, soil_percent, distance_cm, temperature_c, humidity_c]
  );
  return patchState({
    soil_raw,
    soil_percent,
    distance_cm,
    temperature_c,
    humidity_c,
    wifi_connected: true,
  });
}

async function getHistory(limit = 40) {
  const safeLimit = Math.min(200, Math.max(5, Number(limit) || 40));
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT id, soil_raw, soil_percent, distance_cm, temperature_c, humidity_c, recorded_at
       FROM telemetry_history
       ORDER BY recorded_at DESC
       LIMIT $1
     ) sub ORDER BY recorded_at ASC`,
    [safeLimit]
  );
  return rows;
}

module.exports = {
  getCurrentState,
  patchState,
  recordTelemetry,
  getHistory,
};
