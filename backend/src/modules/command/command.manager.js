const { v4: uuidv4 } = require('uuid');
const crypto = require('crypto');
const pool = require('../../db/pool');
const env = require('../../config/env');
const telemetryService = require('../telemetry/telemetry.service');
const securityService = require('../security/security.service');

function isValidDoorPin(candidate) {
  if (!env.doorRemotePin || candidate === undefined || candidate === null) return false;
  const supplied = Buffer.from(String(candidate), 'utf8');
  const expected = Buffer.from(env.doorRemotePin, 'utf8');
  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

function redactCommandPayload(action, payload) {
  if (action !== 'UNLOCK_DOOR' || !payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  const { pin, ...safePayload } = payload;
  return pin === undefined ? safePayload : { ...safePayload, pin: '[REDACTED]' };
}

const ALLOWED_STATE_PATCH_KEYS = [
  'door_state', 'light_state', 'pump_state', 'feeder_state',
  'visitor_alert', 'watering_mode', 'feeder_mode',
  'soil_threshold', 'pump_duration_sec', 'auto_close_seconds',
  'feed_cooldown_sec', 'last_feed_at', 'next_feed_at',
  'light_schedule', 'watering_schedule', 'feed_schedule',
];

class CommandManager {
  constructor() {
    this.pending = new Map();
    this.io = null;
    this.mqttPublisher = null;
    this.coreiotSync = null;
    this.coreiotEventSync = null;
    this.doorCloseTimer = null;
  }

  bindHooks({ io, mqttPublisher, coreiotSync, coreiotEventSync }) {
    this.io = io;
    this.mqttPublisher = mqttPublisher;
    this.coreiotSync = coreiotSync;
    this.coreiotEventSync = coreiotEventSync;
  }

  async dispatch({ source = 'WEB', action, payload = {}, resolveRpc = null, trustedCoreIotRpc = false }) {
    const command_id = `CMD-${Date.now()}-${uuidv4().slice(0, 6).toUpperCase()}`;
    const startedAt = Date.now();
    // CORE IoT has already authenticated and authorized the dashboard user.
    // Preserve device-side PIN validation by attaching the server-held PIN
    // only on this internal RPC path.
    const commandPayload = action === 'UNLOCK_DOOR' && trustedCoreIotRpc
      ? { ...(payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}), pin: env.doorRemotePin || '' }
      : payload;

    const { rows } = await pool.query(
      `INSERT INTO command_logs (command_id, source, action, payload, result, reason)
       VALUES ($1, $2, $3, $4::jsonb, 'PENDING', 'Đang xử lý: đã gửi xuống N16R8 → YoloUNO...')
       RETURNING *`,
      [command_id, source, action, JSON.stringify(redactCommandPayload(action, commandPayload))]
    );
    const record = rows[0];

    if (this.io) this.io.emit('command:update', record);

    const timer = setTimeout(async () => {
      await this.resolve({
        command_id,
        result: 'TIMEOUT',
        reason: `Quá hạn phản hồi (${env.commandTimeoutMs}ms) — Không nhận được ACK từ phần cứng`,
        actual_state: null,
      });
    }, env.commandTimeoutMs);

    this.pending.set(command_id, { timer, startedAt, resolveRpc });

    if (action === 'UNLOCK_DOOR' && !isValidDoorPin(commandPayload?.pin)) {
      const reason = env.doorRemotePin
        ? 'Sai mã PIN mở cửa từ xa'
        : 'Chưa cấu hình DOOR_REMOTE_PIN ở backend';
      const event = await securityService.createEvent({
        event_type: 'KEYPAD_FAIL',
        severity: 'ALERT',
        message: `Từ chối lệnh mở cửa từ xa (${source})`,
        metadata: { source, channel: 'REMOTE' },
      });
      if (this.io) this.io.emit('event:new', event);
      if (this.coreiotEventSync) {
        Promise.resolve(this.coreiotEventSync(event)).catch((err) => {
          console.error('[ACCESS_FAIL -> CORE IoT]', err.message);
        });
      }
      return this.resolve({ command_id, result: 'NACK', reason, actual_state: null });
    }

    if (this.mqttPublisher) {
      const sent = this.mqttPublisher('smartliving/n16r8/command', {
        command_id,
        source,
        action,
        payload: commandPayload,
        ts: startedAt,
      });

      if (sent === false) {
        const failedCmd = await this.resolve({
          command_id,
          result: 'NACK',
          reason: 'Mất kết nối Local MQTT tới Gateway N16R8',
          actual_state: null,
        });
        return failedCmd || record;
      }
    }

    return record;
  }

  async resolve({ command_id, result, reason = '', actual_state = null }) {
    const entry = this.pending.get(command_id);
    let latency_ms = null;
    let resolveRpc = null;

    if (entry) {
      clearTimeout(entry.timer);
      latency_ms = Date.now() - entry.startedAt;
      resolveRpc = entry.resolveRpc;
      this.pending.delete(command_id);
    }

    const normalizedResult = result === 'ACK' ? 'ACK' : result === 'TIMEOUT' ? 'TIMEOUT' : 'NACK';
    const finalReason = reason || (normalizedResult === 'ACK' ? 'Thực thi thành công' : 'Thiết bị từ chối thực thi');

    const { rows } = await pool.query(
      `UPDATE command_logs
       SET result = $1, reason = $2, latency_ms = COALESCE($3, latency_ms), resolved_at = NOW()
       WHERE command_id = $4
       RETURNING *`,
      [normalizedResult, finalReason, latency_ms, command_id]
    );
    const updatedCmd = rows[0];

    let updatedState = await telemetryService.getCurrentState();
    if (normalizedResult === 'ACK' && actual_state && typeof actual_state === 'object') {
      const filtered = {};
      for (const key of ALLOWED_STATE_PATCH_KEYS) {
        if (actual_state[key] !== undefined) filtered[key] = actual_state[key];
      }
      if (Object.keys(filtered).length > 0) {
        updatedState = await telemetryService.patchState(filtered);
      }
    }

    if (this.io) {
      if (updatedCmd) this.io.emit('command:update', updatedCmd);
      this.io.emit('state:update', updatedState);
    }

    if (updatedCmd?.action === 'CLOSE_DOOR' && this.doorCloseTimer) {
      clearTimeout(this.doorCloseTimer);
      this.doorCloseTimer = null;
    }

    if (this.coreiotSync) {
      Promise.resolve(this.coreiotSync(updatedState, updatedCmd))
        .then(() => {
          console.log('[CMD -> CORE IoT]', {
            source: updatedCmd?.source,
            action: updatedCmd?.action,
            result: normalizedResult,
            door_state: updatedState?.door_state,
            light_state: updatedState?.light_state,
            watering_mode: updatedState?.watering_mode,
            feeder_mode: updatedState?.feeder_mode,
          });
        })
        .catch((err) => {
          console.error('[CMD -> CORE IoT ERROR]', err.message);
        });
    }

    // Tự động gửi lệnh đóng cửa & đồng bộ trạng thái CLOSED sau auto_close_seconds (mặc định 5s)
    if (normalizedResult === 'ACK' && updatedState?.door_state === 'OPEN') {
      if (this.doorCloseTimer) clearTimeout(this.doorCloseTimer);
      const closeDelayMs = Math.max(1, Number(updatedState.auto_close_seconds || 5)) * 1000;

      this.doorCloseTimer = setTimeout(async () => {
        try {
          // Keep the last OPEN state until the device confirms this close command.
          await this.dispatch({ source: 'SYSTEM', action: 'CLOSE_DOOR', payload: {} });
        } catch (err) {
          console.error('[AUTO CLOSE ERROR]', err.message);
        }
      }, closeDelayMs);
    }

    if (resolveRpc) {
      resolveRpc({
        command_id,
        result: normalizedResult,
        reason: finalReason,
        latency_ms,
        state: updatedState,
      });
    }

    return updatedCmd;
  }

  async getRecentCommands(limit = 30) {
    const { rows } = await pool.query(
      'SELECT * FROM command_logs ORDER BY created_at DESC LIMIT $1',
      [limit]
    );
    return rows;
  }
}

module.exports = new CommandManager();
