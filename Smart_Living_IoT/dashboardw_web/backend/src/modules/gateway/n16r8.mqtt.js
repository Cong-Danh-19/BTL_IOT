const mqtt = require('mqtt');

const env = require('../../config/env');

const telemetryService =
  require('../telemetry/telemetry.service');

const commandManager =
  require('../command/command.manager');

const securityService =
  require('../security/security.service');

const scheduleService =
  require('../schedule/schedule.service');

const {
  TOPICS,
  isObject,
  normalizeBool,
  normalizeState,
  normalizeSchedules,
  normalizeTelemetry,
  normalizeStatus,
  normalizeAck,
  normalizeEvent,
  isFullState,
} = require('./protocol');

let client = null;
let ioRef = null;

let lastGatewayAt = 0;
let lastStateAt = 0;
let lastTelemetryAt = 0;

let gatewayOnline = false;
let reportedWifi = false;
let reportedEspnow = false;

let messageQueue = Promise.resolve();
let watchdog = null;

let previousConnectivity = '';

const seenEvents = new Set();

// =====================================================
// SERIALIZE MESSAGE PROCESSING
// =====================================================

function enqueue(task) {
  messageQueue = messageQueue
    .then(task)
    .catch(error => {
      console.error('[MQTT PROCESS]', error.message);
    });

  return messageQueue;
}

// =====================================================
// CONNECTIVITY SNAPSHOT
// =====================================================

function getConnectivity() {
  const now = Date.now();

  const brokerConnected = Boolean(client?.connected);

  const gatewayConnected =
    brokerConnected &&
    gatewayOnline &&
    lastGatewayAt > 0 &&
    now - lastGatewayAt <= env.heartbeatTimeoutMs;

  const espnowConnected =
    gatewayConnected &&
    reportedWifi &&
    reportedEspnow;

  const stateFresh =
    espnowConnected &&
    lastStateAt > 0 &&
    now - lastStateAt <= env.stateTimeoutMs;

  const telemetryFresh =
    espnowConnected &&
    lastTelemetryAt > 0 &&
    now - lastTelemetryAt <= env.telemetryTimeoutMs;

  return {
    backend_online: true,
    broker_connected: brokerConnected,

    local_mqtt_connected: gatewayConnected,

    gateway_online: gatewayConnected,
    wifi_connected: gatewayConnected && reportedWifi,
    espnow_connected: espnowConnected,

    data_stale: !stateFresh,
    telemetry_stale: !telemetryFresh,

    ready_for_commands: stateFresh,
  };
}

function getGatewayMqttStatus() {
  return getConnectivity().local_mqtt_connected;
}

function isGatewayReady() {
  return getConnectivity().ready_for_commands;
}

function emitState(state) {
  if (ioRef && state) {
    ioRef.emit('state:update', state);
  }
}

function resetLink() {
  gatewayOnline = false;
  reportedWifi = false;
  reportedEspnow = false;

  lastGatewayAt = 0;
  lastStateAt = 0;
  lastTelemetryAt = 0;
}

// =====================================================
// SYNCHRONIZE CONNECTIVITY WITH DATABASE
// =====================================================

async function syncConnectivity(force = false, extra = {}) {
  const c = getConnectivity();

  const signature = JSON.stringify(c);

  if (
    !force &&
    signature === previousConnectivity &&
    !Object.keys(extra).length
  ) {
    return;
  }

  const changed = signature !== previousConnectivity;

  const state = await telemetryService.patchState({
    ...extra,

    gateway_online: c.gateway_online,
    wifi_connected: c.wifi_connected,
    espnow_connected: c.espnow_connected,

    data_stale: c.data_stale,
    telemetry_stale: c.telemetry_stale,

    system_status: !c.gateway_online
      ? 'OFFLINE'
      : c.data_stale
        ? 'DEGRADED'
        : 'ONLINE',
  });

  previousConnectivity = signature;

  if (ioRef && changed) {
    ioRef.emit('connectivity:update', c);
    emitState(state);
  }

  if (!c.ready_for_commands && commandManager.pending.size) {
    await commandManager.failPendingOnDisconnect();
  }
}

