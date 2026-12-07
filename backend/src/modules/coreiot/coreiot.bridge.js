const mqtt = require('mqtt');
const env = require('../../config/env');
const telemetryService = require('../telemetry/telemetry.service');
const commandManager = require('../command/command.manager');
const scheduleService = require('../schedule/schedule.service');
const securityService = require('../security/security.service');
const { publishToGateway } = require('../gateway/n16r8.mqtt');

let client = null;
let lastSyncedEspnow = null;
const accessFailureResetTimers = new Map();

function getChildDevices() {
  return env.coreIot.childDevices || {
    door: 'SmartLiving_Door_Security',
    light: 'SmartLiving_Lighting',
    garden: 'SmartLiving_Garden',
    feeder: 'SmartLiving_Fish_Feeder',
  };
}

function getChildDeviceSpecs() {
  const c = getChildDevices();
  return [
    { device: c.door, type: 'SmartLiving_Door_Profile' },
    { device: c.light, type: 'SmartLiving_Lighting_Profile' },
    { device: c.garden, type: 'SmartLiving_Garden_Profile' },
    { device: c.feeder, type: 'SmartLiving_Feeder_Profile' },
  ];
}

function getChildDeviceNames() {
  return getChildDeviceSpecs().map((s) => s.device);
}

function getActionChildKey(action) {
  if (action === 'UNLOCK_DOOR' || action === 'CLOSE_DOOR') return 'door';
  if (action === 'SET_LIGHT') return 'light';
  if (action === 'SET_WATERING_MODE' || action === 'WATER_NOW') return 'garden';
  if (action === 'SET_FEEDER_MODE' || action === 'FEED_NOW') return 'feeder';
  return null;
}

function buildLastCmdAttrs(lastCmd) {
  if (!lastCmd) return {};
  const eventTime = lastCmd.updated_at || lastCmd.created_at || new Date().toISOString();
  const source = lastCmd.source || '';
  const action = lastCmd.action || '';
  const result = lastCmd.result;
  const reason = lastCmd.reason || '';
  return {
    command_id: lastCmd.command_id,
    source,
    action,
    result,
    reason,
    event_time: eventTime,
    last_command_id: lastCmd.command_id,
    last_command_source: source,
    last_command_action: action,
    last_command_result: result,
    last_command_reason: reason,
    last_event_time: eventTime,
  };
}

function syncChildConnections(espnowConnected, { forceRegister = false } = {}) {
  if (!client || !client.connected) return;
  const isOnline = espnowConnected !== false;
  const childSpecs = getChildDeviceSpecs();

  if (forceRegister) {
    for (const spec of childSpecs) {
      client.publish('v1/gateway/connect', JSON.stringify(spec), { qos: 1 });
    }
    if (!isOnline) {
      for (const spec of childSpecs) {
        client.publish('v1/gateway/disconnect', JSON.stringify({ device: spec.device }), { qos: 1 });
      }
    }
    lastSyncedEspnow = isOnline;
    console.log(`[CORE IoT Gateway] Registered ${childSpecs.length} child devices (espnow=${isOnline})`);
    return;
  }

  if (lastSyncedEspnow === isOnline) return;

  for (const spec of childSpecs) {
    if (isOnline) {
      client.publish('v1/gateway/connect', JSON.stringify(spec), { qos: 1 });
    } else {
      client.publish('v1/gateway/disconnect', JSON.stringify({ device: spec.device }), { qos: 1 });
    }
  }
  lastSyncedEspnow = isOnline;
  console.log(`[CORE IoT Gateway] Child devices ${isOnline ? 'CONNECTED' : 'DISCONNECTED'} (${childSpecs.map((s) => s.device).join(', ')})`);
}

function formatFeedTime(val, fallback) {
  if (!val) return fallback;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    hourCycle: 'h23',
  }).format(d);
}

