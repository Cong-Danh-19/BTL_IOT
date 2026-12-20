const mqtt = require('mqtt');

const env = require('../../config/env');

const telemetryService =
  require('../telemetry/telemetry.service');

const commandManager =
  require('../command/command.manager');

const gateway =
  require('../gateway/n16r8.mqtt');

const scheduleService =
  require('../schedule/schedule.service');

const pool = require('../../db/pool');

const protocol =
  require('./coreiot.protocol');

const {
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
} = protocol;

// ======================================================
// CONSTANTS
// ======================================================

const SYNC_INTERVAL_MS = 3000;

const MAX_RPC_BYTES = 8192;

const RPC_CACHE_TTL_MS = 10 * 60 * 1000;

const MAX_RPC_CACHE = 4096;

// ======================================================
// RUNTIME
// ======================================================

let client = null;
let socketIO = null;
let syncTimer = null;
let syncing = false;
let cloudReady = false;

let childrenConnected = false;

let cloudStateQueue = Promise.resolve();

let eventCursor = '0';
let lastSampleKey = null;
let lastSecurityKey = null;

const rpcCache = new Map();

// ======================================================
// MQTT PUBLISH
// ======================================================

function publish(topic, data) {
  if (!client?.connected) {
    return false;
  }

  try {
    client.publish(
      topic,
      JSON.stringify(data),
      {
        qos: 1,
        retain: false,
      }
    );

    return true;

  } catch (error) {
    console.error(
      '[COREIOT] Publish error:',
      error.message
    );

    return false;
  }
}

// ======================================================
// CLOUD CONNECTION FLAG
// ======================================================

function updateCloudConnection(connected) {
  cloudStateQueue = cloudStateQueue
    .catch(() => {})
    .then(async () => {
      const state =
        await telemetryService.patchState({
          coreiot_connected: connected,
        });

      socketIO?.emit('state:update', state);
    })
    .catch((error) => {
      console.error(
        '[COREIOT] State update failed:',
        error.message
      );
    });

  return cloudStateQueue;
}

// ======================================================
// CHILD DEVICE CONNECTION MANAGEMENT
// ======================================================

function syncChildren(online) {
  if (!client?.connected) return false;

  if (online === childrenConnected) {
    return true;
  }

  for (const spec of getChildDeviceSpecs()) {
    const sent = online
      ? publish(TOPICS.GATEWAY_CONNECT, spec)
      : publish(TOPICS.GATEWAY_DISCONNECT, {
          device: spec.device,
        });

    if (!sent) return false;
  }

  childrenConnected = online;
  lastSecurityKey = null;
  lastSampleKey = null;

  console.log(
    `[COREIOT] Child devices: ${
      online ? 'CONNECTED' : 'DISCONNECTED'
    }`
  );

  return true;
}

// ======================================================
// HARDWARE AVAILABILITY
// ======================================================

function hardwareAvailable(connectivity) {
  return (
    env.mode === 'HARDWARE' &&
    connectivity.gateway_online === true &&
    connectivity.espnow_connected === true &&
    connectivity.data_stale === false
  );
}

// ======================================================
// COMMAND ATTRIBUTES
// ======================================================

const ACTION_OWNER = {
  SET_LIGHT: 'light',
  TOGGLE_LIGHT: 'light',
  SET_LIGHT_MODE: 'light',

  WATER_NOW: 'garden',
  PUMP_STOP: 'garden',

  SET_FEEDER_MODE: 'feeder',
  FEED_NOW: 'feeder',

  UNLOCK_DOOR: 'door',
  CLOSE_DOOR: 'door',
  CLEAR_ALERT: 'door',
};

const SCHEDULE_OWNER = {
  light: 'light',
  watering: 'garden',
  feeder: 'feeder',
};

// Cập nhật trạng thái lên cloud ngay sau lệnh, không chờ chu kỳ 3 s,
// để công tắc trên dashboard không bị nhảy ngược.
const RESYNC_DELAY_MS = 400;

function buildCommandAttributes(command) {
  return cleanValues({
    last_command_id: command.command_id,
    last_command_action: command.action,
    last_command_source: command.source,
    last_command_result: command.result,
    last_command_reason: command.reason,
    last_command_latency_ms: command.latency_ms,
    last_command_at:
      command.resolved_at ||
      command.created_at,

    last_event_time:
      command.resolved_at ||
      command.created_at,
  });
}

// ======================================================
// COMMAND RESULT SYNC
// ======================================================

