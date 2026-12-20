const { randomUUID } = require('crypto');

const pool = require('../../db/pool');
const env = require('../../config/env');

const telemetryService = require('../telemetry/telemetry.service');

const {
  TOPICS,
  validateCommand,
} = require('../gateway/protocol');

// PIN chỉ được gửi tới Gateway, không lưu DB / socket / audit / cloud.
function redactPayload(payload) {
  return payload.pin === undefined
    ? payload
    : { ...payload, pin: '***' };
}

class CommandManager {
  constructor() {
    this.pending = new Map();

    this.io = null;
    this.mqttPublisher = null;
    this.gatewayReady = null;

    this.coreiotSync = null;

    // Legacy compatibility.
    // Auto-close is owned by YoloUNO.
    this.doorCloseTimer = null;
  }

  bindHooks({
    io,
    mqttPublisher,
    gatewayReady,
    coreiotSync,
  }) {
    this.io = io;
    this.mqttPublisher = mqttPublisher;
    this.gatewayReady = gatewayReady;
    this.coreiotSync = coreiotSync;
  }

  emitCommand(command) {
    if (this.io && command) {
      this.io.emit('command:update', command);
    }
  }

  // =====================================================
  // RECOVER PENDING COMMANDS FROM PREVIOUS BACKEND SESSION
  // Never replay old commands automatically.
  // =====================================================

  async recoverPending() {
    await pool.query(
      `
      UPDATE command_logs
      SET result = 'TIMEOUT',
          reason = 'Backend restarted; execution unconfirmed',
          resolved_at = NOW()
      WHERE result = 'PENDING'
      `
    );
  }

  // =====================================================
  // DISPATCH COMMAND
  // =====================================================

  async dispatch({
    source = 'WEB',
    action,
    payload = {},
    resolveRpc = null,
  }) {
    const origin = String(source).toUpperCase();

    if (!['WEB', 'CORE_IOT'].includes(origin)) {
      throw new Error('Unsupported command source');
    }

    let checked;

    try {
      checked = validateCommand(action, payload);
    } catch (error) {
      error.statusCode = 400;
      throw error;
    }

    const commandId = `CMD-${randomUUID()}`;
    const startedAt = Date.now();

    const { rows } = await pool.query(
      `
      INSERT INTO command_logs (
        command_id,
        source,
        action,
        payload,
        result,
        reason,
        data_origin
      )
      VALUES (
        $1, $2, $3, $4::jsonb,
        'PENDING', $5, $6
      )
      RETURNING *
      `,
      [
        commandId,
        origin,
        checked.action,
        JSON.stringify(redactPayload(checked.payload)),
        'Đang chờ phản hồi từ thiết bị',
        env.mode,
      ]
    );

    const record = rows[0];

    this.emitCommand(record);

    // Register only commands that have not been dispatched.
    const entry = {
      startedAt,
      timer: null,
      resolveRpc,
    };

    // Fail locally if the queue is full.
    if (this.pending.size >= env.maxPendingCommands) {
      return this.finishRecord(
        commandId,
        entry,
        'NACK',
        'Quá nhiều lệnh đang xử lý'
      );
    }

    this.pending.set(commandId, entry);

    if (
      !this.mqttPublisher ||
      !this.gatewayReady ||
      !this.gatewayReady()
    ) {
      return this.resolve({
        command_id: commandId,
        result: 'NACK',
        reason: 'Gateway hoặc YoloUNO đang offline/stale',
      });
    }

    const elapsed = Date.now() - startedAt;
    const remaining = env.commandTimeoutMs - elapsed;

    if (remaining <= 0) {
      return this.resolve({
        command_id: commandId,
        result: 'TIMEOUT',
        reason: 'Lệnh hết hạn trước khi gửi',
      });
    }

    entry.timer = setTimeout(() => {
      this.resolve({
        command_id: commandId,
        result: 'TIMEOUT',
        reason: 'Không nhận ACK/NACK trong thời gian cho phép',
      }).catch(error => {
        console.error('[CMD TIMEOUT]', error.message);
      });
    }, remaining);

    const packet = {
      command_id: commandId,
      source: origin,

      action: checked.action,
      payload: checked.payload,

      ts: startedAt,
      expires_at: startedAt + env.commandTimeoutMs,
    };

    let sent = false;

    try {
      sent = this.mqttPublisher(
        TOPICS.COMMAND,
        packet
      ) === true;

    } catch (error) {
      console.error('[CMD SEND]', error.message);
    }

    if (!sent) {
      return this.resolve({
        command_id: commandId,
        result: 'NACK',
        reason: 'Không gửi được MQTT Command',
      });
    }

    // MQTT publish is NOT execution confirmation.
    return record;
  }

