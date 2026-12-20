const env = require('../../config/env');

// =====================================================
// MQTT TOPICS
// =====================================================

const PREFIX = env.mqttPrefix;

const TOPICS = Object.freeze({
  TELEMETRY: `${PREFIX}/telemetry`,
  STATE: `${PREFIX}/state`,
  EVENT: `${PREFIX}/event`,
  ACK: `${PREFIX}/ack`,
  STATUS: `${PREFIX}/status`,
  COMMAND: `${PREFIX}/command`,
});

// =====================================================
// COMMAND MAPPING
// =====================================================

const ACTION_MAP = Object.freeze({
  SET_LIGHT: 'ACT_LIGHT_SET',
  TOGGLE_LIGHT: 'ACT_LIGHT_TOGGLE',
  SET_LIGHT_MODE: 'ACT_LIGHT_MODE',

  WATER_NOW: 'ACT_WATER_NOW',
  PUMP_STOP: 'ACT_PUMP_STOP',

  FEED_NOW: 'ACT_FEED_NOW',
  SET_FEEDER_MODE: 'ACT_FEED_MODE',

  UNLOCK_DOOR: 'ACT_DOOR_OPEN',
  CLOSE_DOOR: 'ACT_DOOR_CLOSE',
  CLEAR_ALERT: 'ACT_CLEAR_ALERT',

  // Gateway gửi SP_CONFIG xuống YoloUNO, ACK khi YoloUNO xác nhận đã áp dụng.
  UPDATE_CONFIG: 'SP_CONFIG',
  SET_SCHEDULE: 'SP_CONFIG',
});

// Khoảng giá trị khớp với UI và với YoloUNO (config_store.cpp normalize()).
const CONFIG_LIMITS = Object.freeze({
  auto_close_seconds: [2, 20],
  pump_duration_sec: [2, 15],
  feed_cooldown_sec: [10, 600],
});

// Số khung giờ tối đa = SP_WATER_SLOTS / SP_FEED_SLOTS trong SmartProto.h.
const SCHEDULE_SLOTS = Object.freeze({
  watering: 2,
  feeder: 3,
});

const SCHEDULE_DEVICES = Object.freeze([
  'light',
  ...Object.keys(SCHEDULE_SLOTS),
]);

const PUMP_DURATION_LIMITS = CONFIG_LIMITS.pump_duration_sec;

function isObject(value) {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value);
}

function own(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function getField(obj, keys) {
  for (const key of keys) {
    if (own(obj, key)) {
      return obj[key];
    }
  }

  return undefined;
}

function upper(value) {
  return typeof value === 'string'
    ? value.trim().toUpperCase()
    : '';
}

function normalizeBool(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;

  const s = upper(value);

  if (s === 'TRUE' || s === 'ON' || s === '1') {
    return true;
  }

  if (s === 'FALSE' || s === 'OFF' || s === '0') {
    return false;
  }

  return null;
}

function normalizeBinary(value, on, off) {
  const s = upper(value);

  if (s === on) return on;
  if (s === off) return off;

  const b = normalizeBool(value);

  if (b === true) return on;
  if (b === false) return off;

  return null;
}

function normalizeMode(value, allowed) {
  const s = upper(value);

  return allowed.includes(s) ? s : null;
}

function numeric(value, min, max, integer = false) {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    typeof value === 'boolean' ||
    !['number', 'string'].includes(typeof value)
  ) {
    return null;
  }

  const n = Number(value);

  if (
    !Number.isFinite(n) ||
    n < min ||
    n > max ||
    (integer && !Number.isInteger(n))
  ) {
    return null;
  }

  return n;
}

function normalizeTimestamp(value) {
  if (value === null || value === undefined || value === 0) {
    return null;
  }

  let date;

  if (
    (typeof value === 'number' ||
      typeof value === 'string') &&
    /^\d+$/.test(String(value))
  ) {
    const n = Number(value);

    date = new Date(n < 1e12 ? n * 1000 : n);
  } else if (typeof value === 'string') {
    date = new Date(value);
  } else {
    return null;
  }

  if (
    !Number.isFinite(date.getTime()) ||
    date.getUTCFullYear() < 2020 ||
    date.getUTCFullYear() > 2100
  ) {
    return null;
  }

  return date.toISOString();
}

// =====================================================
// SCHEDULE VALIDATION
// Ngày: 1 = T2 ... 7 = CN. Lịch do YoloUNO lưu và tự chạy.
// =====================================================