async function pushToCoreIot(
  state,
  lastCommand = null
) {
  if (
    env.mode !== 'HARDWARE' ||
    !cloudReady ||
    !client?.connected
  ) {
    return false;
  }

  if (lastCommand?.command_id) {
    const attributes =
      buildCommandAttributes(lastCommand);

    publish(
      TOPICS.DEVICE_ATTRIBUTES,
      attributes
    );

    const owner =
      ACTION_OWNER[lastCommand.action] ||
      SCHEDULE_OWNER[lastCommand.payload?.device];

    if (owner && childrenConnected) {
      const device =
        getChildDevices()[owner];

      publish(
        TOPICS.GATEWAY_ATTRIBUTES,
        {
          [device]: attributes,
        }
      );
    }
  }

  setTimeout(syncSnapshot, RESYNC_DELAY_MS);

  // State thật được đọc trong syncSnapshot().
  // Không suy ra trạng thái thiết bị từ ACK.
  return true;
}

// ======================================================
// EVENT SYNCHRONIZATION
// ======================================================

async function initializeEventCursor() {
  const result = await pool.query(`
    SELECT COALESCE(MAX(id), 0)::text AS cursor
    FROM event_logs
  `);

  eventCursor =
    result.rows[0]?.cursor || '0';
}

async function syncEvents() {
  if (
    !childrenConnected ||
    !client?.connected
  ) {
    return;
  }

  const result = await pool.query(
    `
      SELECT
        id,
        event_type,
        severity,
        created_at
      FROM event_logs
      WHERE id > $1
        AND metadata->>'data_origin' = $2
      ORDER BY id ASC
      LIMIT 100
    `,
    [eventCursor, env.mode]
  );

  const doorDevice =
    getChildDevices().door;

  const acceptedEvents = new Set([
    'RFID_PASS',
    'RFID_FAIL',
    'DOOR_OPEN',
    'DOOR_CLOSE',
    'VISITOR',
    'VISITOR_DETECTED',
    'LOCKOUT',
  ]);

  for (const event of result.rows) {
    if (acceptedEvents.has(event.event_type)) {
      const timestamp =
        new Date(event.created_at).getTime();

      const sent = publish(
        TOPICS.GATEWAY_TELEMETRY,
        {
          [doorDevice]: [
            {
              ts: Number.isFinite(timestamp)
                ? timestamp
                : Date.now(),

              values: {
                security_event: event.event_type,
                security_severity: event.severity,
                security_event_id: String(event.id),
              },
            },
          ],
        }
      );

      if (!sent) break;
    }

    eventCursor = String(event.id);
  }
}

// ======================================================
// SNAPSHOT SYNCHRONIZATION
// ======================================================

