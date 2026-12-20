const pool = require('../../db/pool');
const env = require('../../config/env');

// =====================================================
// SECURITY SERVICE
// =====================================================

const VALID_SEVERITIES = [
  'INFO',
  'WARNING',
  'ALERT',
];

const DISABLED_EVENTS = new Set([
  'KEY',
  'KEYPAD_PASS',
  'KEYPAD_FAIL',
  'PIN_OK',
  'PIN_FAIL',
]);

function createError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isObject(value) {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value);
}

function safeLimit(value, fallback = 40) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(
    200,
    Math.max(1, Math.floor(parsed))
  );
}

function safeText(value, maxLength) {
  if (typeof value !== 'string') return null;

  const text = value
    .replace(/\u0000/g, '')
    .trim();

  return text
    ? text.slice(0, maxLength)
    : null;
}

// =====================================================
// SANITIZE EVENT METADATA
// Do not store PIN, password, token or arbitrary secrets.
// =====================================================

function sanitizeMetadata(metadata) {
  const input = isObject(metadata)
    ? metadata
    : {};

  const result = {
    origin: env.mode,
  };

  const allowedTextFields = [
    'event_id',
    'event_time',
    'source',
    'channel',
    'scenario',
    'uid',
  ];

  for (const key of allowedTextFields) {
    const text = safeText(input[key], 128);

    if (text !== null) {
      result[key] = text;
    }
  }

  if (
    typeof input.value === 'number' &&
    Number.isFinite(input.value)
  ) {
    result.value = input.value;

  } else if (typeof input.value === 'boolean') {
    result.value = input.value;

  } else if (typeof input.value === 'string') {
    result.value = safeText(input.value, 128);
  }

  if (
    typeof input.auto_triggered === 'boolean'
  ) {
    result.auto_triggered = input.auto_triggered;
  }

  // Origin is always controlled by the Backend.
  result.origin = env.mode;

  return result;
}

// =====================================================
// CREATE SECURITY / DEVICE EVENT
// =====================================================

async function createEvent({
  event_type,
  severity = 'INFO',
  message,
  buzzer_pattern = null,
  metadata = {},
} = {}) {
  let type = safeText(event_type, 64);

  if (!type) {
    throw createError('Thiếu event_type');
  }

  type = type.toUpperCase();

  if (type.startsWith('EV_')) {
    type = type.slice(3);
  }

  const aliases = {
    RFID_OK: 'RFID_PASS',
    RFID_DENIED: 'RFID_FAIL',
  };

  if (
    Object.prototype.hasOwnProperty.call(
      aliases,
      type
    )
  ) {
    type = aliases[type];
  }

  if (
    DISABLED_EVENTS.has(type) ||
    type.startsWith('KEYPAD')
  ) {
    throw createError(
      'Keypad đã bị vô hiệu hóa',
      409
    );
  }

  if (
    !/^[A-Z0-9_-]{1,32}$/.test(type)
  ) {
    throw createError(
      'event_type không hợp lệ'
    );
  }

  const level = String(severity)
    .trim()
    .toUpperCase();

  const allowedSeverity =
    VALID_SEVERITIES.includes(level)
      ? level
      : 'INFO';

  const finalMessage = safeText(message, 500);

  if (!finalMessage) {
    throw createError(
      'Event message không hợp lệ'
    );
  }

  const safeMetadata =
    sanitizeMetadata(metadata);

  const { rows } = await pool.query(
    `
    INSERT INTO event_logs (
      event_type,
      severity,
      message,
      buzzer_pattern,
      metadata
    )
    VALUES (
      $1,
      $2,
      $3,
      $4,
      $5::jsonb
    )
    RETURNING *
    `,
    [
      type,
      allowedSeverity,
      finalMessage,
      safeText(buzzer_pattern, 64),
      JSON.stringify(safeMetadata),
    ]
  );

  return rows[0];
}

// =====================================================
// CURRENT MODE EVENT HISTORY
// =====================================================

async function getRecentEvents(limit = 40) {
  const { rows } = await pool.query(
    `
    SELECT *
    FROM event_logs
    WHERE metadata ->> 'origin' = $2
    ORDER BY created_at DESC, id DESC
    LIMIT $1
    `,
    [
      safeLimit(limit),
      env.mode,
    ]
  );

  return rows;
}

// =====================================================
// LEGACY EVENT HISTORY
// Unclassified data must not be treated as hardware proof.
// =====================================================

async function getLegacyEvents(limit = 40) {
  const { rows } = await pool.query(
    `
    SELECT *
    FROM event_logs
    WHERE COALESCE(metadata ->> 'origin', '') NOT IN (
      'HARDWARE',
      'SIMULATION'
    )
    ORDER BY created_at DESC, id DESC
    LIMIT $1
    `,
    [safeLimit(limit)]
  );

  return rows.map(row => ({
    ...row,

    data_origin: 'LEGACY',
    confirmed: false,
  }));
}

// =====================================================
// RFID CARD REGISTRY
// Real authorization is owned by YoloUNO.
// =====================================================

async function listRfidCards() {
  // No actual device registry has been synchronized.
  return [];
}

// =====================================================
// LEGACY RFID DATABASE RECORDS
// =====================================================

async function listArchivedRfidCards() {
  const { rows } = await pool.query(
    `
    SELECT
      uid,
      owner_name,
      is_active,
      created_at
    FROM rfid_cards
    ORDER BY created_at ASC
    `
  );

  return rows.map(row => ({
    ...row,

    data_origin: 'LEGACY_DB',

    confirmed: false,
    editable: false,

    status: 'UNVERIFIED',
  }));
}

// =====================================================
// RFID MUTATIONS ARE DISABLED
// =====================================================

async function upsertRfidCard() {
  throw createError(
    'Chưa hỗ trợ đồng bộ danh sách thẻ RFID với YoloUNO',
    409
  );
}

async function setRfidCardStatus() {
  throw createError(
    'Không thể thay đổi quyền RFID từ Backend',
    409
  );
}

module.exports = {
  createEvent,

  getRecentEvents,
  getLegacyEvents,

  listRfidCards,
  listArchivedRfidCards,

  upsertRfidCard,
  setRfidCardStatus,
};
