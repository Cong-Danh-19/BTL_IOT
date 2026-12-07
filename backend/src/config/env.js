module.exports = {
  port: parseInt(process.env.PORT || '4000', 10),
  databaseUrl: process.env.DATABASE_URL,
  localMqttUrl: process.env.LOCAL_MQTT_URL || 'mqtt://mosquitto:1883',
  commandTimeoutMs: parseInt(process.env.COMMAND_TIMEOUT_MS || '5000', 10),
  doorRemotePin: (process.env.DOOR_REMOTE_PIN || '').trim(),
  simulatorEnabled: String(process.env.SIMULATOR_ENABLED || 'true').toLowerCase() === 'true',
  coreIot: {
    enabled: String(process.env.COREIOT_ENABLED || 'true').toLowerCase() === 'true',
    host: process.env.COREIOT_HOST || 'app.coreiot.io',
    port: process.env.COREIOT_PORT || '1883',
    accessToken: (process.env.COREIOT_ACCESS_TOKEN || '').trim(),
    gatewayName: (process.env.COREIOT_GATEWAY_NAME || 'SmartLiving_Gateway_N16R8').trim(),
    childDevices: {
      door: (process.env.COREIOT_CHILD_DOOR || 'SmartLiving_Door_Security').trim(),
      light: (process.env.COREIOT_CHILD_LIGHT || 'SmartLiving_Lighting').trim(),
      garden: (process.env.COREIOT_CHILD_GARDEN || 'SmartLiving_Garden').trim(),
      feeder: (process.env.COREIOT_CHILD_FEEDER || 'SmartLiving_Fish_Feeder').trim(),
    },
  },
};
