const mqtt = require('mqtt');
const env = require('../../config/env');
const telemetryService = require('../telemetry/telemetry.service');
const commandManager = require('../command/command.manager');
const securityService = require('../security/security.service');

let client = null;
let gatewayMqttConnected = false;

function setGatewayMqttStatus(connected, io) {
  if (gatewayMqttConnected === connected) return;
  gatewayMqttConnected = connected;
  if (io) io.emit('connectivity:update', { local_mqtt_connected: connected });
}

function getGatewayMqttStatus() {
  return Boolean(client?.connected && gatewayMqttConnected);
}

function publishToGateway(topic, data) {
  if (!client || !client.connected) return false;
  client.publish(topic, JSON.stringify(data), { qos: 1 });
  return true;
}

function initGatewayMqtt({ io, coreiotSync, coreiotEventSync }) {
  client = mqtt.connect(env.localMqttUrl, {
    clientId: `smartliving-gw-bridge-${Date.now()}`,
    reconnectPeriod: 2000,
  });

  client.on('connect', () => {
    setGatewayMqttStatus(true, io);
    console.log('[Gateway MQTT] Connected:', env.localMqttUrl);
    client.subscribe([
      'smartliving/n16r8/telemetry',
      'smartliving/n16r8/state',
      'smartliving/n16r8/ack',
      'smartliving/n16r8/event',
      'smartliving/n16r8/status',
    ]);
  });

  for (const event of ['offline', 'close']) {
    client.on(event, () => setGatewayMqttStatus(false, io));
  }

  client.on('error', (err) => {
    console.error('[Gateway MQTT] Error:', err.message);
  });

  client.on('message', async (topic, rawBuf) => {
    try {
      const data = JSON.parse(rawBuf.toString());

      if (topic === 'smartliving/n16r8/telemetry') {
        const state = await telemetryService.recordTelemetry({
          soil_raw: Number(data.soil_raw ?? 2450),
          soil_percent: Number(data.soil_percent ?? 42),
          distance_cm: Number(data.distance_cm ?? 120),
          temperature_c: Number(data.temperature_c ?? 29.5),
          humidity_c: Number(data.humidity_c ?? 68.0),
        });
        if (io) io.emit('state:update', state);
        if (coreiotSync) Promise.resolve(coreiotSync(state, null)).catch((e) => console.error('[Gateway -> CORE IoT]', e.message));
      } else if (topic === 'smartliving/n16r8/state') {
        const cleanData = { ...data };
        // Chặn gói state định kỳ ghi đè ngược door_state = OPEN khi backend đã đóng cửa
        if (cleanData.door_state === 'OPEN' && !commandManager.doorCloseTimer) {
          delete cleanData.door_state;
        }
        const state = await telemetryService.patchState(cleanData);
        if (io) io.emit('state:update', state);
        if (coreiotSync) Promise.resolve(coreiotSync(state, null)).catch((e) => console.error('[Gateway -> CORE IoT]', e.message));
      } else if (topic === 'smartliving/n16r8/ack') {
        await commandManager.resolve({
          command_id: data.command_id,
          result: data.result,
          reason: data.reason,
          actual_state: data.actual_state,
        });
      } else if (topic === 'smartliving/n16r8/event') {
        const ev = await securityService.createEvent({
          event_type: data.event_type || 'SYSTEM',
          severity: data.severity || 'INFO',
          message: data.message || 'Sự kiện từ N16R8',
          buzzer_pattern: data.buzzer_pattern || null,
          metadata: data.metadata || {},
        });
        if (['KEYPAD_FAIL', 'RFID_FAIL'].includes(data.event_type) && coreiotEventSync) {
          Promise.resolve(coreiotEventSync(ev)).catch((e) => console.error('[ACCESS_FAIL -> CORE IoT]', e.message));
        }
        if (data.state_patch) {
          const st = await telemetryService.patchState(data.state_patch);
          if (io) io.emit('state:update', st);
          if (coreiotSync) Promise.resolve(coreiotSync(st, null)).catch((e) => console.error('[Gateway -> CORE IoT]', e.message));
        }
        if (io) io.emit('event:new', ev);
      } else if (topic === 'smartliving/n16r8/status') {
        const connected = Boolean(data.espnow_connected);
        const st = await telemetryService.patchState({
          espnow_connected: connected,
          system_status: connected ? 'ONLINE' : 'DEGRADED',
        });
        if (io) io.emit('state:update', st);
        if (coreiotSync) Promise.resolve(coreiotSync(st, null)).catch((e) => console.error('[Gateway -> CORE IoT]', e.message));
      }
    } catch (err) {
      console.error('[Gateway MQTT] Parse error:', err.message);
    }
  });
}

module.exports = {
  initGatewayMqtt,
  publishToGateway,
  getGatewayMqttStatus,
};