async function syncSnapshot() {
  if (
    syncing ||
    !cloudReady ||
    !client?.connected
  ) {
    return;
  }

  syncing = true;

  try {
    const state =
      await telemetryService.getCurrentState();

    const connectivity =
      gateway.getConnectivity();

    const online =
      hardwareAvailable(connectivity);

    const attributes = cleanValues({
      gateway_name: env.coreIot.gatewayName,

      gateway_role:
        'SMARTLIVING_BACKEND_GATEWAY',

      data_origin: env.mode,

      gateway_online:
        connectivity.gateway_online === true,

      wifi_connected:
        connectivity.wifi_connected === true,

      espnow_connected:
        connectivity.espnow_connected === true,

      data_stale:
        connectivity.data_stale !== false,

      telemetry_stale:
        connectivity.telemetry_stale !== false,

      state_valid: online,

      ready_for_commands:
        online &&
        connectivity.ready_for_commands === true,

      remote_door_open: true,

      keypad_enabled: false,

      light_schedule_config_supported:
        scheduleService.getReported() !== null,

      system_status: online
        ? state.system_status
        : 'OFFLINE_OR_STALE',

      last_state_at: state.last_state_at,
      last_telemetry_at: state.last_telemetry_at,
    });

    publish(
      TOPICS.DEVICE_ATTRIBUTES,
      attributes
    );

    publish(
      TOPICS.DEVICE_TELEMETRY,
      {
        gateway_online:
          attributes.gateway_online,

        espnow_connected:
          attributes.espnow_connected,

        data_stale:
          attributes.data_stale,

        telemetry_stale:
          attributes.telemetry_stale,

        state_valid: online,
      }
    );

    if (!online) {
      if (childrenConnected) {
        const invalidAttributes = {};

        for (const spec of getChildDeviceSpecs()) {
          invalidAttributes[spec.device] = {
            state_valid: false,
            data_stale: true,
            ready_for_commands: false,
            telemetry_stale: true,
          };
        }

        publish(
          TOPICS.GATEWAY_ATTRIBUTES,
          invalidAttributes
        );
      }

      syncChildren(false);

      lastSampleKey = null;

      return;
    }

    if (!syncChildren(true)) return;

    const child = getChildDevices();

    const deviceData =
      buildDeviceData(
        state,
        connectivity,
        scheduleService.getReported()
      );

    // Bảng công tắc tổng hợp đọc thuộc tính của Gateway.
    publish(
      TOPICS.DEVICE_ATTRIBUTES,
      cleanValues({
        light_on: deviceData.light.light_on,
        pump_on: deviceData.garden.pump_on,
        feeder_auto: deviceData.feeder.feeder_auto,
      })
    );

    const gatewayAttributes = {};
    const gatewayTelemetry = {};

    const sensorFields = new Set([
      'temperature_c',
      'humidity_c',
      'distance_cm',
    ]);

    // Tránh lưu lại cùng một mẫu telemetry với timestamp mới.
    const sampleKey =
      String(state.last_telemetry_at || '');

    const newSample =
      connectivity.telemetry_stale === false &&
      sampleKey !== '' &&
      sampleKey !== lastSampleKey;

    const sampleTimestamp =
      new Date(state.last_telemetry_at).getTime();

    for (const [key, values] of
      Object.entries(deviceData)) {

      const deviceName = child[key];

      const deviceAttributes = {};
      const deviceTelemetry = {};

      for (const [field, value] of
        Object.entries(values)) {

        if (sensorFields.has(field)) {
          if (newSample) {
            deviceTelemetry[field] = value;
          }
        } else {
          deviceAttributes[field] = value;
        }
      }

      const validity = {};

      if (key === 'garden') {
        for (const field of [
          'temperature_c',
          'humidity_c',
        ]) {
          validity[`${field}_valid`] =
            Object.hasOwn(values, field) &&
            connectivity.telemetry_stale === false;
        }
      }

      if (key === 'door') {
        validity.distance_cm_valid =
          Object.hasOwn(values, 'distance_cm') &&
          connectivity.telemetry_stale === false;
      }

      gatewayAttributes[deviceName] = {
        ...deviceAttributes,
        ...validity,

        data_origin: 'HARDWARE',

        state_valid: true,
        data_stale: false,

        telemetry_stale:
          connectivity.telemetry_stale !== false,

        ready_for_commands:
          connectivity.ready_for_commands === true,

        espnow_connected: true,

        last_state_at:
          state.last_state_at || '',

        last_telemetry_at:
          state.last_telemetry_at || '',
      };

      if (
        newSample &&
        Number.isFinite(sampleTimestamp) &&
        Object.keys(deviceTelemetry).length
      ) {
        gatewayTelemetry[deviceName] = [
          {
            ts: sampleTimestamp,
            values: deviceTelemetry,
          },
        ];
      }
    }

    publish(
      TOPICS.GATEWAY_ATTRIBUTES,
      gatewayAttributes
    );

    if (Object.keys(gatewayTelemetry).length) {
      const sent = publish(
        TOPICS.GATEWAY_TELEMETRY,
        gatewayTelemetry
      );

      if (sent) {
        lastSampleKey = sampleKey;
      }
    }

    // Widget "Cảm biến an ninh": chỉ gửi khi trạng thái đổi.
    const security = cleanValues({
      door: deviceData.door.door_open,
      motion: deviceData.door.visitor_detected,
    });

    const securityKey = JSON.stringify(security);

    if (
      Object.keys(security).length &&
      securityKey !== lastSecurityKey &&
      publish(TOPICS.GATEWAY_TELEMETRY, {
        [child.door]: [
          { ts: Date.now(), values: security },
        ],
      })
    ) {
      lastSecurityKey = securityKey;
    }

    await syncEvents();

  } catch (error) {
    console.error(
      '[COREIOT] Snapshot sync failed:',
      error.message
    );

    publish(TOPICS.DEVICE_ATTRIBUTES, {
      state_valid: false,
      data_stale: true,
      ready_for_commands: false,
    });

    syncChildren(false);

  } finally {
    syncing = false;
  }
}

// ======================================================
// RPC DUPLICATE CACHE
// ======================================================

function cleanupRpcCache() {
  const now = Date.now();

  for (const [key, entry] of rpcCache) {
    if (
      entry.result !== undefined &&
      now - entry.createdAt > RPC_CACHE_TTL_MS
    ) {
      rpcCache.delete(key);
    }
  }
}

