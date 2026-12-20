
const mode = String(
  process.env.IOT_MODE || 'HARDWARE'
).trim().toUpperCase();

if (!['HARDWARE', 'SIMULATION'].includes(mode)) {
  throw new Error('IOT_MODE must be HARDWARE or SIMULATION');
}

function readInt(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);

  return Number.isInteger(value) &&
    value >= min &&
    value <= max
    ? value
    : fallback;
}

function readBool(name, fallback = false) {
  const value = process.env[name];

  if (value === undefined) return fallback;

  return String(value).toLowerCase() === 'true';
}

const hardwareMode = mode === 'HARDWARE';

module.exports = {
  port: readInt('PORT', 4000, 1, 65535),

  databaseUrl: process.env.DATABASE_URL,

  // =====================================================
  // SYSTEM MODE
  // =====================================================

  mode,
  hardwareMode,

  simulatorEnabled:
    !hardwareMode &&
    readBool('SIMULATOR_ENABLED', true),

  // =====================================================
  // LOCAL MQTT
  // =====================================================

  localMqttUrl:
    process.env.LOCAL_MQTT_URL ||
    'mqtt://mosquitto:1883',

  localMqttUsername:
    process.env.LOCAL_MQTT_USERNAME || undefined,

  localMqttPassword:
    process.env.LOCAL_MQTT_PASSWORD || undefined,

  mqttPrefix: hardwareMode
    ? 'smartliving/n16r8'
    : 'smartliving/simulator',

  mqttReconnectMs: 2000,

  heartbeatTimeoutMs:
    readInt('HEARTBEAT_TIMEOUT_MS', 10000, 3000, 60000),

  stateTimeoutMs:
    readInt('STATE_TIMEOUT_MS', 10000, 3000, 60000),

  telemetryTimeoutMs:
    readInt('TELEMETRY_TIMEOUT_MS', 30000, 5000, 120000),

  commandTimeoutMs:
    readInt('COMMAND_TIMEOUT_MS', 5000, 1000, 30000),

  maxPendingCommands: 16,

  // Remote unlock is disabled in current YoloUNO firmware.
  remoteDoorEnabled: false,

  // Retained for compatibility with existing modules.
  doorRemotePin: '',

  // =====================================================
  // CORE IoT
  // Bridge integration is completed in Cluster 4.
  // =====================================================

  coreIot: {
    enabled:
      hardwareMode &&
      readBool('COREIOT_ENABLED', true),

    host:
      process.env.COREIOT_HOST || 'app.coreiot.io',

    port:
      process.env.COREIOT_PORT || '1883',

    accessToken:
      String(process.env.COREIOT_ACCESS_TOKEN || '').trim(),

    gatewayName:
      process.env.COREIOT_GATEWAY_NAME ||
      'SmartLiving_Gateway_N16R8',

    childDevices: {
      door:
        process.env.COREIOT_CHILD_DOOR ||
        'SmartLiving_Door_Security',

      light:
        process.env.COREIOT_CHILD_LIGHT ||
        'SmartLiving_Lighting',

      garden:
        process.env.COREIOT_CHILD_GARDEN ||
        'SmartLiving_Garden',

      feeder:
        process.env.COREIOT_CHILD_FEEDER ||
        'SmartLiving_Fish_Feeder',
    },
  },
};
