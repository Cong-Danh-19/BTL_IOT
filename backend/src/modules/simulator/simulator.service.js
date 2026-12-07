const mqtt = require('mqtt');
const env = require('../../config/env');
const telemetryService = require('../telemetry/telemetry.service');
const scheduleService = require('../schedule/schedule.service');

class SimulatorService {
  constructor() {
    this.enabled = env.simulatorEnabled;
    this.espnowOffline = false;
    this.client = null;
    this.lastFeedMs = 0;
    this.waterTimer = null;
  }

  getStatus() {
    return { enabled: this.enabled, espnowOffline: this.espnowOffline };
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    return this.getStatus();
  }

  start() {
    this.client = mqtt.connect(env.localMqttUrl, {
      clientId: `smartliving-sim-${Date.now()}`,
      reconnectPeriod: 2000,
    });

    this.client.on('connect', async () => {
      console.log(`[Simulator] Ready (enabled=${this.enabled})`);
      this.client.subscribe('smartliving/n16r8/command');

      // Tự gỡ kẹt nếu DB đang lưu pump_state = 'ON' nhưng không có chu kỳ tưới nào đang chạy
      if (this.enabled && !this.waterTimer) {
        try {
          const st = await telemetryService.getCurrentState();
          if (st.pump_state === 'ON') {
            console.log('[Simulator] Phát hiện pump_state kẹt ON khi khởi động -> publish state OFF');
            this.client.publish('smartliving/n16r8/state', JSON.stringify({ pump_state: 'OFF' }));
          }
        } catch (e) {
          // ignore transient boot
        }
      }
    });

    this.client.on('message', (topic, buf) => {
      if (!this.enabled || topic !== 'smartliving/n16r8/command') return;
      if (this.espnowOffline) return; // T09: Mat ESP-NOW -> khong tra ACK
      const cmd = JSON.parse(buf.toString());
      setTimeout(() => this.executeCommand(cmd), 160);
    });

    setInterval(async () => {
      if (!this.enabled || !this.client?.connected) return;
      try {
        const st = await telemetryService.getCurrentState();
        const delta = st.pump_state === 'ON' ? 4 : -1;
        const soilPercent = Math.max(15, Math.min(85, Number(st.soil_percent) + delta));
        const soilRaw = Math.round(4095 - (soilPercent / 100) * 2800);
        const tempC = Number((28.8 + Math.random() * 1.6).toFixed(1));
        const humC = Number((65.0 + Math.random() * 6.0).toFixed(1));
        const distCm = st.visitor_alert === 'DETECTED' ? 18.5 : Number((115 + Math.random() * 25).toFixed(1));

        this.client.publish('smartliving/n16r8/telemetry', JSON.stringify({
          soil_raw: soilRaw,
          soil_percent: soilPercent,
          distance_cm: distCm,
          temperature_c: tempC,
          humidity_c: humC,
        }));

        if (st.watering_mode === 'AUTO' && st.pump_state === 'OFF' && soilPercent < Number(st.soil_threshold)) {
          this.runWaterCycle(st.pump_duration_sec || 5, 'AUTO');
        }
      } catch (e) {
        // ignore transient boot
      }
    }, 8000);
  }

  runWaterCycle(durationSec, sourceLabel, eventMetadata = {}) {
    const dur = Math.min(15, Math.max(2, Number(durationSec)));
    if (this.waterTimer) {
      clearTimeout(this.waterTimer);
      this.waterTimer = null;
    }

    console.log(`[Simulator] PUMP_START (${dur}s, source=${sourceLabel})`);
    this.client.publish('smartliving/n16r8/state', JSON.stringify({ pump_state: 'ON' }));
    this.client.publish('smartliving/n16r8/event', JSON.stringify({
      event_type: 'PUMP_START',
      metadata: { source: sourceLabel, ...eventMetadata },
      severity: 'INFO',
      message: `Bắt đầu tưới ${dur}s (${sourceLabel})`,
      buzzer_pattern: '3 tiếng bíp',
    }));

    this.waterTimer = setTimeout(() => {
      this.waterTimer = null;
      console.log(`[Simulator] PUMP_END (${dur}s) -> publish state pump_state=OFF`);
      this.client.publish('smartliving/n16r8/state', JSON.stringify({ pump_state: 'OFF' }));
      this.client.publish('smartliving/n16r8/event', JSON.stringify({
        event_type: 'PUMP_END',
        metadata: { source: sourceLabel, ...eventMetadata },
        severity: 'INFO',
        message: `Hoàn tất đợt tưới ${dur}s`,
        buzzer_pattern: '2 tiếng bíp',
      }));
    }, dur * 1000);
  }