function normalizeRpc(packetTopic, data) {
  if (!isObject(data)) return null;

  if (packetTopic === TOPICS.GATEWAY_RPC) {
    if (
      !isObject(data.data) ||
      typeof data.data.method !== 'string'
    ) {
      // Bỏ qua RPC response do chính bridge phát.
      return null;
    }

    const id = data.id ?? data.data.id;

    const target =
      getDeviceKey(data.device);

    if (!target || id == null) {
      return null;
    }

    return {
      key: `child:${data.device}:${id}`,
      id,
      target,
      method: data.data.method,
      params: data.data.params,

      reply: (result) =>
        publish(TOPICS.GATEWAY_RPC, {
          device: data.device,
          id,
          data: result,
        }),
    };
  }

  if (
    packetTopic.startsWith(
      TOPICS.DEVICE_RPC_PREFIX
    )
  ) {
    const id =
      packetTopic.split('/').pop();

    if (
      !/^[0-9]+$/.test(id) ||
      typeof data.method !== 'string'
    ) {
      return null;
    }

    return {
      key: `gateway:${id}`,
      id,
      target: 'gateway',
      method: data.method,
      params: data.params,

      reply: (result) =>
        publish(
          `${TOPICS.DEVICE_RPC_RESPONSE}${id}`,
          result
        ),
    };
  }

  return null;
}

// ======================================================
// RPC HANDLER
// ======================================================

async function handleRpc(rpc) {
  cleanupRpcCache();

  const previous = rpcCache.get(rpc.key);

  if (previous) {
    if (previous.result !== undefined) {
      rpc.reply(previous.result);
    }

    // Không dispatch lại request đang PENDING.
    return;
  }

  if (rpcCache.size >= MAX_RPC_CACHE) {
    rpc.reply({
      result: 'NACK',
      reason: 'RPC_CACHE_FULL',
    });

    return;
  }

  const entry = {
    createdAt: Date.now(),
    result: undefined,
    timer: null,
  };

  rpcCache.set(rpc.key, entry);

  const finish = (response) => {
    if (entry.result !== undefined) {
      return;
    }

    clearTimeout(entry.timer);

    entry.result = response;

    // Không log params vì có thể chứa PIN.
    if (
      response &&
      ['NACK', 'TIMEOUT'].includes(response.result)
    ) {
      console.warn(
        `[COREIOT] RPC ${rpc.method} (${rpc.target}): ` +
        `${response.result} ${response.reason}`
      );
    }

    rpc.reply(response);
  };

  entry.timer = setTimeout(() => {
    finish({
      result: 'TIMEOUT',
      reason: 'COMMAND_RESULT_UNCONFIRMED',
    });
  }, Number(env.commandTimeoutMs || 5000) + 5000);

  try {
    const connectivity =
      gateway.getConnectivity();

    if (!hardwareAvailable(connectivity)) {
      finish({
        result: 'NACK',
        reason: 'HARDWARE_OFFLINE_OR_STALE',
      });

      return;
    }

    if (isGetter(rpc.method)) {
      const state =
        await telemetryService.getCurrentState();

      if (!hardwareAvailable(
        gateway.getConnectivity()
      )) {
        finish({
          result: 'NACK',
          reason: 'HARDWARE_OFFLINE_OR_STALE',
        });

        return;
      }

      finish(
        readGetter(
          rpc.method,
          rpc.target,
          state
        )
      );

      return;
    }

    const { action, payload } = mapRpc(
      rpc.method,
      rpc.params,
      rpc.target
    );

    if (
      gateway.getConnectivity()
        .ready_for_commands !== true
    ) {
      finish({
        result: 'NACK',
        reason: 'GATEWAY_NOT_READY',
      });

      return;
    }

    // Không tạo thêm đường điều khiển khác.
    // Mọi RPC đi qua Command Manager của Cụm 1.

    const command =
      await commandManager.dispatch({
        source: 'CORE_IOT',
        action,
        payload,

        resolveRpc: (response) => {
          finish(response);
        },
      });

    if (
      ['ACK', 'NACK', 'TIMEOUT']
        .includes(command?.result)
    ) {
      finish({
        result: command.result,
        command_id: command.command_id,
        reason: command.reason,
        latency_ms: command.latency_ms,
      });
    }

  } catch (error) {
    finish({
      result: 'NACK',
      reason:
        error.message || 'RPC_FAILED',
    });
  }
}

// ======================================================
// INITIALIZE CLOUD MQTT
// ======================================================

