import React, { useState, useEffect } from 'react';
import { Droplets, Sliders, Play } from 'lucide-react';
import { scheduleApi } from '../../services/apiClient';
import ScheduleDaysField, { ALL_DAYS } from '../shared/ScheduleDaysField';

export default function GardenView({ state, schedule, onCommand, onRefresh }) {
  const [threshold, setThreshold] = useState(state?.soil_threshold || 35);
  const [duration, setDuration] = useState(state?.pump_duration_sec || 5);
  const [enabled, setEnabled] = useState(true);
  const [slotsText, setSlotsText] = useState('07:00, 17:30');
  const [days, setDays] = useState(ALL_DAYS);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleMessage, setScheduleMessage] = useState('');
  const [scheduleError, setScheduleError] = useState('');

  useEffect(() => {
    if (state) {
      setThreshold(state.soil_threshold);
      setDuration(state.pump_duration_sec);
    }
  }, [state]);

  useEffect(() => {
    if (schedule) {
      setEnabled(schedule.enabled);
      setSlotsText((schedule.config?.slots || ['07:00', '17:30']).join(', '));
      setDays(schedule.config?.days || ALL_DAYS);
    }
  }, [schedule]);

  const handleSaveSchedule = async (e) => {
    e.preventDefault();
    setScheduleMessage('');
    setScheduleError('');
    const slots = slotsText.split(',').map((s) => s.trim());
    if (!slots.length || slots.some((slot) => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot))) {
      setScheduleError('Nhập các mốc giờ hợp lệ theo dạng HH:MM, cách nhau bằng dấu phẩy.');
      return;
    }
    if (new Set(slots).size !== slots.length) {
      setScheduleError('Mỗi mốc giờ chỉ được nhập một lần.');
      return;
    }
    if (enabled && days.length === 0) {
      setScheduleError('Chọn ít nhất một ngày hoặc tắt lịch.');
      return;
    }
    setSavingSchedule(true);
    try {
      const result = await scheduleApi.update('watering', {
        enabled,
        config: { ...(schedule?.config || {}), days, only_when_dry: true, slots, duration_sec: duration },
      });
      setScheduleMessage(result.mqtt_publish_queued === false
        ? 'Đã lưu lịch tại WebServer; chưa gửi được vì Gateway đang ngoại tuyến.'
        : 'Đã lưu lịch và xếp gửi qua MQTT local; chưa có ACK từ thiết bị.');
      await onRefresh();
    } catch (error) {
      setScheduleError(error.message || 'Không lưu được lịch tưới.');
    } finally {
      setSavingSchedule(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Droplets className="h-6 w-6 text-emerald-600" />
            <h3 className="text-lg font-semibold text-slate-800">Tưới cây tự động (UC2 & UC3)</h3>
          </div>
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
            Độ ẩm: {state?.soil_percent}% (RAW {state?.soil_raw})
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <button
            onClick={() => onCommand('SET_WATERING_MODE', { mode: 'AUTO' })}
            className={`rounded-lg py-2 text-sm font-semibold border ${
              state?.watering_mode === 'AUTO' ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white text-slate-700'
            }`}
          >
            AUTO (Theo độ ẩm)
          </button>
          <button
            onClick={() => onCommand('SET_WATERING_MODE', { mode: 'MANUAL' })}
            className={`rounded-lg py-2 text-sm font-semibold border ${
              state?.watering_mode === 'MANUAL' ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-700'
            }`}
          >
            MANUAL (Thủ công)
          </button>
        </div>

        <div className="space-y-3 border-t border-slate-100 pt-4">
          <div>
            <div className="flex justify-between text-xs font-medium text-slate-700">
              <span>Ngưỡng đất khô kích hoạt bơm:</span>
              <strong>{threshold}%</strong>
            </div>
            <input type="range" min="15" max="70" value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} className="w-full mt-1" />
          </div>
          <div>
            <div className="flex justify-between text-xs font-medium text-slate-700">
              <span>Thời lượng giới hạn mỗi đợt tưới:</span>
              <strong>{duration} giây</strong>
            </div>
            <input type="range" min="2" max="15" value={duration} onChange={(e) => setDuration(Number(e.target.value))} className="w-full mt-1" />
          </div>
          <button
            onClick={() => onCommand('UPDATE_CONFIG', { soil_threshold: threshold, pump_duration_sec: duration })}
            className="w-full rounded-lg border border-slate-300 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cập nhật ngưỡng & thời lượng
          </button>
        </div>

        <button
          onClick={() => onCommand('WATER_NOW', { duration_sec: duration })}
          disabled={state?.pump_state === 'ON'}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 py-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <Play className="h-4 w-4" />
          {state?.pump_state === 'ON' ? 'Bơm đang chạy...' : `Tưới ngay (${duration} giây)`}
        </button>
      </div>

      <form onSubmit={handleSaveSchedule} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sliders className="h-5 w-5 text-emerald-600" />
            <h3 className="text-lg font-semibold text-slate-800">Lập lịch tưới cây (UC4)</h3>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Bật lịch
          </label>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 mb-1">Các khung giờ tưới trong ngày (HH:MM)</label>
          <input type="text" value={slotsText} onChange={(e) => setSlotsText(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <p className="mt-1.5 text-xs text-slate-500">Chỉ bơm khi độ ẩm đất thực tế thấp hơn ngưỡng đã cài để tránh úng.</p>
        </div>

        <ScheduleDaysField days={days} onChange={setDays} disabled={savingSchedule} />

        {scheduleError && <p role="alert" className="text-xs text-rose-600">{scheduleError}</p>}
        {scheduleMessage && <p role="status" className="text-xs text-emerald-700">{scheduleMessage}</p>}

        <button type="submit" disabled={savingSchedule} className="w-full rounded-lg bg-slate-800 py-2.5 text-sm font-semibold text-white hover:bg-slate-900 disabled:opacity-60">
          {savingSchedule ? 'Đang lưu...' : 'Lưu lịch tưới cây'}
        </button>
      </form>
    </div>
  );
}