function formatScheduleSummary(sch) {
  if (!sch || !sch.enabled) return 'OFF';
  const cfg = sch.config || {};
  if (sch.device_key === 'light') {
    return `${cfg.on_time || '18:00'}-${cfg.off_time || '22:30'}`;
  }
  const slots = Array.isArray(cfg.slots) ? cfg.slots : [];
  return slots.length > 0 ? slots.join(', ') : 'OFF';
}

function normalizeTimeToken(raw) {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function parseScheduleInput(deviceKey, params, currentSchedule) {
  const baseConfig = { ...(currentSchedule?.config || {}) };

  if (params && typeof params === 'object' && !Array.isArray(params) && params.schedule === undefined) {
    const enabled = params.enabled !== undefined
      ? Boolean(params.enabled)
      : (currentSchedule?.enabled !== false);
    const merged = { ...baseConfig, ...(params.config || params) };
    delete merged.enabled;
    delete merged.config;
    if (deviceKey === 'feeder') {
      const rawSlots = Array.isArray(merged.slots) ? merged.slots : [];
      const slots = rawSlots.map(normalizeTimeToken);
      if (enabled && (!slots.length || slots.some((slot) => !slot) || new Set(slots).size !== slots.length)) {
        throw new Error('Lịch cho cá ăn cần các mốc giờ HH:MM hợp lệ, không trùng nhau.');
      }
      merged.slots = slots.sort();
    }
    return { enabled, config: merged };
  }

  const rawText = String(typeof params === 'string' ? params : (params?.schedule ?? '')).trim();
  if (!rawText || rawText.toUpperCase() === 'OFF') {
    return { enabled: false, config: baseConfig };
  }

  if (deviceKey === 'light') {
    const parts = rawText.split('-');
    if (parts.length !== 2) {
      throw new Error('Sai định dạng lịch đèn. Nhập HH:MM-HH:MM (vd: 18:00-22:30) hoặc OFF');
    }
    const onTime = normalizeTimeToken(parts[0]);
    const offTime = normalizeTimeToken(parts[1]);
    if (!onTime || !offTime) {
      throw new Error('Giờ bật/tắt đèn không hợp lệ (vd: 18:00-22:30)');
    }
    return {
      enabled: true,
      config: { ...baseConfig, on_time: onTime, off_time: offTime },
    };
  }

  const tokens = rawText.split(',').map((s) => s.trim()).filter(Boolean);
  const slots = tokens.map(normalizeTimeToken);
  if (slots.length === 0 || slots.some((t) => !t)) {
    throw new Error('Sai định dạng khung giờ. Nhập HH:MM hoặc HH:MM,HH:MM (vd: 07:00,17:30) hoặc OFF');
  }
  return {
    enabled: true,
    config: { ...baseConfig, slots },
  };
}

function parseBooleanParam(params) {
  const raw =
    params && typeof params === 'object' && !Array.isArray(params)
      ? (params.state ?? params.value ?? params.on)
      : params;

  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  if (typeof raw === 'string') {
    const norm = raw.trim().toUpperCase();
    if (['ON', 'TRUE', '1', 'OPEN', 'YES'].includes(norm)) return true;
    if (['OFF', 'FALSE', '0', 'CLOSE', 'CLOSED', 'NO'].includes(norm)) return false;
  }
  return Boolean(raw);
}

function parseModeParam(params) {
  const raw =
    params && typeof params === 'object' && !Array.isArray(params)
      ? (params.mode ?? params.value ?? params.state)
      : params;

  if (typeof raw === 'boolean') return raw ? 'AUTO' : 'MANUAL';
  if (typeof raw === 'number') return raw !== 0 ? 'AUTO' : 'MANUAL';
  if (typeof raw === 'string') {
    const norm = raw.trim().toUpperCase();
    if (['AUTO', 'TRUE', '1', 'ON'].includes(norm)) return 'AUTO';
    return 'MANUAL';
  }
  return 'MANUAL';
}

async function applyScheduleFromCoreIot(deviceKey, params, io) {
  const currentState = await telemetryService.getCurrentState();
  if (currentState && currentState.espnow_connected === false) {
    throw new Error('ESP-NOW đang mất kết nối, không thể đồng bộ lịch xuống YoloUNO');
  }

  const schedules = await scheduleService.listSchedules();
  const current = schedules.find((s) => s.device_key === deviceKey);
  const parsed = parseScheduleInput(deviceKey, params, current);

  const updated = await scheduleService.updateSchedule(deviceKey, parsed);
  const published = publishToGateway('smartliving/n16r8/schedule', updated);
  if (!published) {
    throw new Error('Local MQTT đang mất kết nối tới Gateway N16R8');
  }

  const ev = await securityService.createEvent({
    event_type: 'SYSTEM',
    severity: 'INFO',
    message: `Cập nhật lịch tự động [${deviceKey}] từ CORE IoT và đồng bộ xuống N16R8`,
  });

  let st = await telemetryService.getCurrentState();
  if (deviceKey === 'feeder') {
    st = await telemetryService.patchState({
      next_feed_at: scheduleService.getNextFeedAt(updated, new Date(), st.last_feed_at),
    });
  }
  if (io) {
    io.emit('schedule:update', updated);
    io.emit('state:update', st);
    io.emit('event:new', ev);
  }
  await pushToCoreIot(st, null);
  return updated;
}

async function handleRpcRequest({ method, params, replyRpc, deviceName, io }) {
  if (typeof method !== 'string') {
    replyRpc({ result: 'NACK', reason: 'Thiếu tên phương thức RPC' });
    return;
  }

  if (method.startsWith('get')) {
    const st = await telemetryService.getCurrentState();
    const getters = {
      getLightState: st.light_state === 'ON',
      getWateringMode: st.watering_mode === 'AUTO',
      getFeedMode: st.feeder_mode === 'AUTO',
      getFeederMode: st.feeder_mode === 'AUTO',
      getPumpState: st.pump_state === 'ON',
      getDoorState: st.door_state === 'OPEN',
      getFeederState: st.feeder_state === 'FEEDING',
    };
    replyRpc(getters[method] !== undefined ? getters[method] : false);
    return;
  }

  const scheduleMethodMap = {
    setLightSchedule: 'light',
    setWateringSchedule: 'watering',
    setFeedSchedule: 'feeder',
  };
  if (scheduleMethodMap[method]) {
    try {
      const updated = await applyScheduleFromCoreIot(scheduleMethodMap[method], params, io);
      replyRpc({ result: 'ACK', schedule: updated });
    } catch (schErr) {
      replyRpc({ result: 'NACK', reason: schErr.message });
    }
    return;
  }

  let action = null;
  let payload = {};
  let trustedCoreIotRpc = false;
  if (method === 'setLight') {
    const on = parseBooleanParam(params);
    action = 'SET_LIGHT';
    payload = { state: on ? 'ON' : 'OFF' };
  } else if (method === 'setWateringMode') {
    action = 'SET_WATERING_MODE';
    payload = { mode: parseModeParam(params) };
  } else if (method === 'setFeedMode' || method === 'setFeederMode') {
    action = 'SET_FEEDER_MODE';
    payload = { mode: parseModeParam(params) };
  } else if (method === 'waterNow') {
    const currentState = await telemetryService.getCurrentState();
    const duration =
      typeof params === 'number' || typeof params === 'string'
        ? Number(params)
        : Number(params?.duration_sec ?? params?.duration ?? currentState.pump_duration_sec ?? 5);
    action = 'WATER_NOW';
    payload = { duration_sec: Number.isFinite(duration) && duration > 0 ? duration : 5 };
  } else if (method === 'feedNow') {
    const portion =
      typeof params === 'number' ? params : Number(params?.portion ?? 1);
    action = 'FEED_NOW';
    payload = { portion: Number.isFinite(portion) && portion > 0 ? portion : 1 };
  } else if (method === 'unlockDoor') {
    action = 'UNLOCK_DOOR';
    payload = {};
    trustedCoreIotRpc = true;
  } else if (method === 'setDoorLocked') {
    const wantLock = parseBooleanParam(params);
    if (wantLock) {
      action = 'CLOSE_DOOR';
      payload = {};
    } else {
      action = 'UNLOCK_DOOR';
      payload = {};
      trustedCoreIotRpc = true;
    }
  } else if (method === 'setPanelSwitch' && params) {
    let parsedParams = params;
    if (typeof params === 'string') {
      try {
        parsedParams = JSON.parse(params);
      } catch (e) {
        parsedParams = {};
      }
    }
    const swKey = String(parsedParams?.key || '');
    const swVal = parseBooleanParam(parsedParams?.value);
    if (swKey === 'light_on') {
      action = 'SET_LIGHT';
      payload = { state: swVal ? 'ON' : 'OFF' };
    } else if (swKey === 'watering_auto') {
      action = 'SET_WATERING_MODE';
      payload = { mode: swVal ? 'AUTO' : 'MANUAL' };
    } else if (swKey === 'pump_on') {
      if (!swVal) {
        replyRpc({ result: 'NACK', reason: 'Bơm chạy theo đợt giới hạn, chuyển MANUAL để dừng' });
        return;
      }
      action = 'WATER_NOW';
      const currentState = await telemetryService.getCurrentState();
      payload = { duration_sec: Number(currentState.pump_duration_sec || 5) };
    } else if (swKey === 'feeder_auto') {
      action = 'SET_FEEDER_MODE';
      payload = { mode: swVal ? 'AUTO' : 'MANUAL' };
    }
  } else if (method === 'triggerScene') {
    const sceneVal = String(typeof params === 'string' ? params : (params?.value ?? params?.scene ?? '')).trim();
    if (sceneVal === 'unlock_door') {
      action = 'UNLOCK_DOOR';
      payload = {};
      trustedCoreIotRpc = true;
    } else if (sceneVal === 'water_now') {
      action = 'WATER_NOW';
      const currentState = await telemetryService.getCurrentState();
      payload = { duration_sec: Number(currentState.pump_duration_sec || 5) };
    } else if (sceneVal === 'feed_now') {
      action = 'FEED_NOW';
      payload = { portion: 1 };
    } else if (sceneVal === 'all_auto') {
      await commandManager.dispatch({ source: 'CORE_IOT', action: 'SET_WATERING_MODE', payload: { mode: 'AUTO' } });
      await commandManager.dispatch({ source: 'CORE_IOT', action: 'SET_FEEDER_MODE', payload: { mode: 'AUTO' }, resolveRpc: replyRpc });
      return;
    }
  } else if (method === 'updateConfig') {
    action = 'UPDATE_CONFIG';
    payload = params && typeof params === 'object' ? params : {};
  }

  if (!action) {
    replyRpc({ result: 'NACK', reason: `Unknown method ${method}` });
    return;
  }

  console.log(`[CORE IoT Gateway] Forward RPC [${deviceName}] ${method} -> ${action}`);
  await commandManager.dispatch({
    source: 'CORE_IOT',
    action,
    payload,
    resolveRpc: replyRpc,
    trustedCoreIotRpc,
  });
}

async function handleSharedAttributes(attrData, io, deviceName = 'gateway') {
  if (!attrData || typeof attrData !== 'object') return;

  if (attrData.light_on !== undefined) {
    const on = parseBooleanParam(attrData.light_on);
    await commandManager.dispatch({ source: 'CORE_IOT', action: 'SET_LIGHT', payload: { state: on ? 'ON' : 'OFF' } });
  }
  if (attrData.watering_auto !== undefined) {
    const auto = parseBooleanParam(attrData.watering_auto);
    await commandManager.dispatch({ source: 'CORE_IOT', action: 'SET_WATERING_MODE', payload: { mode: auto ? 'AUTO' : 'MANUAL' } });
  }
  if (attrData.pump_on !== undefined && parseBooleanParam(attrData.pump_on)) {
    const currentState = await telemetryService.getCurrentState();
    await commandManager.dispatch({ source: 'CORE_IOT', action: 'WATER_NOW', payload: { duration_sec: Number(currentState.pump_duration_sec || 5) } });
  }
  if (attrData.feeder_auto !== undefined) {
    const auto = parseBooleanParam(attrData.feeder_auto);
    await commandManager.dispatch({ source: 'CORE_IOT', action: 'SET_FEEDER_MODE', payload: { mode: auto ? 'AUTO' : 'MANUAL' } });
  }
  if (attrData.scene !== undefined) {
    const sceneVal = String(attrData.scene).trim();
    if (sceneVal === 'water_now') {
      const currentState = await telemetryService.getCurrentState();
      await commandManager.dispatch({ source: 'CORE_IOT', action: 'WATER_NOW', payload: { duration_sec: Number(currentState.pump_duration_sec || 5) } });
    } else if (sceneVal === 'feed_now') {
      await commandManager.dispatch({ source: 'CORE_IOT', action: 'FEED_NOW', payload: { portion: 1 } });
    } else if (sceneVal === 'all_auto') {
      await commandManager.dispatch({ source: 'CORE_IOT', action: 'SET_WATERING_MODE', payload: { mode: 'AUTO' } });
      await commandManager.dispatch({ source: 'CORE_IOT', action: 'SET_FEEDER_MODE', payload: { mode: 'AUTO' } });
    }
  }

  const scheduleKeys = [
    ['light_schedule', 'light'],
    ['watering_schedule', 'watering'],
    ['feed_schedule', 'feeder'],
  ];
  for (const [attrKey, deviceKey] of scheduleKeys) {
    if (attrData[attrKey] !== undefined) {
      try {
        await applyScheduleFromCoreIot(deviceKey, attrData[attrKey], io);
      } catch (schErr) {
        console.error(`[CORE IoT] Schedule attribute [${deviceName}.${attrKey}] error:`, schErr.message);
      }
    }
  }

  if (
    attrData.soil_threshold !== undefined ||
    attrData.auto_close_seconds !== undefined ||
    attrData.pump_duration_sec !== undefined ||
    attrData.feed_cooldown_sec !== undefined
  ) {
    await commandManager.dispatch({
      source: 'CORE_IOT',
      action: 'UPDATE_CONFIG',
      payload: attrData,
    });
  }

}

async function pushToCoreIot(state, lastCmd = null) {
  if (!client || !client.connected || !state) return;

  const child = getChildDevices();
  syncChildConnections(state.espnow_connected);

  let lightSch = 'OFF';
  let wateringSch = 'OFF';
  let feedSch = 'OFF';
  try {
    const schedules = await scheduleService.listSchedules();
    const map = Object.fromEntries(schedules.map((s) => [s.device_key, s]));
      lightSch = formatScheduleSummary(map.light);
      wateringSch = formatScheduleSummary(map.watering);
      feedSch = formatScheduleSummary(map.feeder);
  } catch (e) {
    // Giữ giá trị mặc định nếu DB chưa sẵn sàng
  }

  const lightOn = state.light_state === 'ON';
  const doorOpen = state.door_state === 'OPEN';
  const pumpOn = state.pump_state === 'ON';
  const feederActive = state.feeder_state === 'FEEDING';
  const visitorDetected = state.visitor_alert === 'DETECTED';
  const wateringAuto = state.watering_mode === 'AUTO';
  const feederAuto = state.feeder_mode === 'AUTO';
  const espnowOnline = state.espnow_connected !== false;
  const cmdAttrs = buildLastCmdAttrs(lastCmd);
  const scheduleConfigAttrs = {};
  try {
    const schedules = await scheduleService.listSchedules();
    const map = Object.fromEntries(schedules.map((schedule) => [schedule.device_key, schedule]));
    const lightConfig = map.light?.config || {};
    const wateringConfig = map.watering?.config || {};
    const feederConfig = map.feeder?.config || {};
    Object.assign(scheduleConfigAttrs, {
      light_schedule_enabled: Boolean(map.light?.enabled),
      light_on_time: lightConfig.on_time || '18:00',
      light_off_time: lightConfig.off_time || '22:30',
      light_schedule_days: (lightConfig.days || [1, 2, 3, 4, 5, 6, 7]).join(','),
      watering_schedule_enabled: Boolean(map.watering?.enabled),
      watering_slots: (wateringConfig.slots || []).join(','),
      watering_schedule_days: (wateringConfig.days || [1, 2, 3, 4, 5, 6, 7]).join(','),
      watering_only_when_dry: wateringConfig.only_when_dry !== false,
      feed_schedule_enabled: Boolean(map.feeder?.enabled),
      feed_slots: (feederConfig.slots || []).join(','),
      feed_schedule_days: (feederConfig.days || [1, 2, 3, 4, 5, 6, 7]).join(','),
      feed_min_interval_min: Number(feederConfig.min_interval_min || 0),
    });
  } catch (error) {
    console.error('[CORE IoT] Could not build schedule attributes:', error.message);
  }

  // 1. Đẩy Telemetry & Attributes của chính Gateway Device (N16R8 Local Bridge)
  client.publish(
    'v1/devices/me/telemetry',
    JSON.stringify({
      espnow_connected: espnowOnline ? 1 : 0,
      wifi_connected: state.wifi_connected !== false ? 1 : 0,
    }),
    { qos: 1 }
  );

  client.publish(
    'v1/devices/me/attributes',
    JSON.stringify({
      gateway_name: env.coreIot.gatewayName,
      gateway_role: 'LOCAL_IOT_GATEWAY_N16R8',
      child_devices: getChildDeviceNames().join(', '),
      espnow_connected: espnowOnline,
      wifi_connected: state.wifi_connected !== false,
      system_status: state.system_status || (espnowOnline ? 'ONLINE' : 'DEGRADED'),
      light_on: lightOn,
      watering_auto: wateringAuto,
      pump_on: pumpOn,
      feeder_auto: feederAuto,
      scene: wateringAuto && feederAuto ? 'all_auto' : '',
      ...cmdAttrs,
      ...scheduleConfigAttrs,
    }),
    { qos: 1 }
  );

  // Khi ESP-NOW mất kết nối, giữ các thiết bị con ở trạng thái Disconnected (tránh TB tự đánh dấu Active lại)
  if (!espnowOnline) return;

  const ts = Date.now();
  const cmdChildKey = lastCmd ? getActionChildKey(lastCmd.action) : null;

  // 2. Đẩy Telemetry theo từng Thiết bị con qua CoreIOT Gateway API (v1/gateway/telemetry)
  const gatewayTelemetry = {
    [child.door]: [
      {
        ts,
        values: {
          distance_cm: Number(state.distance_cm),
          door_open: doorOpen ? 1 : 0,
          visitor_detected: visitorDetected ? 1 : 0,
          door: doorOpen ? 1 : 0,
          motion: visitorDetected ? 1 : 0,
        },
      },
    ],
    [child.light]: [
      {
        ts,
        values: {
          light_on: lightOn ? 1 : 0,
        },
      },
    ],
    [child.garden]: [
      {
        ts,
        values: {
          soil_raw: Number(state.soil_raw),
          soil_percent: Number(state.soil_percent),
          // Send thresholds with the measurements so profile alarm rules can
          // compare dynamic latest-telemetry arguments from one update frame.
          soil_threshold: Number(state.soil_threshold),
          temperature_c: Number(state.temperature_c),
          humidity_c: Number(state.humidity_c),
          pump_on: pumpOn ? 1 : 0,
          watering_auto: wateringAuto ? 1 : 0,
        },
      },
    ],
    [child.feeder]: [
      {
        ts,
        values: {
          feeder_active: feederActive ? 1 : 0,
          feeder_auto: feederAuto ? 1 : 0,
        },
      },
    ],
  };

  client.publish('v1/gateway/telemetry', JSON.stringify(gatewayTelemetry), { qos: 1 });

  // 3. Đẩy Client Attributes theo từng Thiết bị con qua CoreIOT Gateway API (v1/gateway/attributes)
  const gatewayAttributes = {
    [child.door]: {
      door_state: state.door_state,
      door_open: doorOpen,
      door_locked: !doorOpen,
      visitor_alert: state.visitor_alert,
      auto_close_seconds: Number(state.auto_close_seconds),
      espnow_connected: true,
      ...(cmdChildKey === 'door' ? cmdAttrs : {}),
    },
    [child.light]: {
      light_state: state.light_state,
      light_on: lightOn,
      light_schedule: lightSch,
      light_schedule_enabled: scheduleConfigAttrs.light_schedule_enabled,
      light_on_time: scheduleConfigAttrs.light_on_time,
      light_off_time: scheduleConfigAttrs.light_off_time,
      light_schedule_days: scheduleConfigAttrs.light_schedule_days,
      espnow_connected: true,
      ...(cmdChildKey === 'light' ? cmdAttrs : {}),
    },
    [child.garden]: {
      pump_state: state.pump_state,
      pump_on: pumpOn,
      watering_mode: state.watering_mode,
      watering_auto: wateringAuto,
      // Keep the current sensor reading available to profile alarm rules configured against client attributes.
      soil_percent: Number(state.soil_percent),
      soil_threshold: Number(state.soil_threshold),
      pump_duration_sec: Number(state.pump_duration_sec),
      watering_schedule: wateringSch,
      watering_schedule_enabled: scheduleConfigAttrs.watering_schedule_enabled,
      watering_slots: scheduleConfigAttrs.watering_slots,
      watering_schedule_days: scheduleConfigAttrs.watering_schedule_days,
      watering_only_when_dry: scheduleConfigAttrs.watering_only_when_dry,
      espnow_connected: true,
      ...(cmdChildKey === 'garden' ? cmdAttrs : {}),
    },
    [child.feeder]: {
      feeder_state: state.feeder_state,
      feeder_active: feederActive,
      feeder_mode: state.feeder_mode,
      feeder_auto: feederAuto,
      feed_cooldown_sec: Number(state.feed_cooldown_sec),
      last_feed_at: formatFeedTime(state.last_feed_at, 'Chưa có'),
      next_feed_at: formatFeedTime(state.next_feed_at, 'Theo lịch'),
      feed_schedule: feedSch,
      feed_schedule_enabled: scheduleConfigAttrs.feed_schedule_enabled,
      feed_slots: scheduleConfigAttrs.feed_slots,
      feed_schedule_days: scheduleConfigAttrs.feed_schedule_days,
      feed_min_interval_min: scheduleConfigAttrs.feed_min_interval_min,
      espnow_connected: true,
      ...(cmdChildKey === 'feeder' ? cmdAttrs : {}),
    },
  };

  client.publish('v1/gateway/attributes', JSON.stringify(gatewayAttributes), { qos: 1 });
}

function pushDoorAccessFailureToCoreIot(event = {}) {
  if (!client || !client.connected) return false;
  const doorDevice = getChildDevices().door;
  const eventType = String(event?.event_type || '').toUpperCase();
  const telemetryKey = eventType === 'RFID_FAIL' ? 'rfid_fail' : 'keypad_fail';
  const publishPulse = (value) => {
    if (!client || !client.connected) return;
    client.publish(
      'v1/gateway/telemetry',
      JSON.stringify({ [doorDevice]: [{ ts: Date.now(), values: { [telemetryKey]: value } }] }),
      { qos: 1 }
    );
  };

  const existingTimer = accessFailureResetTimers.get(telemetryKey);
  if (existingTimer) clearTimeout(existingTimer);
  publishPulse(1);
  const resetTimer = setTimeout(() => {
    publishPulse(0);
    accessFailureResetTimers.delete(telemetryKey);
  }, 2500);
  accessFailureResetTimers.set(telemetryKey, resetTimer);
  return true;
}

function initCoreIotBridge({ io }) {
  const { enabled, host, port, accessToken } = env.coreIot;
  if (!enabled || !accessToken || accessToken === 'PASTE_YOUR_COREIOT_DEVICE_TOKEN_HERE') {
    console.log('[CORE IoT] Standby — Chưa điền COREIOT_ACCESS_TOKEN trong .env');
    return;
  }

  const brokerUrl = `mqtt://${host}:${port}`;
  client = mqtt.connect(brokerUrl, {
    username: accessToken,
    clientId: `smartliving-coreiot-gw-${Date.now()}`,
    reconnectPeriod: 5000,
  });

  client.on('connect', async () => {
    try {
      console.log('[CORE IoT Gateway] Connected:', brokerUrl);
      // Gateway topics cho các thiết bị con
      client.subscribe('v1/gateway/rpc');
      client.subscribe('v1/gateway/attributes');
      // Direct topics cho chính thiết bị Gateway
      client.subscribe('v1/devices/me/rpc/request/+');
      client.subscribe('v1/devices/me/attributes');

      const [currentState, schedules] = await Promise.all([
        telemetryService.getCurrentState(),
        scheduleService.listSchedules(),
      ]);
      const feederSchedule = schedules.find((schedule) => schedule.device_key === 'feeder');
      const st = await telemetryService.patchState({
        coreiot_connected: true,
        next_feed_at: scheduleService.getNextFeedAt(feederSchedule, new Date(), currentState.last_feed_at),
      });
      if (io) io.emit('state:update', st);

      syncChildConnections(st.espnow_connected, { forceRegister: true });
      await pushToCoreIot(st, null);
    } catch (err) {
      console.error('[CORE IoT Gateway] Connect hook error:', err.message);
    }
  });

  client.on('close', async () => {
    lastSyncedEspnow = null;
    try {
      const st = await telemetryService.patchState({ coreiot_connected: false });
      if (io) io.emit('state:update', st);
    } catch (err) {
      console.error('[CORE IoT Gateway] Close hook error:', err.message);
    }
  });

  client.on('message', async (topic, buf) => {
    try {
      const data = JSON.parse(buf.toString());

      // 1. RPC từ CoreIOT gửi xuống thiết bị con thông qua Gateway
      if (topic === 'v1/gateway/rpc') {
        const targetDevice = data?.device;
        const rpcData = data?.data || {};
        const rpcId = data?.id ?? rpcData.id;
        const method = rpcData.method ?? data?.method;
        const params = rpcData.params ?? data?.params;

        if (!targetDevice || rpcId === undefined) return;

        const replyGatewayRpc = (resObj) => {
          if (client && client.connected) {
            client.publish(
              'v1/gateway/rpc',
              JSON.stringify({ device: targetDevice, id: rpcId, data: resObj }),
              { qos: 1 }
            );
          }
        };

        await handleRpcRequest({
          method,
          params,
          replyRpc: replyGatewayRpc,
          deviceName: targetDevice,
          io,
        });
        return;
      }

      // 2. Shared Attributes từ CoreIOT gửi xuống thiết bị con thông qua Gateway
      if (topic === 'v1/gateway/attributes') {
        if (data?.device && data?.data) {
          await handleSharedAttributes(data.data, io, data.device);
        }
        return;
      }

      // 3. Direct RPC tới chính thiết bị Gateway (tương thích ngược)
      if (topic.startsWith('v1/devices/me/rpc/request/')) {
        const reqId = topic.split('/').pop();
        const { method, params } = data || {};
        const replyRpc = (resObj) => {
          if (client && client.connected) {
            client.publish(`v1/devices/me/rpc/response/${reqId}`, JSON.stringify(resObj), { qos: 1 });
          }
        };

        await handleRpcRequest({
          method,
          params,
          replyRpc,
          deviceName: env.coreIot.gatewayName,
          io,
        });
        return;
      }

      // 4. Direct Shared Attributes tới chính thiết bị Gateway
      if (topic === 'v1/devices/me/attributes') {
        await handleSharedAttributes(data, io, env.coreIot.gatewayName);
      }
    } catch (err) {
      console.error('[CORE IoT Gateway] Message error:', err.message);
    }
  });
}

module.exports = {
  initCoreIotBridge,
  pushToCoreIot,
  pushDoorAccessFailureToCoreIot,
  pushDoorPinFailureToCoreIot: pushDoorAccessFailureToCoreIot,
  getChildDevices,
};