async function initCoreIotBridge({
  io,
} = {}) {
  if (client) return true;

  socketIO = io || null;

  const {
    enabled,
    host,
    port,
    accessToken,
  } = env.coreIot;

  if (
    env.mode !== 'HARDWARE' ||
    !enabled ||
    !accessToken ||
    accessToken.startsWith('PASTE_')
  ) {
    console.log(
      '[COREIOT] Disabled or not configured.'
    );

    await updateCloudConnection(false);

    return false;
  }

  const names =
    Object.values(getChildDevices());

  if (
    names.some((name) => !name) ||
    new Set(names).size !== names.length
  ) {
    throw new Error(
      'Invalid or duplicate CoreIoT child names'
    );
  }

  await initializeEventCursor();

  const transport =
    process.env.COREIOT_MQTT_PROTOCOL ||
    'mqtts';

  if (!['mqtt', 'mqtts'].includes(transport)) {
    throw new Error(
      'Invalid COREIOT_MQTT_PROTOCOL'
    );
  }

  if (
    transport === 'mqtt' &&
    process.env.COREIOT_ALLOW_INSECURE !== 'true'
  ) {
    throw new Error(
      'Unencrypted cloud MQTT is disabled'
    );
  }

  const brokerUrl =
    `${transport}://${host}:${port}`;

  client = mqtt.connect(brokerUrl, {
    username: accessToken,

    clientId:
      'smartliving-backend-gateway',

    clean: true,
    keepalive: 30,

    reconnectPeriod: 5000,
    connectTimeout: 10000,

    rejectUnauthorized: true,
    queueQoSZero: false,
    resubscribe: false,
  });

  client.on('connect', () => {
    cloudReady = false;
    childrenConnected = false;
    lastSampleKey = null;

    clearInterval(syncTimer);

    updateCloudConnection(false);

    client.subscribe(
      [
        TOPICS.GATEWAY_RPC,
        TOPICS.DEVICE_RPC_REQUEST,
      ],
      { qos: 1 },

      async (error, granted) => {
        if (
          error ||
          !client?.connected ||
          !granted ||
          granted.length !== 2 ||
          granted.some((item) => item.qos === 128)
        ) {
          console.error(
            '[COREIOT] RPC subscription failed'
          );

          await updateCloudConnection(false);
          return;
        }

        cloudReady = true;

        await updateCloudConnection(true);

        console.log(
          '[COREIOT] Cloud gateway ready'
        );

        syncSnapshot();

        syncTimer = setInterval(
          syncSnapshot,
          SYNC_INTERVAL_MS
        );
      }
    );
  });

  client.on('message', (topic, buffer, packet) => {
    if (
      !cloudReady ||
      packet?.retain ||
      buffer.length > MAX_RPC_BYTES
    ) {
      return;
    }

    try {
      const data = JSON.parse(
        buffer.toString('utf8')
      );

      const rpc = normalizeRpc(topic, data);

      if (rpc) {
        handleRpc(rpc)
          .catch((error) => {
            console.error(
              '[COREIOT] RPC handler failed:',
              error.message
            );
          });
      }

    } catch {
      console.warn(
        '[COREIOT] Invalid RPC JSON'
      );
    }
  });

  function onDisconnected() {
    cloudReady = false;
    childrenConnected = false;
    lastSampleKey = null;

    clearInterval(syncTimer);
    syncTimer = null;

    updateCloudConnection(false);
  }

  client.on('close', onDisconnected);
  client.on('offline', onDisconnected);

  client.on('error', (error) => {
    console.error(
      '[COREIOT] MQTT error:',
      error.message
    );
  });

  return true;
}

// ======================================================
// STOP CLOUD BRIDGE
// ======================================================

async function stopCoreIotBridge() {
  clearInterval(syncTimer);
  syncTimer = null;

  for (const entry of rpcCache.values()) {
    clearTimeout(entry.timer);
  }

  rpcCache.clear();

  if (client?.connected) {
    syncChildren(false);
  }

  cloudReady = false;

  if (client) {
    const current = client;
    client = null;

    await new Promise((resolve) => {
      current.end(false, {}, resolve);
    });
  }

  childrenConnected = false;

  await updateCloudConnection(false);
}

function getCoreIotStatus() {
  return {
    enabled:
      env.coreIot.enabled &&
      env.mode === 'HARDWARE',

    connected:
      cloudReady &&
      client?.connected === true,

    childrenConnected,
  };
}

module.exports = {
  initCoreIotBridge,
  stopCoreIotBridge,
  getCoreIotStatus,
  pushToCoreIot,
  getChildDevices,
};