// =====================================================
// MQTT COMMAND PUBLISHER
// =====================================================

function publishToGateway(topic, data) {
  // Configuration and RFID sync will be integrated later.
  if (topic !== TOPICS.COMMAND) {
    return false;
  }

  if (!client?.connected || !isGatewayReady()) {
    return false;
  }

  if (
    !isObject(data) ||
    !Number.isFinite(data.expires_at) ||
    Date.now() >= data.expires_at
  ) {
    return false;
  }

  try {
    // No retained commands.
    // QoS 0 avoids automatic command replay by MQTT.
    // Reliability is handled by SmartProto and ACK/NACK.
    client.publish(
      topic,
      JSON.stringify(data),
      {
        qos: 0,
        retain: false,
      },
      error => {
        if (error) {
          console.error('[MQTT PUBLISH]', error.message);
        }
      }
    );

    return true;

  } catch (error) {
    console.error('[MQTT SEND]', error.message);

    return false;
  }
}

// =====================================================
// STATUS
// =====================================================

async function handleStatus(data) {
  const status = normalizeStatus(data);

  if (!status) {
    console.warn('[MQTT] Invalid status');
    return;
  }

  const wasLinked =
    gatewayOnline && reportedEspnow;

  const heartbeatExpired =
    !lastGatewayAt ||
    Date.now() - lastGatewayAt > env.heartbeatTimeoutMs;

  gatewayOnline = status.gateway_online;
  reportedWifi = status.wifi_connected;
  reportedEspnow = status.espnow_connected;

  lastGatewayAt = Date.now();

  if (
    heartbeatExpired ||
    !gatewayOnline ||
    !reportedEspnow ||
    !wasLinked
  ) {
    lastStateAt = 0;
    lastTelemetryAt = 0;
  }

  await syncConnectivity(true, {
    last_gateway_at: new Date(lastGatewayAt).toISOString(),
  });
}

// =====================================================
// STATE
// =====================================================

async function handleState(data) {
  if (!getConnectivity().espnow_connected) return;

  if (
    normalizeBool(data.has_state) === false ||
    data.data_stale === true
  ) {
    lastStateAt = 0;

    await syncConnectivity(true);
    return;
  }

  const patch = normalizeState(data);

  // Hardware Gateway must send a complete actuator snapshot.
  if (!isFullState(patch)) {
    console.warn('[MQTT] Incomplete state snapshot');
    return;
  }

  const receivedAt = Date.now();

  const state = await telemetryService.patchState({
    ...patch,
    data_origin: env.mode,
    last_state_at: new Date(receivedAt).toISOString(),
  });

  lastStateAt = receivedAt;

  emitState(state);

  if (data.schedules !== undefined) {
    const changed = scheduleService.setReported(
      normalizeSchedules({
        ...data.schedules,
        light_mode: data.light_mode,
      })
    );

    for (const schedule of changed) {
      ioRef?.emit('schedule:update', schedule);
    }
  }

  // Chỉ ghi DB khi trạng thái kết nối thật sự đổi (giảm 1 lần UPDATE mỗi gói).
  await syncConnectivity();
}

// =====================================================
// TELEMETRY
// =====================================================

async function handleTelemetry(data) {
  if (!getConnectivity().espnow_connected) return;

  const telemetry = normalizeTelemetry(data);

  if (Object.keys(telemetry).length === 0) {
    console.warn('[MQTT] Empty telemetry');
    return;
  }

  const state =
    await telemetryService.recordTelemetry(telemetry);

  lastTelemetryAt = Date.now();

  emitState(state);

  await syncConnectivity();
}

// =====================================================
// EVENT
// =====================================================

