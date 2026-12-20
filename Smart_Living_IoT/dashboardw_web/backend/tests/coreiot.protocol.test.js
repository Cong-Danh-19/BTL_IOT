'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  TOPICS,
  getChildDevices,
  getChildDeviceSpecs,
  getDeviceKey,
  mapRpc,
  isGetter,
  readGetter,
  buildDeviceData,
  cleanValues,
} = require(
  '../src/modules/coreiot/coreiot.protocol'
);

const {
  validateCommand,
  normalizeSchedules,
} = require('../src/modules/gateway/protocol');

// Toàn bộ đường kiểm tra trước khi lệnh được gửi đi.
function route(method, params, target) {
  const { action, payload } = mapRpc(method, params, target);

  return validateCommand(action, payload);
}

// ======================================================
// TC01 — MQTT TOPICS
// ======================================================

test('TC01: CoreIoT MQTT topic contract', () => {
  assert.equal(
    TOPICS.GATEWAY_RPC,
    'v1/gateway/rpc'
  );

  assert.equal(
    TOPICS.GATEWAY_TELEMETRY,
    'v1/gateway/telemetry'
  );

  assert.equal(
    TOPICS.GATEWAY_ATTRIBUTES,
    'v1/gateway/attributes'
  );
});

// ======================================================
// TC02 — CHILD DEVICES
// ======================================================

test('TC02: Four unique child devices', () => {
  const children = getChildDevices();

  const specs = getChildDeviceSpecs();

  assert.equal(specs.length, 4);

  assert.equal(
    new Set(Object.values(children)).size,
    4
  );

  assert.equal(
    getDeviceKey(children.door),
    'door'
  );

  assert.equal(
    getDeviceKey(children.light),
    'light'
  );

  assert.equal(
    getDeviceKey(children.garden),
    'garden'
  );

  assert.equal(
    getDeviceKey(children.feeder),
    'feeder'
  );

  assert.equal(
    getDeviceKey('UNKNOWN_DEVICE'),
    null
  );
});

// ======================================================
// TC03 — LIGHT CONTROL
// ======================================================

test('TC03: Light ON/OFF RPC', () => {
  assert.deepEqual(
    mapRpc('setLight', true, 'light'),
    {
      action: 'SET_LIGHT',
      payload: {
        state: 'ON',
      },
    }
  );

  assert.deepEqual(
    mapRpc('setLight', false, 'light'),
    {
      action: 'SET_LIGHT',
      payload: {
        state: 'OFF',
      },
    }
  );
});

test('TC04: Light toggle RPC', () => {
  assert.deepEqual(
    mapRpc('toggleLight', {}, 'light'),
    {
      action: 'TOGGLE_LIGHT',
      payload: {},
    }
  );
});

test('TC05: Light mode RPC', () => {
  assert.deepEqual(
    mapRpc(
      'setLightMode',
      'SCHEDULE',
      'light'
    ),
    {
      action: 'SET_LIGHT_MODE',
      payload: {
        mode: 'SCHEDULE',
      },
    }
  );
});

// ======================================================
// TC06 — WATERING
// ======================================================

test('TC06: Watering mode RPC removed', () => {
  assert.throws(
    () => mapRpc(
      'setWateringMode',
      'AUTO',
      'garden'
    ),
    /UNSUPPORTED_RPC_METHOD/
  );
});

test('TC07: Watering duration', () => {
  assert.deepEqual(
    route('waterNow', { duration_sec: 5 }, 'garden'),
    { action: 'WATER_NOW', payload: { duration_sec: 5 } }
  );

  // Không chỉ định: YoloUNO dùng thời lượng đã cấu hình.
  assert.deepEqual(
    route('waterNow', {}, 'garden'),
    { action: 'WATER_NOW', payload: {} }
  );
});

test('TC08: Invalid watering duration is rejected', () => {
  assert.throws(
    () => route('waterNow', { duration_sec: 100 }, 'garden'),
    /từ 2 đến 15/
  );
});

test('TC09: Stop pump RPC', () => {
  assert.deepEqual(
    mapRpc('stopPump', {}, 'garden'),
    {
      action: 'PUMP_STOP',
      payload: {},
    }
  );
});

// ======================================================
// TC10 — FISH FEEDER
// ======================================================

test('TC10: Feed now RPC', () => {
  assert.deepEqual(
    mapRpc(
      'feedNow',
      { portion: 1 },
      'feeder'
    ),
    {
      action: 'FEED_NOW',
      payload: {
        portion: 1,
      },
    }
  );
});

test('TC11: Invalid feeder portion rejected', () => {
  assert.throws(
    () => mapRpc(
      'feedNow',
      { portion: 20 },
      'feeder'
    ),
    /ONLY_ONE_PORTION_SUPPORTED/
  );
});

test('TC12: Feeder MANUAL mode', () => {
  assert.deepEqual(
    mapRpc(
      'setFeederMode',
      'MANUAL',
      'feeder'
    ),
    {
      action: 'SET_FEEDER_MODE',
      payload: {
        mode: 'MANUAL',
      },
    }
  );
});

// ======================================================
// TC13 — DOOR SECURITY
// ======================================================