function validTime(value) {
  return typeof value === 'string' &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function validateSchedule(payload) {
  const { device, enabled } = payload;

  if (!SCHEDULE_DEVICES.includes(device)) {
    throw new Error('Thiết bị không hỗ trợ lịch');
  }

  if (typeof enabled !== 'boolean') {
    throw new Error('enabled phải là true hoặc false');
  }

  let days = payload.days;

  // Tắt lịch thì không bắt buộc chọn ngày.
  if (!enabled && (days == null || days.length === 0)) {
    days = [1, 2, 3, 4, 5, 6, 7];
  }

  if (
    !Array.isArray(days) ||
    days.length === 0 ||
    new Set(days).size !== days.length ||
    !days.every(d => Number.isInteger(d) && d >= 1 && d <= 7)
  ) {
    throw new Error('Ngày áp dụng phải là các số từ 1 (T2) đến 7 (CN)');
  }

  const result = {
    device,
    enabled,
    days: [...days].sort((a, b) => a - b),
  };

  if (device === 'light') {
    const { on_time, off_time } = payload;

    if (!validTime(on_time) || !validTime(off_time)) {
      throw new Error('Giờ bật/tắt phải có định dạng HH:MM');
    }

    if (on_time === off_time) {
      throw new Error('Giờ bật và giờ tắt không được trùng nhau');
    }

    return { ...result, on_time, off_time };
  }

  const { slots } = payload;
  const max = SCHEDULE_SLOTS[device];

  if (
    !Array.isArray(slots) ||
    slots.length === 0 ||
    !slots.every(validTime) ||
    new Set(slots).size !== slots.length
  ) {
    throw new Error('Các khung giờ phải đúng HH:MM và không trùng nhau');
  }

  if (slots.length > max) {
    throw new Error(`Chỉ hỗ trợ tối đa ${max} khung giờ mỗi ngày`);
  }

  return { ...result, slots: [...slots].sort() };
}

// Gateway gửi [{time, enabled, days(bit0 = CN, bit1 = T2...)}], days = 0: bỏ trống.
function normalizeSchedules(raw) {
  if (!isObject(raw)) return null;

  const result = {};

  for (const device of SCHEDULE_DEVICES) {
    if (!Array.isArray(raw[device])) return null;

    const slots = raw[device].filter(slot =>
      isObject(slot) &&
      validTime(slot.time) &&
      Number.isInteger(slot.days) &&
      slot.days > 0 &&
      slot.days <= 127
    );

    const mask = slots[0]?.days || 0;

    const config = {
      days: [1, 2, 3, 4, 5, 6, 7]
        .filter(day => mask & (1 << (day % 7))),
    };

    if (device === 'light') {
      if (slots.length !== 2) {
        result.light = { enabled: false, config: {} };
        continue;
      }

      config.on_time = slots[0].time;
      config.off_time = slots[1].time;
    } else {
      config.slots = slots.map(slot => slot.time);
    }

    result[device] = {
      enabled: slots.some(slot => slot.enabled === true),
      config: slots.length ? config : {},
    };
  }

  // Lịch đèn chỉ chạy khi light_mode = SCHEDULE.
  if (
    raw.light_mode !== undefined &&
    upper(raw.light_mode) !== 'SCHEDULE'
  ) {
    result.light.enabled = false;
  }

  return result;
}

// =====================================================
// COMMAND VALIDATION
// =====================================================

function validateCommand(action, payload = {}) {
  const name = upper(action);

  if (!own(ACTION_MAP, name)) {
    throw new Error(`Action không được hỗ trợ: ${name}`);
  }

  if (!isObject(payload)) {
    throw new Error('Payload phải là JSON object');
  }

  let normalized = {};
  let allowedKeys = [];

  switch (name) {
    case 'UNLOCK_DOOR': {
      allowedKeys = ['pin'];

      // YoloUNO là nơi kiểm tra PIN; Backend chỉ kiểm tra định dạng.
      if (
        typeof payload.pin !== 'string' ||
        !/^\d{4,8}$/.test(payload.pin)
      ) {
        throw new Error('PIN phải gồm 4 đến 8 chữ số');
      }

      normalized = { pin: payload.pin };
      break;
    }

    case 'SET_LIGHT': {
      allowedKeys = ['state'];

      const state = normalizeBinary(
        payload.state,
        'ON',
        'OFF'
      );

      if (state === null) {
        throw new Error('Light state phải là ON hoặc OFF');
      }

      normalized = { state };
      break;
    }

    case 'SET_LIGHT_MODE': {
      allowedKeys = ['mode'];

      const mode = normalizeMode(
        payload.mode,
        ['MANUAL', 'SCHEDULE']
      );

      if (!mode) {
        throw new Error('Light mode không hợp lệ');
      }

      normalized = { mode };
      break;
    }

    case 'SET_FEEDER_MODE': {
      allowedKeys = ['mode'];

      const mode = normalizeMode(
        payload.mode,
        ['AUTO', 'MANUAL']
      );

      if (!mode) {
        throw new Error('Mode phải là AUTO hoặc MANUAL');
      }

      normalized = { mode };
      break;
    }

    case 'WATER_NOW': {
      allowedKeys = ['duration_sec'];

      const [minS, maxS] = PUMP_DURATION_LIMITS;

      if (payload.duration_sec == null) {
        // Không chỉ định -> YoloUNO dùng pump_duration_sec đã cấu hình
        normalized = {};
        break;
      }

      const seconds = numeric(
        payload.duration_sec, minS, maxS, true
      );

      if (seconds === null) {
        throw new Error(
          `Thời lượng tưới phải từ ${minS} đến ${maxS} giây`
        );
      }

      normalized = { duration_sec: seconds };
      break;
    }

    case 'UPDATE_CONFIG': {
      allowedKeys = Object.keys(CONFIG_LIMITS);

      for (const [key, [min, max]] of Object.entries(CONFIG_LIMITS)) {
        if (payload[key] == null) continue;

        const value = numeric(payload[key], min, max, true);

        if (value === null) {
          throw new Error(
            `${key} phải là số nguyên từ ${min} đến ${max}`
          );
        }

        normalized[key] = value;
      }

      if (!Object.keys(normalized).length) {
        throw new Error('UPDATE_CONFIG cần ít nhất một tham số');
      }

      break;
    }

    case 'SET_SCHEDULE': {
      allowedKeys = [
        'device',
        'enabled',
        'days',
        ...(payload.device === 'light'
          ? ['on_time', 'off_time']
          : ['slots']),
      ];

      normalized = validateSchedule(payload);
      break;
    }

    case 'FEED_NOW': {
      allowedKeys = ['portion'];

      if (
        payload.portion != null &&
        numeric(payload.portion, 1, 1, true) !== 1
      ) {
        throw new Error('Chỉ hỗ trợ một chu kỳ cho ăn');
      }

      normalized = { portion: 1 };
      break;
    }

    default:
      normalized = {};
  }

  for (const key of Object.keys(payload)) {
    if (!allowedKeys.includes(key)) {
      throw new Error(`Tham số không được hỗ trợ: ${key}`);
    }
  }

  return {
    action: name,
    payload: normalized,
  };
}

// =====================================================
// SENSOR NORMALIZATION
// =====================================================

function normalizeTelemetry(data) {
  if (!isObject(data)) return {};

  const result = {};

  const temp = getField(data, ['temperature_c']);
  const hum = getField(data, ['humidity_c', 'humidity']);
  const distance = getField(data, ['distance_cm']);

  if (temp !== undefined) {
    result.temperature_c = numeric(temp, -40, 85);
  }

  if (hum !== undefined) {
    result.humidity_c = numeric(hum, 0, 100);
  }

  if (distance !== undefined) {
    result.distance_cm = numeric(distance, 0, 600);
  }

  if (normalizeBool(data.dht_valid) === false) {
    result.temperature_c = null;
    result.humidity_c = null;
  }

  if (normalizeBool(data.distance_valid) === false) {
    result.distance_cm = null;
  }

  return result;
}

// =====================================================
// DEVICE STATE NORMALIZATION
// =====================================================

function normalizeState(data) {
  if (!isObject(data)) return {};

  const result = {};

  const mappings = [
    ['door_state', ['door_state'], 'OPEN', 'CLOSED'],
    ['light_state', ['light_state'], 'ON', 'OFF'],
    ['pump_state', ['pump_state'], 'ON', 'OFF'],
    ['feeder_state', ['feeder_state'], 'FEEDING', 'IDLE'],
    ['visitor_alert', ['visitor_alert'], 'DETECTED', 'NONE'],
  ];

  for (const [target, aliases, on, off] of mappings) {
    const raw = getField(data, aliases);

    if (raw !== undefined) {
      result[target] = normalizeBinary(raw, on, off);
    }
  }

  const lightMode = getField(data, ['light_mode']);

  if (lightMode !== undefined) {
    result.light_mode = normalizeMode(
      lightMode, ['MANUAL', 'SCHEDULE']
    );
  }

  const feedMode = getField(
    data, ['feeder_mode', 'feed_mode']
  );

  if (feedMode !== undefined) {
    result.feeder_mode = normalizeMode(
      feedMode, ['AUTO', 'MANUAL']
    );
  }

  for (const key of [
    'last_feed_at',
    'next_feed_at',
    'last_water_at',
  ]) {
    if (own(data, key)) {
      result[key] =
        normalizeBool(data.node_time_valid) === false
          ? null
          : normalizeTimestamp(data[key]);
    }
  }

  for (const key of [
    'lockout',
    'node_time_valid',
  ]) {
    if (own(data, key)) {
      result[key] = normalizeBool(data[key]);
    }
  }

  for (const key of [
    'door_close_in_s',
    'water_today_s',
    'feeds_today',
    'node_uptime_s',
  ]) {
    if (own(data, key)) {
      result[key] = numeric(
        data[key], 0, 2147483647, true
      );
    }
  }

  // Cấu hình thực tế đang áp dụng trên YoloUNO (gateway đọc từ SP_CONFIG_REP)
  for (const [key, [min, max]] of Object.entries(CONFIG_LIMITS)) {
    if (own(data, key)) {
      result[key] = numeric(data[key], min, max, true);
    }
  }

  return result;
}

function isFullState(state) {
  return [
    'door_state',
    'light_state',
    'pump_state',
    'feeder_state',
  ].every(key => state[key] != null);
}

// =====================================================
// CONNECTIVITY
// =====================================================

function normalizeStatus(data) {
  if (!isObject(data)) return null;

  const online = normalizeBool(
    getField(data, ['online', 'gateway_online'])
  );

  const wifi = normalizeBool(
    getField(data, ['wifi_connected', 'wifi'])
  );

  const espnow = normalizeBool(
    getField(data, ['espnow_connected', 'espnow'])
  );

  if (online === false) {
    return {
      gateway_online: false,
      wifi_connected: false,
      espnow_connected: false,
    };
  }

  if (wifi === null || espnow === null) return null;

  return {
    gateway_online: wifi === true,
    wifi_connected: wifi === true,
    espnow_connected: wifi === true && espnow === true,
  };
}

// =====================================================
// ACK / NACK
// =====================================================

function normalizeAck(data) {
  if (!isObject(data)) return null;

  const id = data.command_id;

  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    id.length > 64
  ) {
    return null;
  }

  const result = upper(data.result);

  if (!['ACK', 'NACK', 'TIMEOUT'].includes(result)) {
    return null;
  }

  return {
    command_id: id,
    result,
    reason:
      typeof data.reason === 'string'
        ? data.reason.slice(0, 500)
        : '',
  };
}

