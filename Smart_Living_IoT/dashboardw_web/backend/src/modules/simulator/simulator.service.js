const mqtt = require('mqtt');

const env = require('../../config/env');

const {
  TOPICS,
  validateCommand,
} = require('../gateway/protocol');

class SimulatorService {
  constructor() {
    this.enabled = env.simulatorEnabled;
    this.espnowOffline = false;

    this.client = null;
    this.interval = null;

    this.generation = 0;

    this.executed = new Map();

    this.state = {
      door_state: 'CLOSED',
      light_state: 'OFF',
      pump_state: 'OFF',
      feeder_state: 'IDLE',
      visitor_alert: 'NONE',

      light_mode: 'MANUAL',
      feeder_mode: 'AUTO',

      schedules: {
        light: [],
        watering: [],
        feeder: [],
      },
    };

    this.sensors = {
      distance_cm: 60,
      temperature_c: 29,
      humidity_c: 68,
    };
  }

  // =====================================================
  // SIMULATOR STATUS
  // =====================================================

  getStatus() {
    return {
      enabled: !env.hardwareMode && this.enabled,

      allowed: !env.hardwareMode,

      mode: env.mode,

      espnowOffline: this.espnowOffline,
    };
  }

  setEnabled(flag) {
    if (env.hardwareMode) {
      this.enabled = false;
      return this.getStatus();
    }

    if (typeof flag !== 'boolean') {
      return this.getStatus();
    }

    if (flag === this.enabled) {
      return this.getStatus();
    }

    if (!flag) {
      this.publish(TOPICS.STATUS, {
        online: false,
        wifi_connected: false,
        espnow_connected: false,
      });
    }

    this.generation++;

    this.enabled = flag;

    this.state.pump_state = 'OFF';
    this.state.feeder_state = 'IDLE';
    this.state.door_state = 'CLOSED';

    if (this.enabled) {
      this.broadcast();
    }

    return this.getStatus();
  }

  // =====================================================
  // MQTT
  // =====================================================

  publish(topic, data) {
    if (
      env.hardwareMode ||
      !this.enabled ||
      !this.client?.connected
    ) {
      return false;
    }

    this.client.publish(
      topic,
      JSON.stringify(data),
      { qos: 0, retain: false }
    );

    return true;
  }

  broadcast() {
    if (!this.enabled || env.hardwareMode) return;

    this.publish(TOPICS.STATUS, {
      online: true,
      wifi_connected: true,
      espnow_connected: !this.espnowOffline,
    });

    if (this.espnowOffline) return;

    this.publishState();

    this.publish(TOPICS.TELEMETRY, {
      ...this.sensors,
      dht_valid: true,
      distance_valid: true,
    });
  }

  publishState() {
    if (
      !this.enabled ||
      this.espnowOffline ||
      env.hardwareMode
    ) {
      return;
    }

    this.publish(TOPICS.STATE, {
      ...this.state,
      has_state: true,
    });
  }

  start() {
    if (env.hardwareMode) {
      console.log('[Simulator] Disabled in HARDWARE mode');
      return;
    }

    if (this.client) return;

    this.client = mqtt.connect(env.localMqttUrl, {
      clientId: `smartliving-simulator-${Date.now()}`,

      username: env.localMqttUsername,
      password: env.localMqttPassword,

      clean: true,
      queueQoSZero: false,

      reconnectPeriod: 2000,
    });

    this.client.on('connect', () => {
      this.client.subscribe(
        TOPICS.COMMAND,
        { qos: 0 },
        () => this.broadcast()
      );

      console.log('[Simulator] Connected');
    });

    this.client.on('message', (topic, buffer, packet) => {
      if (
        packet?.retain ||
        !this.enabled ||
        this.espnowOffline ||
        topic !== TOPICS.COMMAND
      ) {
        return;
      }

      try {
        const command = JSON.parse(buffer.toString());

        this.executeCommand(command);

      } catch (error) {
        console.error('[Simulator]', error.message);
      }
    });

    this.client.on('error', error => {
      console.error('[Simulator MQTT]', error.message);
    });

    this.interval = setInterval(() => {
      this.broadcast();
    }, 2000);
  }

  // =====================================================
  // COMMAND EXECUTION
  // =====================================================

  reply(command, result, reason) {
    const ack = {
      command_id: command.command_id,
      result,
      reason,
    };

    this.executed.set(command.command_id, ack);

    if (this.executed.size > 128) {
      this.executed.delete(
        this.executed.keys().next().value
      );
    }

    this.publish(TOPICS.ACK, ack);
  }

  later(delay, task) {
    const session = this.generation;

    setTimeout(() => {
      if (
        session !== this.generation ||
        env.hardwareMode ||
        !this.enabled
      ) {
        return;
      }

      task();

    }, delay);
  }

