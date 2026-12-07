const pool = require('../../db/pool');

async function createEvent({ event_type, severity = 'INFO', message, buzzer_pattern = null, metadata = {} }) {
  const { rows } = await pool.query(
    `INSERT INTO event_logs (event_type, severity, message, buzzer_pattern, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING *`,
    [event_type, severity, message, buzzer_pattern, JSON.stringify(metadata)]
  );
  return rows[0];
}

async function getRecentEvents(limit = 40) {
  const { rows } = await pool.query('SELECT * FROM event_logs ORDER BY created_at DESC LIMIT $1', [limit]);
  return rows;
}

async function listRfidCards() {
  const { rows } = await pool.query('SELECT * FROM rfid_cards ORDER BY created_at ASC');
  return rows;
}

async function upsertRfidCard(uid, ownerName) {
  const { rows } = await pool.query(
    `INSERT INTO rfid_cards (uid, owner_name, is_active)
     VALUES ($1, $2, TRUE)
     ON CONFLICT (uid) DO UPDATE SET owner_name = EXCLUDED.owner_name, is_active = TRUE
     RETURNING *`,
    [uid.trim().toUpperCase(), ownerName.trim()]
  );
  return rows[0];
}

async function setRfidCardStatus(uid, isActive) {
  const { rows } = await pool.query(
    'UPDATE rfid_cards SET is_active = $1 WHERE uid = $2 RETURNING *',
    [Boolean(isActive), uid.trim().toUpperCase()]
  );
  return rows[0];
}

module.exports = {
  createEvent,
  getRecentEvents,
  listRfidCards,
  upsertRfidCard,
  setRfidCardStatus,
};