// =====================================================
// EVENT MAPPING
// =====================================================

function normalizeEvent(data) {
  if (!isObject(data)) return null;

  let event = upper(data.event_type || data.event);

  if (!event) return null;

  const aliases = {
    EV_RFID_OK: 'RFID_PASS',
    RFID_OK: 'RFID_PASS',
    EV_RFID_FAIL: 'RFID_FAIL',
    EV_VISITOR: 'VISITOR',
    EV_LOCKOUT: 'LOCKOUT',
  };

  event = own(aliases, event) ? aliases[event] : event;

  if (event.startsWith('EV_')) {
    event = event.slice(3);
  }

  // Keypad has been disabled.
  if (
    event.startsWith('KEYPAD') ||
    ['KEY', 'PIN_OK', 'PIN_FAIL'].includes(event)
  ) {
    return null;
  }

  const severity = upper(data.severity);

  const defaultSeverity =
    ['RFID_FAIL', 'VISITOR', 'LOCKOUT', 'WATER_ERROR']
      .includes(event)
      ? 'ALERT'
      : 'INFO';

  return {
    event_type: event.slice(0, 32),

    severity:
      ['INFO', 'WARNING', 'ALERT'].includes(severity)
        ? severity
        : defaultSeverity,

    message: String(
      data.message || data.text || event
    ).slice(0, 500),

    buzzer_pattern:
      typeof data.buzzer_pattern === 'string'
        ? data.buzzer_pattern.slice(0, 64)
        : null,

    metadata: {
      ...(isObject(data.metadata) ? data.metadata : {}),
      source: data.source || null,
      event_id: data.event_id || null,
      value: data.value ?? null,
      event_time: normalizeTimestamp(
        data.event_time || data.epoch
      ),
      origin: env.mode,
    },
  };
}

module.exports = {
  PREFIX,
  TOPICS,
  ACTION_MAP,

  isObject,
  validateCommand,
  normalizeSchedules,

  normalizeBool,
  normalizeTelemetry,
  normalizeState,
  normalizeStatus,
  normalizeAck,
  normalizeEvent,

  isFullState,
};
