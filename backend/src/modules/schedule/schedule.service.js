const cron = require('node-cron');
const pool = require('../../db/pool');
const telemetryService = require('../telemetry/telemetry.service');
const commandManager = require('../command/command.manager');
const securityService = require('../security/security.service');

function getVietnamClock() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const dow = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' })).getDay();

  return {
    dateKey: `${map.year}-${map.month}-${map.day}`,
    hhmm: `${map.hour}:${map.minute}`,
    isoDay: dow === 0 ? 7 : dow,
  };
}

async function listSchedules() {
  const { rows } = await pool.query('SELECT * FROM schedules ORDER BY device_key ASC');
  return rows;
}

function validateScheduleUpdate(deviceKey, update) {
  if (!['light', 'watering', 'feeder'].includes(deviceKey)) {
    const error = new Error('Không tìm thấy lịch thiết bị');
    error.statusCode = 404;
    throw error;
  }
  if (!update || typeof update !== 'object' || Array.isArray(update)) {
    const error = new Error('Dữ liệu lịch không hợp lệ.');
    error.statusCode = 400;
    throw error;
  }
  if (update.enabled !== undefined && typeof update.enabled !== 'boolean') {
    const error = new Error('Trường enabled phải là true hoặc false.');
    error.statusCode = 400;
    throw error;
  }
  if (update.config === undefined) return;
  const config = update.config;
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    const error = new Error('Cấu hình lịch không hợp lệ.');
    error.statusCode = 400;
    throw error;
  }

  const days = config.days ?? [1, 2, 3, 4, 5, 6, 7];
  const validDays = Array.isArray(days) && days.length > 0 &&
    days.every((day) => Number.isInteger(day) && day >= 1 && day <= 7) &&
    new Set(days).size === days.length;
  if (!validDays && update.enabled !== false) {
    const error = new Error('Lịch cần ít nhất một ngày hợp lệ trong khoảng 1–7.');
    error.statusCode = 400;
    throw error;
  }

  if (deviceKey === 'light') {
    const isTime = (value) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''));
    if (!isTime(config.on_time) || !isTime(config.off_time) || config.on_time === config.off_time) {
      const error = new Error('Lịch đèn cần giờ bật/tắt HH:MM hợp lệ và khác nhau.');
      error.statusCode = 400;
      throw error;
    }
  } else {
    const slots = config.slots;
    const validSlots = Array.isArray(slots) && slots.length > 0 &&
      slots.every((slot) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(slot))) &&
      new Set(slots).size === slots.length;
    if (!validSlots && update.enabled !== false) {
      const error = new Error(`Lịch ${deviceKey === 'feeder' ? 'cho cá ăn' : 'tưới cây'} cần các mốc giờ HH:MM hợp lệ, không trùng nhau.`);
      error.statusCode = 400;
      throw error;
    }
    if (deviceKey === 'watering' && config.duration_sec !== undefined &&
      (!Number.isInteger(Number(config.duration_sec)) || Number(config.duration_sec) < 1 || Number(config.duration_sec) > 15)) {
      const error = new Error('Thời lượng tưới phải là số nguyên từ 1 đến 15 giây.');
      error.statusCode = 400;
      throw error;
    }
    if (deviceKey === 'feeder' && config.min_interval_min !== undefined &&
      (!Number.isInteger(Number(config.min_interval_min)) || Number(config.min_interval_min) < 0 || Number(config.min_interval_min) > 1440)) {
      const error = new Error('Khoảng cách cho ăn phải là số nguyên từ 0 đến 1440 phút.');
      error.statusCode = 400;
      throw error;
    }
  }
}

async function updateSchedule(deviceKey, update = {}) {
  const { enabled, config } = update;
  validateScheduleUpdate(deviceKey, { enabled, config });
  const { rows } = await pool.query(
    `UPDATE schedules
     SET enabled = COALESCE($1, enabled),
         config = COALESCE($2::jsonb, config),
         last_triggered_slot = NULL,
         updated_at = NOW()
     WHERE device_key = $3
     RETURNING *`,
    [enabled ?? null, config ? JSON.stringify(config) : null, deviceKey]
  );
  return rows[0];
}

function getNextFeedAt(schedule, fromDate = new Date(), lastFeedAt = null) {
  if (!schedule || schedule.enabled === false) return null;
  const config = schedule?.config || {};
  const slots = Array.isArray(config.slots)
    ? config.slots.filter((slot) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(slot))).sort()
    : [];
  if (slots.length === 0) return null;

  const activeDays = Array.isArray(config.days) ? config.days : [1, 2, 3, 4, 5, 6, 7];
  let nowMs = fromDate.getTime();
  const minIntervalMin = Number(config.min_interval_min || 0);
  const lastFeedMs = lastFeedAt ? new Date(lastFeedAt).getTime() : NaN;
  if (Number.isFinite(lastFeedMs) && Number.isFinite(minIntervalMin) && minIntervalMin > 0) {
    nowMs = Math.max(nowMs, lastFeedMs + minIntervalMin * 60 * 1000);
  }
  const vietnamOffsetMs = 7 * 60 * 60 * 1000;
  const localToday = new Date(nowMs + vietnamOffsetMs);

  for (let offset = 0; offset <= 7; offset += 1) {
    const localDate = new Date(Date.UTC(
      localToday.getUTCFullYear(),
      localToday.getUTCMonth(),
      localToday.getUTCDate() + offset
    ));
    const isoDay = localDate.getUTCDay() || 7;
    if (!activeDays.includes(isoDay)) continue;

    for (const slot of slots) {
      const [hour, minute] = slot.split(':').map(Number);
      const candidateMs = Date.UTC(
        localDate.getUTCFullYear(),
        localDate.getUTCMonth(),
        localDate.getUTCDate(),
        hour,
        minute
      ) - vietnamOffsetMs;
      if (candidateMs > nowMs) return new Date(candidateMs).toISOString();
    }
  }

  return null;
}