  async executeCommand(cmd) {
    const st = await telemetryService.getCurrentState();

    if (cmd.action === 'SET_LIGHT') {
      const target = cmd.payload?.state === 'ON' ? 'ON' : 'OFF';
      this.client.publish('smartliving/n16r8/ack', JSON.stringify({
        command_id: cmd.command_id,
        result: 'ACK',
        reason: `Nhóm 3 LED đã chuyển sang ${target}`,
        actual_state: { light_state: target },
      }));
    } else if (cmd.action === 'SET_WATERING_MODE') {
      const mode = String(cmd.payload?.mode || '').toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO';
      const actualState = { watering_mode: mode };

      if (mode === 'MANUAL') {
        if (this.waterTimer) {
          clearTimeout(this.waterTimer);
          this.waterTimer = null;
        }
        actualState.pump_state = 'OFF';
      }

      console.log(`[Simulator] SET_WATERING_MODE -> ${JSON.stringify(actualState)}`);
      this.client.publish('smartliving/n16r8/ack', JSON.stringify({
        command_id: cmd.command_id,
        result: 'ACK',
        reason: mode === 'MANUAL' ? 'Chế độ tưới: MANUAL (đã dừng bơm)' : 'Chế độ tưới: AUTO',
        actual_state: actualState,
      }));
    } else if (cmd.action === 'WATER_NOW') {
      if (st.pump_state === 'ON') {
        this.client.publish('smartliving/n16r8/ack', JSON.stringify({
          command_id: cmd.command_id,
          result: 'NACK',
          reason: 'Bơm đang chạy, từ chối chạy chồng lệnh',
        }));
        return;
      }
      const dur = Number(cmd.payload?.duration_sec || st.pump_duration_sec || 5);
      this.client.publish('smartliving/n16r8/ack', JSON.stringify({
        command_id: cmd.command_id,
        result: 'ACK',
        reason: `Kích hoạt bơm tưới ${dur}s (3 tiếng đầu, 2 tiếng cuối)`,
        actual_state: { pump_state: 'ON' },
      }));
      this.runWaterCycle(dur, cmd.source);
    } else if (cmd.action === 'SET_FEEDER_MODE') {
      const mode = String(cmd.payload?.mode || '').toUpperCase() === 'MANUAL' ? 'MANUAL' : 'AUTO';
      const actualState = { feeder_mode: mode };
      if (mode === 'MANUAL' && st.feeder_state === 'FEEDING') actualState.feeder_state = 'IDLE';
      this.client.publish('smartliving/n16r8/ack', JSON.stringify({
        command_id: cmd.command_id,
        result: 'ACK',
        reason: `Feeder mode: ${mode}`,
        actual_state: actualState,
      }));
    } else if (cmd.action === 'FEED_NOW') {
      const now = Date.now();
      const cooldownMs = Number(st.feed_cooldown_sec || 30) * 1000;
      if (now - this.lastFeedMs < cooldownMs) {
        const wait = Math.ceil((cooldownMs - (now - this.lastFeedMs)) / 1000);
        this.client.publish('smartliving/n16r8/ack', JSON.stringify({
          command_id: cmd.command_id,
          result: 'NACK',
          reason: `Chống cho ăn lặp: vui lòng đợi thêm ${wait}s`,
        }));
        return;
      }
      this.lastFeedMs = now;
      const nowIso = new Date().toISOString();
      let nextIso = null;
      try {
        const schedules = await scheduleService.listSchedules();
        const feederSchedule = schedules.find((schedule) => schedule.device_key === 'feeder');
        nextIso = scheduleService.getNextFeedAt(feederSchedule, new Date(now), st.last_feed_at);
      } catch (error) {
        console.error('[Simulator] Could not calculate next feed time:', error.message);
      }

      this.client.publish('smartliving/n16r8/ack', JSON.stringify({
        command_id: cmd.command_id,
        result: 'ACK',
        reason: 'Servo đĩa xoay đã thả thức ăn (4 tiếng buzzer)',
        actual_state: { feeder_state: 'FEEDING', last_feed_at: nowIso, next_feed_at: nextIso },
      }));
      this.client.publish('smartliving/n16r8/event', JSON.stringify({
        event_type: 'FEED_DONE',
        severity: 'INFO',
        message: `Thả thức ăn cho cá thành công (${cmd.source})`,
        buzzer_pattern: '4 tiếng bíp',
      }));
      setTimeout(() => {
        this.client.publish('smartliving/n16r8/state', JSON.stringify({ feeder_state: 'IDLE' }));
      }, 2500);
    } else if (cmd.action === 'UNLOCK_DOOR') {
      if (!env.doorRemotePin || String(cmd.payload?.pin || '') !== env.doorRemotePin) {
        this.client.publish('smartliving/n16r8/ack', JSON.stringify({
          command_id: cmd.command_id,
          result: 'NACK',
          reason: 'Sai mã PIN mở cửa từ xa',
        }));
        this.client.publish('smartliving/n16r8/event', JSON.stringify({
          event_type: 'KEYPAD_FAIL',
          severity: 'ALERT',
          message: `Từ chối mở cửa từ xa (${cmd.source}) do sai mã PIN`,
        }));
        return;
      }
      const closeSec = Number(st.auto_close_seconds || 5);
      this.client.publish('smartliving/n16r8/ack', JSON.stringify({
        command_id: cmd.command_id,
        result: 'ACK',
        reason: `Mở cửa thành công (buzzer 3s), tự đóng sau ${closeSec}s`,
        actual_state: { door_state: 'OPEN' },
      }));
      this.client.publish('smartliving/n16r8/event', JSON.stringify({
        event_type: 'KEYPAD_PASS',
        severity: 'INFO',
        message: `Mở cửa thành công qua ${cmd.source}, tự đóng sau ${closeSec}s`,
        buzzer_pattern: '1 tiếng dài 3s',
      }));
    } else if (cmd.action === 'CLOSE_DOOR') {
      this.client.publish('smartliving/n16r8/state', JSON.stringify({ door_state: 'CLOSED' }));
      this.client.publish('smartliving/n16r8/ack', JSON.stringify({
        command_id: cmd.command_id,
        result: 'ACK',
        reason: 'Door closed',
        actual_state: { door_state: 'CLOSED' },
      }));
    } else if (cmd.action === 'UPDATE_CONFIG') {
      const patch = {};
      if (cmd.payload?.soil_threshold !== undefined) patch.soil_threshold = Number(cmd.payload.soil_threshold);
      if (cmd.payload?.pump_duration_sec !== undefined) patch.pump_duration_sec = Number(cmd.payload.pump_duration_sec);
      if (cmd.payload?.auto_close_seconds !== undefined) patch.auto_close_seconds = Number(cmd.payload.auto_close_seconds);
      if (cmd.payload?.feed_cooldown_sec !== undefined) patch.feed_cooldown_sec = Number(cmd.payload.feed_cooldown_sec);

      this.client.publish('smartliving/n16r8/ack', JSON.stringify({
        command_id: cmd.command_id,
        result: 'ACK',
        reason: 'Đã lưu & đồng bộ cấu hình phần cứng',
        actual_state: patch,
      }));
    }
  }