  // =====================================================
  // FINALIZE DATABASE RECORD
  // =====================================================

  async finishRecord(id, entry, result, reason) {
    const latency = Math.max(
      0,
      Date.now() - entry.startedAt
    );

    const { rows } = await pool.query(
      `
      UPDATE command_logs
      SET result = $1,
          reason = $2,
          latency_ms = $3,
          resolved_at = NOW()
      WHERE command_id = $4
        AND result = 'PENDING'
      RETURNING *
      `,
      [result, reason, latency, id]
    );

    const updated = rows[0];

    if (!updated) return null;

    this.emitCommand(updated);

    // Physical state is updated exclusively through MQTT STATE.
    // ACK does not automatically mean the physical cycle finished.
    const state = await telemetryService.getCurrentState();

    if (typeof entry.resolveRpc === 'function') {
      try {
        entry.resolveRpc({
          command_id: id,
          result,
          reason,
          latency_ms: latency,
          state,
        });
      } catch (error) {
        console.error('[RPC RESPONSE]', error.message);
      }
    }

    if (typeof this.coreiotSync === 'function') {
      Promise.resolve()
        .then(() => this.coreiotSync(state, updated))
        .catch(error => {
          console.error('[CORE SYNC]', error.message);
        });
    }

    return updated;
  }

  // =====================================================
  // RESOLVE ACK / NACK / TIMEOUT
  // =====================================================

  async resolve({
    command_id,
    result,
    reason = '',
  }) {
    const entry = this.pending.get(command_id);

    // Ignore duplicate, unknown or late acknowledgements.
    if (!entry) {
      console.warn('[CMD] Ignored ACK:', command_id);
      return null;
    }

    if (!['ACK', 'NACK', 'TIMEOUT'].includes(result)) {
      return null;
    }

    // Claim the command synchronously before awaiting database I/O.
    this.pending.delete(command_id);

    if (entry.timer) {
      clearTimeout(entry.timer);
    }

    const finalReason = reason || (
      result === 'ACK'
        ? 'YoloUNO đã chấp nhận lệnh'
        : result === 'TIMEOUT'
          ? 'Chưa xác nhận được việc thực thi'
          : 'Thiết bị từ chối lệnh'
    );

    return this.finishRecord(
      command_id,
      entry,
      result,
      String(finalReason).slice(0, 500)
    );
  }

  // =====================================================
  // CANCEL PENDING CONFIRMATIONS AFTER CONNECTION LOSS
  // Does not assume that physical execution was cancelled.
  // =====================================================

  async failPendingOnDisconnect() {
    const ids = [...this.pending.keys()];

    const results = await Promise.allSettled(
      ids.map(commandId => this.resolve({
        command_id: commandId,
        result: 'TIMEOUT',
        reason: 'Mất kết nối; kết quả thực thi chưa được xác nhận',
      }))
    );

    for (const result of results) {
      if (result.status === 'rejected') {
        console.error('[CMD DISCONNECT]', result.reason);
      }
    }
  }

  async getRecentCommands(limit = 30) {
    const n = Number(limit);

    const safeLimit = Number.isFinite(n)
      ? Math.min(200, Math.max(1, Math.floor(n)))
      : 30;

    const { rows } = await pool.query(
      `
      SELECT *
      FROM command_logs
      WHERE data_origin = $2
      ORDER BY created_at DESC
      LIMIT $1
      `,
      [safeLimit, env.mode]
    );

    return rows;
  }
}

module.exports = new CommandManager();
