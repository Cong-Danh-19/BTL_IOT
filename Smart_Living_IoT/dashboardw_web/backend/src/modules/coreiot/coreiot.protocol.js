const env = require('../../config/env');

const {
  buildSchedulePayload,
} = require('../schedule/schedule.service');

// ======================================================
// COREIOT MQTT TOPICS
// ======================================================

const TOPICS = Object.freeze({
  DEVICE_TELEMETRY: 'v1/devices/me/telemetry',
  DEVICE_ATTRIBUTES: 'v1/devices/me/attributes',

  DEVICE_RPC_REQUEST: 'v1/devices/me/rpc/request/+',
  DEVICE_RPC_PREFIX: 'v1/devices/me/rpc/request/',
  DEVICE_RPC_RESPONSE: 'v1/devices/me/rpc/response/',

  GATEWAY_CONNECT: 'v1/gateway/connect',
  GATEWAY_DISCONNECT: 'v1/gateway/disconnect',
  GATEWAY_TELEMETRY: 'v1/gateway/telemetry',
  GATEWAY_ATTRIBUTES: 'v1/gateway/attributes',
  GATEWAY_RPC: 'v1/gateway/rpc',
});

// ======================================================
// CHILD DEVICES
// ======================================================

function getChildDevices() {
  return env.coreIot.childDevices || {
    door: 'SmartLiving_Door_Security',
    light: 'SmartLiving_Lighting',
    garden: 'SmartLiving_Garden',
    feeder: 'SmartLiving_Fish_Feeder',
  };
}

function getChildDeviceSpecs() {
  const child = getChildDevices();

  return [
    {
      device: child.door,
      type: 'SmartLiving_Door_Profile',
    },
    {
      device: child.light,
      type: 'SmartLiving_Lighting_Profile',
    },
    {
      device: child.garden,
      type: 'SmartLiving_Garden_Profile',
    },
    {
      device: child.feeder,
      type: 'SmartLiving_Feeder_Profile',
    },
  ];
}

function getDeviceKey(deviceName) {
  const child = getChildDevices();

  return Object.keys(child).find(
    (key) => child[key] === deviceName
  ) || null;
}

// ======================================================
// VALIDATION HELPERS
// ======================================================

function isObject(value) {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value);
}

function extractParam(params, keys) {
  if (!isObject(params)) {
    return params;
  }

  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(params, key)) {
      return params[key];
    }
  }

  return undefined;
}

function parseBoolean(value) {
  if (
    value === true ||
    value === 1 ||
    value === '1'
  ) {
    return true;
  }

  if (
    value === false ||
    value === 0 ||
    value === '0'
  ) {
    return false;
  }

  if (typeof value === 'string') {
    const raw = value.trim().toUpperCase();

    if (['ON', 'TRUE'].includes(raw)) {
      return true;
    }

    if (['OFF', 'FALSE'].includes(raw)) {
      return false;
    }
  }

  throw new Error('INVALID_BOOLEAN_PARAMETER');
}

function parseMode(value, activeMode) {
  if (typeof value === 'string') {
    const mode = value.trim().toUpperCase();

    if (mode === activeMode || mode === 'MANUAL') {
      return mode;
    }
  }

  return parseBoolean(value)
    ? activeMode
    : 'MANUAL';
}

function requireTarget(target, expected) {
  if (target !== 'gateway' && target !== expected) {
    throw new Error('INVALID_TARGET_DEVICE');
  }
}

// ======================================================
// RPC MAPPING
// ======================================================

// Thiết bị sở hữu từng tham số cấu hình / lịch.
const CONFIG_OWNER = Object.freeze({
  auto_close_seconds: 'door',
  pump_duration_sec: 'garden',
  feed_cooldown_sec: 'feeder',
});

const SCHEDULE_RPC = Object.freeze({
  setLightSchedule: ['light', 'light'],
  setWateringSchedule: ['garden', 'watering'],
  setFeedSchedule: ['feeder', 'feeder'],
});

// Bảng công tắc tổng hợp: khoá công tắc -> RPC riêng của thiết bị.
const PANEL_RPC = Object.freeze({
  light_on: 'setLight',
  pump_on: 'setPump',
  feeder_auto: 'setFeedMode',
});

// Thao tác nhanh.
const SCENE_RPC = Object.freeze({
  water_now: ['waterNow', {}],
  feed_now: ['feedNow', {}],
  all_auto: ['setFeedMode', 'AUTO'],
});

function lookup(table, key, error) {
  if (
    typeof key !== 'string' ||
    !Object.prototype.hasOwnProperty.call(table, key)
  ) {
    throw new Error(error);
  }

  return table[key];
}