  executeCommand(command) {
    if (
      env.hardwareMode ||
      !this.enabled ||
      this.espnowOffline ||
      !command ||
      typeof command.command_id !== 'string' ||
      !Number.isFinite(command.expires_at)
    ) {
      return;
    }

    if (Date.now() >= command.expires_at) {
      this.reply(command, 'TIMEOUT', 'Expired command');
      return;
    }

    const cached = this.executed.get(command.command_id);

    if (cached) {
      this.publish(TOPICS.ACK, cached);
      return;
    }

    let checked;

    try {
      checked = validateCommand(
        command.action,
        command.payload
      );

    } catch (error) {
      this.reply(command, 'NACK', error.message);
      return;
    }

    const { action, payload } = checked;

    switch (action) {
      case 'SET_LIGHT':
        this.state.light_state = payload.state;
        break;

      case 'TOGGLE_LIGHT':
        this.state.light_state =
          this.state.light_state === 'ON' ? 'OFF' : 'ON';
        break;

      case 'SET_LIGHT_MODE':
        this.state.light_mode = payload.mode;
        break;

      case 'SET_FEEDER_MODE':
        this.state.feeder_mode = payload.mode;
        break;

      case 'WATER_NOW':
        if (this.state.pump_state === 'ON') {
          this.reply(command, 'NACK', 'Pump busy');
          return;
        }

        this.state.pump_state = 'ON';

        this.later(5000, () => {
          this.state.pump_state = 'OFF';
          this.publishState();
        });

        break;

      case 'PUMP_STOP':
        this.state.pump_state = 'OFF';
        break;

      case 'FEED_NOW':
        if (this.state.feeder_state === 'FEEDING') {
          this.reply(command, 'NACK', 'Feeder busy');
          return;
        }

        this.state.feeder_state = 'FEEDING';

        this.state.last_feed_at =
          new Date().toISOString();

        this.later(3000, () => {
          this.state.feeder_state = 'IDLE';
          this.publishState();
        });

        break;

      case 'UNLOCK_DOOR':
        if (payload.pin !== '12345') {
          this.reply(command, 'NACK', 'Sai PIN');
          return;
        }

        this.state.door_state = 'OPEN';
        break;

      case 'CLOSE_DOOR':
        this.state.door_state = 'CLOSED';
        break;

      case 'SET_SCHEDULE': {
        const mask = payload.days
          .reduce((bits, day) => bits | (1 << (day % 7)), 0);

        const times = payload.device === 'light'
          ? [payload.on_time, payload.off_time]
          : payload.slots;

        this.state.schedules = {
          ...this.state.schedules,
          [payload.device]: times.map(time => ({
            time,
            enabled: payload.enabled,
            days: mask,
          })),
        };

        if (payload.device === 'light') {
          this.state.light_mode =
            payload.enabled ? 'SCHEDULE' : 'MANUAL';
        }

        break;
      }

      case 'CLEAR_ALERT':
        this.state.visitor_alert = 'NONE';
        break;

      default:
        this.reply(command, 'NACK', 'Unsupported action');
        return;
    }

    this.reply(command, 'ACK', 'SIMULATED command accepted');

    this.publishState();
  }

  // =====================================================
  // AUDIT TEST SCENARIOS — SIMULATION ONLY
  // =====================================================

  async runScenario(scenario) {
    if (
      env.hardwareMode ||
      !this.enabled ||
      !this.client?.connected
    ) {
      const error = new Error(
        'Simulator không hoạt động trong chế độ hiện tại'
      );

      error.statusCode = 409;
      throw error;
    }

    if (this.espnowOffline && scenario !== 'T09_TOGGLE_ESPNOW') {
      const error = new Error('Simulated ESP-NOW offline');
      error.statusCode = 409;
      throw error;
    }

    const event = (type, message, severity = 'INFO') => {
      this.publish(TOPICS.EVENT, {
        event_type: type,
        message,
        severity,

        metadata: {
          source: 'SIMULATOR',
          scenario,
        },
      });
    };

    switch (scenario) {
      case 'T01_VISITOR':
        this.state.visitor_alert = 'DETECTED';
        this.sensors.distance_cm = 7;

        event('VISITOR', 'SIMULATION: visitor', 'ALERT');

        this.later(5000, () => {
          this.state.visitor_alert = 'NONE';
          this.sensors.distance_cm = 60;
          this.broadcast();
        });

        break;

      case 'T02_RFID_VALID':
        this.state.door_state = 'OPEN';

        event('RFID_PASS', 'SIMULATION: valid RFID');

        this.later(5000, () => {
          this.state.door_state = 'CLOSED';
          this.publishState();
        });

        break;

      case 'T03_RFID_INVALID':
        event(
          'RFID_FAIL',
          'SIMULATION: invalid RFID',
          'ALERT'
        );
        break;

      case 'T05_PHYSICAL_TOUCH':
        this.state.light_state =
          this.state.light_state === 'ON' ? 'OFF' : 'ON';

        event('TOUCH_TOGGLE', 'SIMULATION: touch input');
        break;

      case 'T09_TOGGLE_ESPNOW':
        this.espnowOffline = !this.espnowOffline;
        break;

      default: {
        const error = new Error(
          'Scenario không được hỗ trợ bởi firmware profile'
        );

        error.statusCode = 400;
        throw error;
      }
    }

    this.broadcast();

    return {
      scenario,
      result: 'PUBLISHED',
      message: 'SIMULATION ONLY — không phải hardware test PASS',
    };
  }

  stop() {
    this.generation++;
    this.enabled = false;

    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }

    if (this.client) {
      this.client.end(true);
      this.client = null;
    }
  }
}

module.exports = new SimulatorService();