async function handleEvent(data) {
  if (!getConnectivity().espnow_connected) return;

  const event = normalizeEvent(data);

  if (!event) return;

  const eventId =
    typeof data.event_id === 'string'
      ? data.event_id
      : null;

  if (eventId && seenEvents.has(eventId)) {
    return;
  }

  const saved = await securityService.createEvent(event);

  if (eventId) {
    seenEvents.add(eventId);

    if (seenEvents.size > 512) {
      seenEvents.delete(seenEvents.values().next().value);
    }
  }

  // Events do not override physical state.
  if (ioRef) {
    ioRef.emit('event:new', saved);
  }
}

// =====================================================
// ACK / NACK
// =====================================================

async function handleAck(data) {
  if (!getConnectivity().espnow_connected) return;

  const ack = normalizeAck(data);

  if (!ack) {
    console.warn('[MQTT] Invalid ACK');
    return;
  }

  await commandManager.resolve(ack);
}

// =====================================================
// MESSAGE HANDLER
// =====================================================

async function handleMessage(topic, raw, packet) {
  // Ignore retained data from previous sessions.
  if (packet?.retain) return;

  if (raw.length > 16384) {
    console.warn('[MQTT] Payload too large');
    return;
  }

  let data;

  try {
    data = JSON.parse(raw.toString());

  } catch {
    console.warn('[MQTT] Invalid JSON:', topic);
    return;
  }

  if (!isObject(data)) return;

  switch (topic) {
    case TOPICS.STATUS:
      await handleStatus(data);
      break;

    case TOPICS.STATE:
      await handleState(data);
      break;

    case TOPICS.TELEMETRY:
      await handleTelemetry(data);
      break;

    case TOPICS.EVENT:
      await handleEvent(data);
      break;

    case TOPICS.ACK:
      await handleAck(data);
      break;
  }
}

// =====================================================
// START MQTT SERVICE
// =====================================================

function initGatewayMqtt({ io } = {}) {
  if (client) return client;

  ioRef = io || null;

  client = mqtt.connect(env.localMqttUrl, {
    clientId: `smartliving-backend-${Date.now()}`,

    username: env.localMqttUsername,
    password: env.localMqttPassword,

    clean: true,

    queueQoSZero: false,
    reconnectPeriod: env.mqttReconnectMs,

    connectTimeout: 10000,

    keepalive: 15,
  });

  client.on('connect', () => {
    enqueue(async () => {
      resetLink();

      await syncConnectivity(true);

      console.log('[MQTT] Broker connected');

      client.subscribe([
        TOPICS.STATUS,
        TOPICS.STATE,
        TOPICS.TELEMETRY,
        TOPICS.EVENT,
        TOPICS.ACK,
      ], { qos: 1 }, error => {
        if (error) {
          console.error('[MQTT SUBSCRIBE]', error.message);
        }
      });
    });
  });

  client.on('message', (topic, raw, packet) => {
    enqueue(async () => {
      if (!client?.connected) return;

      await handleMessage(topic, raw, packet);
    });
  });

  for (const name of ['offline', 'close']) {
    client.on(name, () => {
      enqueue(async () => {
        resetLink();

        console.warn('[MQTT] Broker disconnected');

        await syncConnectivity(true);
      });
    });
  }

  client.on('error', error => {
    console.error('[MQTT ERROR]', error.message);
  });

  watchdog = setInterval(() => {
    enqueue(async () => {
      await syncConnectivity();
    });
  }, 1000);

  return client;
}

function stopGatewayMqtt() {
  if (watchdog) {
    clearInterval(watchdog);
    watchdog = null;
  }

  if (client) {
    client.end(true);
    client = null;
  }

  resetLink();
}

module.exports = {
  initGatewayMqtt,
  stopGatewayMqtt,

  publishToGateway,

  getGatewayMqttStatus,
  getConnectivity,
  isGatewayReady,
};