test('TC13: Remote door close supported', () => {
  assert.deepEqual(
    mapRpc('closeDoor', {}, 'door'),
    {
      action: 'CLOSE_DOOR',
      payload: {},
    }
  );
});

test('TC14: Remote unlock requires a PIN', () => {
  for (const method of ['unlockDoor', 'openDoor']) {
    assert.deepEqual(
      route(method, { pin: '12345' }, 'door'),
      { action: 'UNLOCK_DOOR', payload: { pin: '12345' } }
    );

    assert.throws(() => route(method, {}, 'door'), /PIN/);
    assert.throws(() => route(method, { pin: '12' }, 'door'), /PIN/);
    assert.throws(() => route(method, { pin: 'abcde' }, 'door'), /PIN/);
  }
});

test('TC15: Unlock only through the door device', () => {
  assert.throws(
    () => route('unlockDoor', { pin: '12345' }, 'light'),
    /INVALID_TARGET_DEVICE/
  );
});

test('TC16: Door lock switch cannot unlock without PIN', () => {
  assert.throws(() => route('setDoorLocked', false, 'door'), /PIN/);

  assert.equal(
    route('setDoorLocked', true, 'door').action,
    'CLOSE_DOOR'
  );
});

test('TC17: Clear visitor alert', () => {
  assert.deepEqual(
    mapRpc('clearAlert', {}, 'door'),
    {
      action: 'CLEAR_ALERT',
      payload: {},
    }
  );
});

// ======================================================
// TC18 — SCHEDULES AND CONFIGURATION
// ======================================================

test('TC18: Schedule RPC', () => {
  assert.deepEqual(
    route('setLightSchedule', {
      enabled: true,
      config: { on_time: '18:00', off_time: '22:30', days: [7, 1] },
    }, 'light'),
    {
      action: 'SET_SCHEDULE',
      payload: {
        device: 'light',
        enabled: true,
        days: [1, 7],
        on_time: '18:00',
        off_time: '22:30',
      },
    }
  );

  assert.deepEqual(
    route('setFeedSchedule', {
      enabled: true,
      config: {
        slots: ['18:00', '08:00'],
        days: [1],
        min_interval_min: 60,
      },
    }, 'feeder').payload,
    {
      device: 'feeder',
      enabled: true,
      days: [1],
      slots: ['08:00', '18:00'],
    }
  );
});

test('TC18b: Invalid schedules rejected', () => {
  const water = (config, enabled = true) =>
    route('setWateringSchedule', { enabled, config }, 'garden');

  const days = [1, 2];

  assert.throws(() => water({ slots: ['25:00'], days }), /HH:MM/);
  assert.throws(() => water({ slots: [], days }), /HH:MM/);
  assert.throws(() => water({ slots: ['07:00'], days: [] }), /Ngày/);
  assert.throws(() => water({ slots: ['07:00'], days: [8] }), /Ngày/);
  assert.throws(
    () => water({ slots: ['06:00', '07:00', '08:00'], days }),
    /tối đa 2/
  );
  assert.throws(() => water(undefined), /config/);

  // Tắt lịch không cần chọn ngày.
  assert.equal(
    water({ slots: ['07:00'], days: [] }, false).payload.enabled,
    false
  );

  // Hai mốc gần nhau, kể cả qua nửa đêm.
  for (const slots of [['08:00', '08:30'], ['23:45', '00:10']]) {
    assert.throws(
      () => route('setFeedSchedule', {
        enabled: true,
        config: { slots, days, min_interval_min: 60 },
      }, 'feeder'),
      /cách nhau/
    );
  }
});

test('TC19: Hardware configuration RPC', () => {
  assert.deepEqual(
    route('updateConfig', { pump_duration_sec: 5 }, 'garden'),
    { action: 'UPDATE_CONFIG', payload: { pump_duration_sec: 5 } }
  );

  assert.throws(
    () => route('updateConfig', { pump_duration_sec: 99 }, 'garden'),
    /từ 2 đến 15/
  );

  assert.throws(
    () => route('updateConfig', { pump_duration_sec: 5 }, 'door'),
    /INVALID_TARGET_DEVICE/
  );

  assert.throws(() => route('updateConfig', {}, 'garden'), /ít nhất/);
  assert.throws(
    () => route('updateConfig', { pin: '1' }, 'gateway'),
    /không được hỗ trợ/
  );
});

test('TC19b: Gateway switch panel', () => {
  const panel = (key, value) =>
    route('setPanelSwitch', { key, value }, 'gateway');

  assert.deepEqual(panel('light_on', 'true').payload, { state: 'ON' });
  assert.equal(panel('pump_on', 'true').action, 'WATER_NOW');
  assert.equal(panel('pump_on', 'false').action, 'PUMP_STOP');
  assert.deepEqual(
    panel('feeder_auto', 'false').payload,
    { mode: 'MANUAL' }
  );

  assert.throws(() => panel('watering_auto', 'true'), /UNKNOWN/);
  assert.throws(() => panel('toString', 'true'), /UNKNOWN/);
});