function mapRpc(method, params, target) {
  let action;
  let payload = {};
  let owner;

  switch (method) {
    case 'setLight': {
      owner = 'light';

      const value = extractParam(
        params,
        ['state', 'value', 'on']
      );

      action = 'SET_LIGHT';

      payload = {
        state: parseBoolean(value)
          ? 'ON'
          : 'OFF',
      };

      break;
    }

    case 'toggleLight':
      owner = 'light';
      action = 'TOGGLE_LIGHT';
      break;

    case 'setLightMode':
      owner = 'light';
      action = 'SET_LIGHT_MODE';

      payload = {
        mode: parseMode(
          extractParam(params, ['mode', 'value']),
          'SCHEDULE'
        ),
      };

      break;

    case 'waterNow': {
      owner = 'garden';

      const duration =
        params == null
          ? undefined
          : extractParam(
              params,
              ['duration_sec', 'duration']
            );


      // Bỏ trống -> YoloUNO dùng thời lượng đã cấu hình.
      // Khoảng giá trị do validateCommand() kiểm tra.
      action = 'WATER_NOW';

      payload = duration === undefined
        ? {}
        : { duration_sec: duration };

      break;
    }

    case 'stopPump':
      owner = 'garden';
      action = 'PUMP_STOP';
      break;

    case 'setPump': {
      owner = 'garden';

      const enabled = parseBoolean(
        extractParam(params, ['state', 'value', 'on'])
      );

      action = enabled
        ? 'WATER_NOW'
        : 'PUMP_STOP';

      break;
    }

    case 'setFeedMode':
    case 'setFeederMode':
      owner = 'feeder';
      action = 'SET_FEEDER_MODE';

      payload = {
        mode: parseMode(
          extractParam(params, ['mode', 'value', 'state']),
          'AUTO'
        ),
      };

      break;

    case 'feedNow': {
      owner = 'feeder';

      const portion =
        params == null
          ? undefined
          : extractParam(params, ['portion']);

      if (
        portion !== undefined &&
        portion !== 1 &&
        portion !== '1'
      ) {
        throw new Error('ONLY_ONE_PORTION_SUPPORTED');
      }

      action = 'FEED_NOW';
      payload = { portion: 1 };
      break;
    }

    case 'closeDoor':
      owner = 'door';
      action = 'CLOSE_DOOR';
      break;

    case 'setDoorLocked': {
      owner = 'door';

      const locked = parseBoolean(
        extractParam(params, ['state', 'value', 'locked'])
      );

      // Công tắc không có chỗ nhập PIN.
      if (!locked) {
        throw new Error('Dùng nút Mở cửa và nhập PIN');
      }

      action = 'CLOSE_DOOR';
      break;
    }

    case 'clearAlert':
      owner = 'door';
      action = 'CLEAR_ALERT';
      break;

    case 'unlockDoor':
    case 'openDoor': {
      owner = 'door';

      // YoloUNO kiểm tra PIN và khoá tạm khi sai 3 lần.
      const pin = isObject(params) ? params.pin : undefined;

      if (pin === undefined || pin === '') {
        throw new Error('Cần nhập PIN để mở cửa');
      }

      action = 'UNLOCK_DOOR';
      payload = { pin };
      break;
    }

    case 'setLightSchedule':
    case 'setWateringSchedule':
    case 'setFeedSchedule': {
      const [scheduleOwner, deviceKey] = SCHEDULE_RPC[method];

      owner = scheduleOwner;
      action = 'SET_SCHEDULE';
      payload = buildSchedulePayload(deviceKey, params);
      break;
    }

    case 'updateConfig': {
      const keys = isObject(params) ? Object.keys(params) : [];

      if (!keys.length) {
        throw new Error('UPDATE_CONFIG cần ít nhất một tham số');
      }

      for (const key of keys) {
        requireTarget(
          target,
          lookup(
            CONFIG_OWNER,
            key,
            `Tham số không được hỗ trợ: ${key}`
          )
        );
      }

      return {
        action: 'UPDATE_CONFIG',
        payload: { ...params },
      };
    }

    case 'setPanelSwitch': {
      const key = isObject(params) ? params.key : undefined;

      return mapRpc(
        lookup(PANEL_RPC, key, 'UNKNOWN_PANEL_SWITCH'),
        params?.value,
        target
      );
    }

    case 'triggerScene': {
      const [sceneMethod, sceneParams] = lookup(
        SCENE_RPC,
        extractParam(params, ['scene', 'value', 'key']),
        'UNKNOWN_SCENE'
      );

      return mapRpc(sceneMethod, sceneParams, target);
    }

    default:
      throw new Error('UNSUPPORTED_RPC_METHOD');
  }

  requireTarget(target, owner);

  return {
    action,
    payload,
  };
}

// ======================================================
// RPC GETTERS
// ======================================================

const GETTERS = Object.freeze({
  getLightState: ['light', 'light_state', 'ON', 'OFF'],
  getFeedMode: ['feeder', 'feeder_mode', 'AUTO', 'MANUAL'],
  getFeederMode: ['feeder', 'feeder_mode', 'AUTO', 'MANUAL'],
  getPumpState: ['garden', 'pump_state', 'ON', 'OFF'],
  getDoorState: ['door', 'door_state', 'OPEN', 'CLOSED'],
  getFeederState: ['feeder', 'feeder_state', 'FEEDING', 'IDLE'],
  getLightMode: ['light', 'light_mode', 'SCHEDULE', 'MANUAL'],
});

