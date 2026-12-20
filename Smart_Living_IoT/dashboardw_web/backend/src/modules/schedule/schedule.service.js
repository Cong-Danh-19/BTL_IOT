const pool = require('../../db/pool');

const commandManager =
  require('../command/command.manager');

// =====================================================
// SMART LIVING IoT — SCHEDULE SERVICE
// Schedule execution belongs exclusively to YoloUNO.
// =====================================================

const DEVICE_KEYS = [
  'light',
  'watering',
  'feeder',
];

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

// Lịch YoloUNO đang áp dụng (Gateway gửi kèm mỗi gói state).
// null = chưa nhận được, ví dụ firmware cũ.
let reported = null;

// =====================================================
// CURRENT SCHEDULE CAPABILITIES
// =====================================================

function describe(deviceKey) {
  const known = reported?.[deviceKey];

  return {
    device_key: deviceKey,

    execution_owner: 'YOLOUNO',

    supported: true,
    editable: Boolean(known),
    confirmed: Boolean(known),

    enabled: known ? known.enabled : null,
    config: known ? known.config : {},

    status: known
      ? 'CONFIRMED'
      : 'AWAITING_CONFIG_REPORT',

    reason: known
      ? 'Lịch đang áp dụng trên YoloUNO.'
      : 'Chưa nhận được lịch từ thiết bị; cần firmware có hỗ trợ lịch.',
  };
}

async function listSchedules() {
  return DEVICE_KEYS.map(describe);
}

function getReported() {
  return reported;
}

// Trả về danh sách lịch vừa thay đổi để phát qua Socket.IO.
function setReported(next) {
  if (!next) return [];

  const changed = DEVICE_KEYS.filter(key =>
    JSON.stringify(reported?.[key]) !==
    JSON.stringify(next[key])
  );

  reported = next;

  return changed.map(describe);
}

// =====================================================
// LEGACY SCHEDULE ARCHIVE
// Existing database records are not device confirmation.
// =====================================================

async function listArchivedSchedules() {
  const { rows } = await pool.query(
    `
    SELECT
      device_key,
      enabled,
      config,
      last_triggered_slot,
      updated_at
    FROM schedules
    ORDER BY device_key ASC
    `
  );

  return rows.map(row => ({
    ...row,

    data_origin: 'LEGACY_DB',

    confirmed: false,
    editable: false,
    execution_owner: 'NONE',

    status: 'ARCHIVED_UNVERIFIED',
  }));
}

// =====================================================
// CONVERT {enabled, config} FROM WEB / COREIOT
// TO SET_SCHEDULE PAYLOAD
// =====================================================

function toMinutes(time) {
  const [hour, minute] = String(time).split(':').map(Number);

  return hour * 60 + minute;
}

// min_interval_min chỉ dùng để kiểm tra các mốc giờ, không gửi xuống mạch.
function checkSpacing(slots, minInterval) {
  if (
    !Number.isInteger(minInterval) ||
    minInterval < 0 ||
    minInterval > 1440
  ) {
    throw createError(
      'Khoảng cách tối thiểu phải từ 0 đến 1440 phút'
    );
  }

  if (!Array.isArray(slots) || slots.length < 2) return;

  const times = slots.map(toMinutes).sort((a, b) => a - b);

  times.forEach((time, index) => {
    const next = index + 1 < times.length
      ? times[index + 1]
      : times[0] + 1440;

    if (next - time < minInterval) {
      throw createError(
        `Hai mốc giờ phải cách nhau ít nhất ${minInterval} phút`
      );
    }
  });
}

function buildSchedulePayload(deviceKey, update) {
  if (!DEVICE_KEYS.includes(deviceKey)) {
    throw createError('Không tìm thấy thiết bị', 404);
  }

  if (!isObject(update) || !isObject(update.config)) {
    throw createError('Lịch phải gồm enabled và config');
  }

  const { min_interval_min, ...config } = update.config;

  if (min_interval_min !== undefined) {
    if (deviceKey !== 'feeder') {
      throw createError('min_interval_min chỉ dùng cho lịch cho ăn');
    }

    if (update.enabled) {
      checkSpacing(config.slots, min_interval_min);
    }
  }

  return {
    ...config,
    device: deviceKey,
    enabled: update.enabled,
  };
}

// =====================================================
// UPDATE SCHEDULE
// Chỉ báo thành công khi YoloUNO đã xác nhận áp dụng.
// =====================================================

const REPORT_WAIT_MS = 2000;

function isApplied(deviceKey, payload) {
  const known = reported?.[deviceKey];

  if (!known || known.enabled !== payload.enabled) return false;

  const { config } = known;

  return deviceKey === 'light'
    ? config.on_time === payload.on_time &&
      config.off_time === payload.off_time
    : String(config.slots) === String([...payload.slots].sort());
}

async function updateSchedule(deviceKey, update) {
  const payload = buildSchedulePayload(deviceKey, update);

  const response = await new Promise((resolve, reject) => {
    commandManager.dispatch({
      source: 'WEB',
      action: 'SET_SCHEDULE',
      payload,
      resolveRpc: resolve,
    }).then(command => {
      // Bị từ chối ngay, không qua resolveRpc.
      if (command && command.result !== 'PENDING') {
        resolve(command);
      }
    }).catch(reject);
  });

  if (response.result !== 'ACK') {
    throw createError(
      response.reason || 'Thiết bị không xác nhận lịch',
      409
    );
  }

  // ACK tới trước gói state: chờ lịch mới được báo lại rồi mới trả về.
  const deadline = Date.now() + REPORT_WAIT_MS;

  while (
    Date.now() < deadline &&
    !isApplied(deviceKey, payload)
  ) {
    await new Promise(done => setTimeout(done, 50));
  }

  return describe(deviceKey);
}

// =====================================================
// SCHEDULER
// Disabled permanently on Backend for current firmware.
// =====================================================

function startScheduler() {
  console.log(
    '[SCHEDULE] Backend scheduler disabled — YoloUNO owns execution'
  );

  return false;
}

module.exports = {
  listSchedules,
  listArchivedSchedules,

  getReported,
  setReported,

  buildSchedulePayload,
  updateSchedule,

  startScheduler,
};