function startScheduler() {
  cron.schedule('*/15 * * * * *', async () => {
    try {
      const { dateKey, hhmm, isoDay } = getVietnamClock();
      const [schedules, state] = await Promise.all([
        listSchedules(),
        telemetryService.getCurrentState(),
      ]);

      for (const sch of schedules) {
        if (!sch.enabled) continue;
        const cfg = sch.config || {};
        const days = Array.isArray(cfg.days) ? cfg.days : [1, 2, 3, 4, 5, 6, 7];
        if (!days.includes(isoDay)) continue;

        if (sch.device_key === 'light') {
          if (cfg.on_time === hhmm || cfg.off_time === hhmm) {
            const target = cfg.on_time === hhmm ? 'ON' : 'OFF';
            const slotKey = `${dateKey}_${hhmm}_${target}`;
            if (sch.last_triggered_slot !== slotKey) {
              await pool.query('UPDATE schedules SET last_triggered_slot = $1 WHERE device_key = $2', [slotKey, 'light']);
              await commandManager.dispatch({ source: 'SCHEDULE', action: 'SET_LIGHT', payload: { state: target } });
            }
          }
        }

        if (sch.device_key === 'watering' && Array.isArray(cfg.slots) && cfg.slots.includes(hhmm)) {
          const slotKey = `${dateKey}_${hhmm}`;
          if (sch.last_triggered_slot !== slotKey) {
            await pool.query('UPDATE schedules SET last_triggered_slot = $1 WHERE device_key = $2', [slotKey, 'watering']);
            if (state.watering_mode === 'MANUAL') {
              await securityService.createEvent({
                event_type: 'SYSTEM',
                severity: 'INFO',
                message: `Bỏ qua lịch tưới ${hhmm} vì đang ở chế độ MANUAL`,
              });
            } else if (cfg.only_when_dry && Number(state.soil_percent) >= Number(state.soil_threshold)) {
              await securityService.createEvent({
                event_type: 'SYSTEM',
                severity: 'INFO',
                message: `Bỏ qua lịch tưới ${hhmm} do độ ẩm đất (${state.soil_percent}%) >= ngưỡng (${state.soil_threshold}%)`,
              });
            } else {
              await commandManager.dispatch({
                source: 'SCHEDULE',
                action: 'WATER_NOW',
                payload: { duration_sec: Number(cfg.duration_sec || state.pump_duration_sec || 5) },
              });
            }
          }
        }

        if (sch.device_key === 'feeder' && Array.isArray(cfg.slots) && cfg.slots.includes(hhmm)) {
          const slotKey = `${dateKey}_${hhmm}`;
          if (sch.last_triggered_slot !== slotKey) {
            await pool.query('UPDATE schedules SET last_triggered_slot = $1 WHERE device_key = $2', [slotKey, 'feeder']);
            if (state.feeder_mode === 'MANUAL') {
              await securityService.createEvent({
                event_type: 'SYSTEM',
                severity: 'INFO',
                message: `Bỏ qua lịch cho cá ăn ${hhmm} vì bộ cho ăn đang ở chế độ MANUAL`,
              });
            } else if (
              state.last_feed_at &&
              Number.isFinite(new Date(state.last_feed_at).getTime()) &&
              Date.now() - new Date(state.last_feed_at).getTime() < Number(cfg.min_interval_min || 0) * 60 * 1000
            ) {
              const remainingMin = Math.ceil(
                (Number(cfg.min_interval_min || 0) * 60 * 1000 - (Date.now() - new Date(state.last_feed_at).getTime())) / 60000
              );
              await securityService.createEvent({
                event_type: 'SYSTEM',
                severity: 'INFO',
                message: `Bỏ qua lịch cho cá ăn ${hhmm} để đảm bảo khoảng cách tối thiểu ${cfg.min_interval_min} phút (còn khoảng ${remainingMin} phút)`,
              });
            } else {
              console.log(`[Schedule] Kích hoạt cho cá ăn tự động lúc ${hhmm} (${slotKey})`);
              await commandManager.dispatch({
                source: 'SCHEDULE',
                action: 'FEED_NOW',
                payload: { scheduled_slot: slotKey },
              });
            }
          }
        }
      }
    } catch (err) {
      console.error('[Schedule Service]', err.message);
    }
  });
}

module.exports = {
  listSchedules,
  updateSchedule,
  validateScheduleUpdate,
  getNextFeedAt,
  startScheduler,
};