function isGetter(method) {
  return Object.prototype.hasOwnProperty.call(
    GETTERS,
    method
  );
}

function readGetter(method, target, state) {
  if (!isGetter(method)) {
    throw new Error('UNSUPPORTED_GETTER');
  }

  const [owner, field, positive, negative] =
    GETTERS[method];

  requireTarget(target, owner);

  if (state[field] === positive) return true;

  if (state[field] === negative) return false;

  throw new Error('STATE_UNKNOWN');
}

// ======================================================
// TELEMETRY HELPERS
// ======================================================

function cleanValues(values) {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) =>
      value !== null &&
      value !== undefined &&
      (
        typeof value !== 'number' ||
        Number.isFinite(value)
      )
    )
  );
}

function numeric(value) {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    typeof value === 'boolean'
  ) {
    return undefined;
  }

  const result = Number(value);

  return Number.isFinite(result)
    ? result
    : undefined;
}

function enumBool(value, positive, negative) {
  if (value === positive) return true;

  if (value === negative) return false;

  return undefined;
}

// ======================================================
// COREIOT DEVICE DATA
// ======================================================

const DAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

// Thuộc tính mà các widget lịch trên dashboard đọc.
function scheduleAttributes(prefix, schedule) {
  if (!schedule) return {};

  const { enabled, config } = schedule;
  const days = config.days || [];

  const times = config.on_time
    ? `${config.on_time} → ${config.off_time}`
    : (config.slots || []).join(', ');

  const dayText = days.length === 7
    ? 'hằng ngày'
    : days.map(day => DAY_LABELS[day - 1]).join(' ');

  return {
    [`${prefix}_schedule`]: enabled
      ? `${times} (${dayText})`
      : 'Đang tắt',
    [`${prefix}_schedule_enabled`]: enabled,
    [`${prefix}_schedule_days`]: days.join(',') || undefined,
  };
}

function buildDeviceData(state, connectivity, schedules = null) {
  const telemetryFresh =
    connectivity.telemetry_stale === false;

  return {
    door: cleanValues({
      door_state: state.door_state,
      door_open: enumBool(
        state.door_state, 'OPEN', 'CLOSED'
      ),
      door_locked: enumBool(
        state.door_state, 'CLOSED', 'OPEN'
      ),
      auto_close_seconds: numeric(state.auto_close_seconds),

      visitor_alert: state.visitor_alert,
      visitor_detected: enumBool(
        state.visitor_alert, 'DETECTED', 'NONE'
      ),
      door_close_in_s: numeric(state.door_close_in_s),
      lockout: state.lockout,

      distance_cm: telemetryFresh
        ? numeric(state.distance_cm)
        : undefined,
    }),

    light: cleanValues({
      light_state: state.light_state,
      light_on: enumBool(
        state.light_state, 'ON', 'OFF'
      ),
      light_mode: state.light_mode,

      ...scheduleAttributes('light', schedules?.light),
      light_on_time: schedules?.light?.config.on_time,
      light_off_time: schedules?.light?.config.off_time,
    }),

    garden: cleanValues({
      pump_state: state.pump_state,
      pump_on: enumBool(
        state.pump_state, 'ON', 'OFF'
      ),
      water_today_s: numeric(state.water_today_s),
      pump_duration_sec: numeric(state.pump_duration_sec),

      ...scheduleAttributes('watering', schedules?.watering),
      watering_slots:
        schedules?.watering?.config.slots?.join(','),

      temperature_c: telemetryFresh
        ? numeric(state.temperature_c)
        : undefined,

      humidity_c: telemetryFresh
        ? numeric(state.humidity_c)
        : undefined,
    }),

    feeder: cleanValues({
      feeder_state: state.feeder_state,
      feeder_active: enumBool(
        state.feeder_state, 'FEEDING', 'IDLE'
      ),
      feeder_mode: state.feeder_mode,
      feeder_auto: enumBool(
        state.feeder_mode, 'AUTO', 'MANUAL'
      ),
      feed_interval_s: numeric(state.feed_interval_s),
      feeds_today: numeric(state.feeds_today),
      last_feed_at: state.last_feed_at,
      next_feed_at: state.next_feed_at,
      feed_cooldown_sec: numeric(state.feed_cooldown_sec),

      ...scheduleAttributes('feed', schedules?.feeder),
      feed_slots:
        schedules?.feeder?.config.slots?.join(','),
    }),
  };
}

module.exports = {
  TOPICS,
  getChildDevices,
  getChildDeviceSpecs,
  getDeviceKey,
  isObject,
  mapRpc,
  isGetter,
  readGetter,
  cleanValues,
  buildDeviceData,
};
