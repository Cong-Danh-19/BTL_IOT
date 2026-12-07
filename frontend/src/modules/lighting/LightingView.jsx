import React, { useState, useEffect } from 'react';
import { Lightbulb, CalendarClock } from 'lucide-react';
import { scheduleApi } from '../../services/apiClient';
import ScheduleDaysField, { ALL_DAYS } from '../shared/ScheduleDaysField';

export default function LightingView({ state, schedule, onCommand, onRefresh }) {
  const isOn = state?.light_state === 'ON';
  const [enabled, setEnabled] = useState(true);
  const [onTime, setOnTime] = useState('18:00');
  const [offTime, setOffTime] = useState('22:30');
  const [days, setDays] = useState(ALL_DAYS);
  const [saving, setSaving] = useState(false);
  const [scheduleMessage, setScheduleMessage] = useState('');
  const [scheduleError, setScheduleError] = useState('');

  useEffect(() => {
    if (schedule) {
      setEnabled(schedule.enabled);
      setOnTime(schedule.config?.on_time || '18:00');
      setOffTime(schedule.config?.off_time || '22:30');
      setDays(schedule.config?.days || ALL_DAYS);
    }
  }, [schedule]);

  const handleSave = async (e) => {
    e.preventDefault();
    setScheduleMessage('');
    setScheduleError('');
    if (onTime === offTime) {
      setScheduleError('Giờ bật và giờ tắt phải khác nhau.');
      return;
    }
    if (enabled && days.length === 0) {
      setScheduleError('Chọn ít nhất một ngày hoặc tắt lịch.');
      return;
    }
    setSaving(true);
    try {
      const result = await scheduleApi.update('light', {
        enabled,
        config: { ...(schedule?.config || {}), days, on_time: onTime, off_time: offTime },
      });
      setScheduleMessage(result.mqtt_publish_queued === false
        ? 'Đã lưu lịch tại WebServer; chưa gửi được vì Gateway đang ngoại tuyến.'
        : 'Đã lưu lịch và xếp gửi qua MQTT local; chưa có ACK từ thiết bị.');
      await onRefresh();
    } catch (error) {
      setScheduleError(error.message || 'Không lưu được lịch đèn.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-3">
          <div className={`rounded-xl p-3 ${isOn ? 'bg-amber-100 text-amber-600' : 'bg-slate-100 text-slate-400'}`}>
            <Lightbulb className="h-7 w-7" />
          </div>
          <div>
            <h3 className="text-lg font-semibold text-slate-800">Nhóm 3 đèn LED trong nhà (UC2)</h3>
            <p className="text-sm text-slate-500">Điều khiển đồng bộ cả 3 LED — phản ánh trạng thái thật</p>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-between rounded-lg bg-slate-50 p-4">
          <span className="text-sm font-medium text-slate-700">Trạng thái thực tế:</span>
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${isOn ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-700'}`}>
            {isOn ? 'ĐANG BẬT (ON)' : 'ĐANG TẮT (OFF)'}
          </span>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <button onClick={() => onCommand('SET_LIGHT', { state: 'ON' })} className="rounded-lg bg-amber-500 py-2.5 text-sm font-semibold text-white hover:bg-amber-600">
            Bật cả 3 LED
          </button>
          <button onClick={() => onCommand('SET_LIGHT', { state: 'OFF' })} className="rounded-lg bg-slate-700 py-2.5 text-sm font-semibold text-white hover:bg-slate-800">
            Tắt cả 3 LED
          </button>
        </div>
      </div>

      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-indigo-600" />
            <h3 className="text-lg font-semibold text-slate-800">Lịch bật/tắt đèn (UC4)</h3>
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4" />
            Kích hoạt
          </label>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Giờ tự động BẬT</label>
            <input type="time" value={onTime} onChange={(e) => setOnTime(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Giờ tự động TẮT</label>
            <input type="time" value={offTime} onChange={(e) => setOffTime(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
        </div>

        <div className="mt-4">
          <ScheduleDaysField days={days} onChange={setDays} disabled={saving} />
        </div>

        {scheduleError && <p role="alert" className="mt-3 text-xs text-rose-600">{scheduleError}</p>}
        {scheduleMessage && <p role="status" className="mt-3 text-xs text-emerald-700">{scheduleMessage}</p>}

        <button type="submit" disabled={saving} className="mt-6 w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700">
          {saving ? 'Đang lưu...' : 'Lưu lịch chiếu sáng'}
        </button>
      </form>
    </div>
  );
}