test('TC19c: Quick scenes', () => {
  for (const wrap of [v => v, v => ({ scene: v }), v => ({ value: v })]) {
    assert.equal(
      route('triggerScene', wrap('water_now'), 'gateway').action,
      'WATER_NOW'
    );
    assert.equal(
      route('triggerScene', wrap('feed_now'), 'gateway').action,
      'FEED_NOW'
    );
    assert.deepEqual(
      route('triggerScene', wrap('all_auto'), 'gateway').payload,
      { mode: 'AUTO' }
    );
  }

  assert.throws(
    () => route('triggerScene', 'unknown', 'gateway'),
    /UNKNOWN_SCENE/
  );
});

test('TC19d: Device schedule report and dashboard attributes', () => {
  const slot = (time, enabled, days) => ({ time, enabled, days });

  const schedules = normalizeSchedules({
    light_mode: 'SCHEDULE',
    light: [slot('18:00', true, 127), slot('22:30', true, 127)],
    watering: [slot('07:00', true, 0b0000011), slot('00:00', false, 0)],
    feeder: [slot('07:00', false, 127)],
  });

  assert.deepEqual(schedules.watering, {
    enabled: true,
    config: { days: [1, 7], slots: ['07:00'] },
  });

  const data = buildDeviceData(
    { door_state: 'CLOSED', auto_close_seconds: 5, pump_duration_sec: 3 },
    { telemetry_stale: true },
    schedules
  );

  assert.equal(data.door.door_locked, true);
  assert.equal(data.door.auto_close_seconds, 5);
  assert.equal(data.garden.pump_duration_sec, 3);
  assert.equal(data.light.light_schedule, '18:00 → 22:30 (hằng ngày)');
  assert.equal(data.light.light_on_time, '18:00');
  assert.equal(data.garden.watering_schedule, '07:00 (T2 CN)');
  assert.equal(data.feeder.feed_schedule, 'Đang tắt');
  assert.equal(data.feeder.feed_slots, '07:00');

  assert.equal(normalizeSchedules(undefined), null);
});

// ======================================================
// TC20 — RPC VALIDATION
// ======================================================

test('TC20: Unknown RPC rejected', () => {
  assert.throws(
    () => mapRpc(
      'unknownMethod',
      {},
      'gateway'
    ),
    /UNSUPPORTED_RPC_METHOD/
  );
});

test('TC21: Wrong target device rejected', () => {
  assert.throws(
    () => mapRpc(
      'setLight',
      true,
      'garden'
    ),
    /INVALID_TARGET_DEVICE/
  );
});

test('TC22: Invalid boolean rejected', () => {
  assert.throws(
    () => mapRpc(
      'setLight',
      'INVALID',
      'light'
    ),
    /INVALID_BOOLEAN_PARAMETER/
  );
});

// ======================================================
// TC23 — GETTERS
// ======================================================

test('TC23: Confirmed state getter', () => {
  assert.equal(
    isGetter('getLightState'),
    true
  );

  assert.equal(
    readGetter(
      'getLightState',
      'light',
      { light_state: 'ON' }
    ),
    true
  );

  assert.equal(
    readGetter(
      'getLightState',
      'light',
      { light_state: 'OFF' }
    ),
    false
  );
});

test('TC24: Unknown state is not false', () => {
  assert.throws(
    () => readGetter(
      'getLightState',
      'light',
      { light_state: null }
    ),
    /STATE_UNKNOWN/
  );
});

// ======================================================
// TC25 — TELEMETRY VALIDITY
// ======================================================

test('TC25: Missing sensor values remain missing', () => {
  const result = buildDeviceData(
    {
      temperature_c: null,
      humidity_c: null,
      distance_cm: null,
    },
    {
      telemetry_stale: false,
    }
  );

  assert.equal(
    Object.hasOwn(
      result.garden,
      'temperature_c'
    ),
    false
  );

  assert.equal(
    Object.hasOwn(
      result.door,
      'distance_cm'
    ),
    false
  );
});

test('TC26: Stale telemetry suppressed', () => {
  const result = buildDeviceData(
    {
      temperature_c: 29.2,
      humidity_c: 68,
      distance_cm: 12,
    },
    {
      telemetry_stale: true,
    }
  );

  assert.equal(
    Object.hasOwn(
      result.garden,
      'temperature_c'
    ),
    false
  );
});

test('TC27: Numeric zero is valid', () => {
  assert.deepEqual(
    cleanValues({
      actual_zero: 0,
      actual_false: false,
      missing: null,
      invalid: NaN,
    }),
    {
      actual_zero: 0,
      actual_false: false,
    }
  );
});

test('TC28: Real numeric sensor data preserved', () => {
  const result = buildDeviceData(
    {
      temperature_c: '29.2',
      humidity_c: 68,
      distance_cm: 7,
      light_state: 'ON',
      pump_state: 'OFF',
    },
    {
      telemetry_stale: false,
    }
  );

  assert.equal(
    result.garden.temperature_c,
    29.2
  );

  assert.equal(
    result.door.distance_cm,
    7
  );

  assert.equal(
    result.light.light_on,
    true
  );

  assert.equal(
    result.garden.pump_on,
    false
  );
});
