import React, { useState, useEffect } from 'react';
import { Fish, CalendarClock } from 'lucide-react';
import { scheduleApi } from '../../services/apiClient';
import ScheduleDaysField, { ALL_DAYS } from '../shared/ScheduleDaysField';

export default function FishFeederView({ state, schedule, onCommand, onRefresh }) {
  const [slotsText, setSlotsText] = useState('08:00, 18:00');
  const [days, setDays] = useState(ALL_DAYS);
  const [scheduleEnabled, setScheduleEnabled] = useState(true);
  const [minInterval, setMinInterval] = useState(60);
  const [cooldown, setCooldown] = useState(state?.feed_cooldown_sec || 30);
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleMessage, setScheduleMessage] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);

  useEffect(() => {
    if (state?.feed_cooldown_sec) setCooldown(state.feed_cooldown_sec);
  }, [state?.feed_cooldown_sec]);

  useEffect(() => {
    if (schedule) {
      setSlotsText((schedule.config?.slots || ['08:00', '18:00']).join(', '));
      setDays(schedule.config?.days || ALL_DAYS);
      setScheduleEnabled(schedule.enabled !== false);
      setMinInterval(schedule.config?.min_interval_min ?? 60);
    }
  }, [schedule]);

  const handleSave = async (e) => {
    e.preventDefault();
    const slots = slotsText.split(',').map((s) => s.trim());
    if (scheduleEnabled && (!slots.length || slots.some((s) => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)))) {
      setScheduleError('Nhập các mốc giờ hợp lệ theo dạng HH:MM, cách nhau bằng dấu phẩy.');
      return;
    }
    if (scheduleEnabled && new Set(slots).size !== slots.length) {
      setScheduleError('Mỗi mốc giờ chỉ được nhập một lần.');
      return;
    }
    if (scheduleEnabled && days.length === 0) {
      setScheduleError('Chọn ít nhất một ngày hoặc tắt lịch.');
      return;
    }

    setScheduleError('');
    setScheduleMessage('');
    setSavingSchedule(true);
    try {
      const result = await scheduleApi.update('feeder', {
        enabled: scheduleEnabled,
        config: { ...(schedule?.config || {}), days, slots, min_interval_min: minInterval },
      });
      setScheduleMessage(result.mqtt_publish_queued === false
        ? 'Đã lưu lịch tại WebServer; chưa gửi được vì Gateway đang ngoại tuyến.'
        : 'Đã lưu lịch và xếp gửi qua MQTT local; chưa có ACK từ thiết bị.');
      await onRefresh();
    } catch (error) {
      setScheduleError(error.message || 'Không lưu được lịch cho cá ăn.');
    } finally {
      setSavingSchedule(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-orange-100 p-3 text-orange-600">
            <Fish className="h-7 w-7" />
          </div>
          <div>
            <h3 className="text-lg font-semibold text-slate-800">Bộ cho cá ăn (UC2 & UC3)</h3>
            <p className="text-sm text-slate-500">Chai + đĩa xoay servo — kêu 4 tiếng buzzer khi thực thi</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-4 text-sm">
          <div>
            <span className="text-xs text-slate-500 block">Lần cho ăn gần nhất</span>
            <strong className="text-slate-800">
              {state?.last_feed_at ? new Date(state.last_feed_at).toLocaleString('vi-VN') : 'Chưa ghi nhận'}
            </strong>
          </div>
          <div>
            <span className="text-xs text-slate-500 block">Lần kế tiếp dự kiến</span>
            <strong className="text-orange-600">
              {state?.next_feed_at ? new Date(state.next_feed_at).toLocaleString('vi-VN') : 'Theo lịch đặt'}
            </strong>
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs font-medium text-slate-700">Chế độ cho ăn</p>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              aria-pressed={state?.feeder_mode !== 'MANUAL'}
              onClick={() => onCommand('SET_FEEDER_MODE', { mode: 'AUTO' })}
              className={`rounded-lg border py-2 text-sm font-semibold ${
                state?.feeder_mode !== 'MANUAL' ? 'border-orange-500 bg-orange-500 text-white' : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              AUTO (Theo lịch)
            </button>
            <button
              type="button"
              aria-pressed={state?.feeder_mode === 'MANUAL'}
              onClick={() => onCommand('SET_FEEDER_MODE', { mode: 'MANUAL' })}
              className={`rounded-lg border py-2 text-sm font-semibold ${
                state?.feeder_mode === 'MANUAL' ? 'border-slate-700 bg-slate-700 text-white' : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              MANUAL
            </button>
          </div>
          <p className="mt-1 text-xs text-slate-500">Ở MANUAL, lịch tự động tạm bỏ qua; nút “Cho ăn ngay” vẫn dùng được.</p>
        </div>

        <div className="border-t border-slate-100 pt-3">
          <label className="block text-xs font-medium text-slate-700">
            Khoảng nghỉ chống cho ăn lặp: <strong>{cooldown} giây</strong>
          </label>
          <div className="mt-1.5 flex items-center gap-3">
            <input type="range" min="10" max="120" value={cooldown} onChange={(e) => setCooldown(Number(e.target.value))} className="flex-1" />
            <button
              onClick={() => onCommand('UPDATE_CONFIG', { feed_cooldown_sec: cooldown })}
              className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Lưu
            </button>
          </div>
        </div>

        <button
          onClick={() => onCommand('FEED_NOW', { portion: 1 })}
          disabled={state?.feeder_state === 'FEEDING'}
          className="w-full rounded-lg bg-orange-500 py-3 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
        >
          {state?.feeder_state === 'FEEDING' ? 'Servo đang xoay xả hạt...' : 'Cho ăn ngay (Manual)'}
        </button>
      </div>

      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-orange-600" />
            <h3 className="text-lg font-semibold text-slate-800">Lịch cho cá ăn (UC4)</h3>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={scheduleEnabled} onChange={(e) => setScheduleEnabled(e.target.checked)} />
            Bật lịch
          </label>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Khung giờ cho ăn hằng ngày (HH:MM)</label>
          <input type="text" value={slotsText} onChange={(e) => setSlotsText(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <p className="mt-1.5 text-xs text-slate-500">Lịch chạy ở chế độ AUTO và lưu mốc đã chạy để tránh lặp sau khi khởi động lại.</p>
        </div>

        <label className="block text-xs font-semibold text-slate-600">
          Khoảng cách tối thiểu giữa hai lần theo lịch (phút)
          <input type="number" min="0" max="1440" step="1" value={minInterval} onChange={(e) => setMinInterval(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
        </label>

        <ScheduleDaysField days={days} onChange={setDays} disabled={savingSchedule} />

        {scheduleError && <p role="alert" className="text-xs text-rose-600">{scheduleError}</p>}
        {scheduleMessage && <p role="status" className="text-xs text-emerald-700">{scheduleMessage}</p>}

        <button type="submit" disabled={savingSchedule} className="w-full rounded-lg bg-slate-800 py-2.5 text-sm font-semibold text-white hover:bg-slate-900 disabled:opacity-60">
          {savingSchedule ? 'Đang lưu...' : 'Lưu lịch cho cá ăn'}
        </button>
      </form>
    </div>
  );
}