  async runScenario(scenario) {
    if (!this.client?.connected) {
      const error = new Error('Local MQTT simulator is not connected.');
      error.statusCode = 503;
      throw error;
    }
    if (scenario !== 'T09_TOGGLE_ESPNOW' && !this.enabled) {
      const error = new Error('Enable the simulator before running test scenarios.');
      error.statusCode = 409;
      throw error;
    }

    const publish = (topic, data) => new Promise((resolve, reject) => {
      this.client.publish(topic, JSON.stringify(data), { qos: 1 }, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
    const scenarioMetadata = { source: 'SIMULATOR', scenario };
    const st = await telemetryService.getCurrentState();

    if (scenario === 'T01_VISITOR') {
      await publish('smartliving/n16r8/event', {
        event_type: 'VISITOR',
        severity: 'ALERT',
        message: 'HC-SR04 detected an object near the door (18.5 cm)',
        buzzer_pattern: '5 alert beeps',
        metadata: scenarioMetadata,
        state_patch: { visitor_alert: 'DETECTED', distance_cm: 18.5 },
      });
      setTimeout(() => {
        publish('smartliving/n16r8/state', { visitor_alert: 'NONE', distance_cm: 122.0 })
          .catch((error) => console.error('[Simulator T01 clear]', error.message));
      }, 8000);
      return { scenario, result: 'PUBLISHED', message: 'Visitor alert recorded; it clears after 8 seconds.' };
    }

    if (scenario === 'T02_RFID_VALID') {
      const closeSec = Math.max(1, Number(st.auto_close_seconds || 5));
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await publish('smartliving/n16r8/event', {
        event_type: 'RFID_PASS',
        severity: 'INFO',
        message: 'Valid RFID card accepted; door opened.',
        buzzer_pattern: '1 second scan + 3 second success tone',
        metadata: scenarioMetadata,
        state_patch: { door_state: 'OPEN' },
      });
      setTimeout(() => {
        publish('smartliving/n16r8/state', { door_state: 'CLOSED' })
          .catch((error) => console.error('[Simulator T02 close]', error.message));
      }, closeSec * 1000);
      return { scenario, result: 'PUBLISHED', message: `Valid RFID accepted; door auto-closes in ${closeSec} seconds.` };
    }

    if (scenario === 'T03_RFID_INVALID') {
      await publish('smartliving/n16r8/event', {
        event_type: 'RFID_FAIL',
        severity: 'ALERT',
        message: 'Unknown RFID card rejected; door remains closed.',
        buzzer_pattern: '1 scan beep',
        metadata: scenarioMetadata,
      });
      await publish('smartliving/n16r8/event', {
        event_type: 'KEYPAD_FAIL',
        severity: 'ALERT',
        message: 'Incorrect keypad PIN rejected; door remains closed.',
        buzzer_pattern: '1 short key tone per accepted key; access denied',
        metadata: { ...scenarioMetadata, channel: 'KEYPAD' },
      });
      return { scenario, result: 'PUBLISHED', message: 'Invalid RFID and keypad attempts recorded; the door was not opened.' };
    }

    if (scenario === 'T04_PIN_VALID') {
      const closeSec = Math.max(1, Number(st.auto_close_seconds || 5));
      await publish('smartliving/n16r8/event', {
        event_type: 'KEYPAD_PASS',
        severity: 'INFO',
        message: 'Correct keypad PIN accepted; door opened.',
        buzzer_pattern: '1 short tone per key + 1 continuous 3 second success tone',
        metadata: { ...scenarioMetadata, channel: 'KEYPAD' },
        state_patch: { door_state: 'OPEN' },
      });
      setTimeout(() => {
        publish('smartliving/n16r8/state', { door_state: 'CLOSED' })
          .catch((error) => console.error('[Simulator T04 close]', error.message));
      }, closeSec * 1000);
      return { scenario, result: 'PUBLISHED', message: `Correct keypad PIN simulated; door auto-closes in ${closeSec} seconds.` };
    }

    if (scenario === 'T05_PHYSICAL_TOUCH') {
      const next = st.light_state === 'ON' ? 'OFF' : 'ON';
      await publish('smartliving/n16r8/event', {
        event_type: 'TOUCH_TOGGLE',
        severity: 'INFO',
        message: `Physical touch toggled the three LEDs to ${next}.`,
        metadata: scenarioMetadata,
        state_patch: { light_state: next },
      });
      return { scenario, result: 'PUBLISHED', message: `Touch event recorded; light state is now ${next}.` };
    }

    if (scenario === 'T06_DRY_SOIL') {
      const soilPercent = 22;
      const threshold = Number(st.soil_threshold || 35);
      const shouldWater = st.watering_mode === 'AUTO' && st.pump_state === 'OFF' && soilPercent < threshold;
      await publish('smartliving/n16r8/telemetry', {
        soil_raw: Math.round(4095 - (soilPercent / 100) * 2800),
        soil_percent: soilPercent,
        distance_cm: st.distance_cm,
        temperature_c: st.temperature_c,
        humidity_c: st.humidity_c,
      });
      await publish('smartliving/n16r8/event', {
        event_type: 'SOIL_DRY',
        severity: shouldWater ? 'WARNING' : 'INFO',
        message: shouldWater
          ? `Soil is ${soilPercent}%, below the ${threshold}% threshold; AUTO watering starts.`
          : st.watering_mode !== 'AUTO'
            ? `Soil is ${soilPercent}%, but watering mode is MANUAL; pump remains off.`
            : st.pump_state !== 'OFF'
              ? `Soil is ${soilPercent}%, but the pump is already running.`
              : `Soil is ${soilPercent}%, which does not cross the configured ${threshold}% threshold.`,
        metadata: { ...scenarioMetadata, auto_triggered: shouldWater, watering_mode: st.watering_mode, threshold },
      });
      if (shouldWater) this.runWaterCycle(st.pump_duration_sec || 5, 'AUTO', scenarioMetadata);
      return {
        scenario,
        result: 'PUBLISHED',
        message: shouldWater
          ? 'Dry-soil telemetry recorded; AUTO watering started.'
          : 'Dry-soil telemetry recorded; see the activity log for why the pump did not start.',
      };
    }

    if (scenario === 'T09_TOGGLE_ESPNOW') {
      this.espnowOffline = !this.espnowOffline;
      await publish('smartliving/n16r8/status', { espnow_connected: !this.espnowOffline });
      return {
        scenario,
        result: 'PUBLISHED',
        message: this.espnowOffline ? 'ESP-NOW link marked offline.' : 'ESP-NOW link restored.',
      };
    }

    const error = new Error(`Unknown simulator scenario: ${scenario}`);
    error.statusCode = 400;
    throw error;
  }
}

module.exports = new SimulatorService();
