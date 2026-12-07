import React, { useState } from 'react';
import {
  Lightbulb, DoorOpen, Droplets, Fish, Thermometer, Radar,
  AlertTriangle, CheckCircle2, Play, Clock, KeyRound
} from 'lucide-react';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine
} from 'recharts';

export default function OverviewView({ state, telemetry, onCommand }) {
  const [doorPin, setDoorPin] = useState('');

  if (!state) return null;

  const isLightOn = state.light_state === 'ON';
  const isDoorOpen = state.door_state === 'OPEN';
  const isPumpOn = state.pump_state === 'ON';
  const isFeeding = state.feeder_state === 'FEEDING';
  const hasVisitor = state.visitor_alert === 'DETECTED';
  const soilBelowThreshold = Number(state.soil_percent) < Number(state.soil_threshold);

  const chartData = (telemetry || []).map((t) => ({
    time: new Date(t.recorded_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    soil: Number(t.soil_percent),
    temp: Number(t.temperature_c),
  }));

  const handleDoorUnlock = (e) => {
    e.preventDefault();
    if (!doorPin.trim() || isDoorOpen) return;
    onCommand('UNLOCK_DOOR', { pin: doorPin.trim() });
    setDoorPin('');
  };

  return (
    <div className="space-y-6">
      {hasVisitor && (
        <div className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 shadow-sm">
          <AlertTriangle className="h-6 w-6 text-amber-600 shrink-0" />
          <div>
            <p className="font-semibold">Cảnh báo HC-SR04: Phát hiện có người / vật thể trước cửa!</p>
            <p className="text-sm text-amber-800">
              Khoảng cách đo được: <strong>{state.distance_cm} cm</strong> (Buzzer đã kêu 5 tiếng cảnh báo)
            </p>
          </div>
        </div>
      )}

      {soilBelowThreshold && (
        <div role="status" className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 shadow-sm">
          <AlertTriangle className="h-6 w-6 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">Cảnh báo đất khô</p>
            <p className="text-sm">Độ ẩm đất {state.soil_percent}% thấp hơn ngưỡng tưới {state.soil_threshold}%.</p>
          </div>
        </div>
      )}

      {/* UC1: 4 the giam sat cam bien */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Độ ẩm đất (Hiệu chuẩn)</span>
            <Droplets className="h-5 w-5 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-slate-900">{state.soil_percent}%</span>
            <span className="text-xs text-slate-400">RAW: {state.soil_raw}</span>
          </div>
          <p className="mt-2 text-xs text-slate-500">Ngưỡng AUTO: <strong>&lt; {state.soil_threshold}%</strong></p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Nhiệt độ & Độ ẩm KK</span>
            <Thermometer className="h-5 w-5 text-rose-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-slate-900">{state.temperature_c}°C</span>
            <span className="text-sm font-medium text-sky-600">{state.humidity_c}% RH</span>
          </div>
          <p className="mt-2 text-xs text-slate-500">Chỉ hiển thị khi mô hình có cảm biến nhiệt độ/độ ẩm không khí.</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Ultrasonic trước cửa</span>
            <Radar className="h-5 w-5 text-indigo-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-slate-900">{state.distance_cm} cm</span>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Trạng thái: {hasVisitor ? <span className="font-semibold text-amber-600">Có vật thể</span> : 'An toàn'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500">Cho cá ăn (Servo đĩa)</span>
            <Clock className="h-5 w-5 text-amber-500" />
          </div>
          <div className="mt-2 text-sm font-semibold text-slate-800">
            Gần nhất: {state.last_feed_at ? new Date(state.last_feed_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'Chưa có'}
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Kế tiếp: <strong>{state.next_feed_at ? new Date(state.next_feed_at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'Theo lịch'}</strong>
          </p>
        </div>
      </div>

      {/* UC2: 4 khoi dieu khien thiet bi 2 chieu */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-800">Đèn trong nhà (3 LED)</h3>
              <div className={`rounded-full p-2 ${isLightOn ? 'bg-amber-100 text-amber-600' : 'bg-slate-100 text-slate-400'}`}>
                <Lightbulb className="h-5 w-5" />
              </div>
            </div>
            <p className="mt-2 text-sm text-slate-500">
              Trạng thái: <strong className={isLightOn ? 'text-emerald-600' : 'text-slate-700'}>{state.light_state}</strong>
            </p>
          </div>
          <button
            onClick={() => onCommand('SET_LIGHT', { state: isLightOn ? 'OFF' : 'ON' })}
            className={`mt-4 w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition ${
              isLightOn ? 'bg-slate-700 hover:bg-slate-800' : 'bg-amber-500 hover:bg-amber-600'
            }`}
          >
            {isLightOn ? 'Tắt nhóm 3 LED' : 'Bật nhóm 3 LED'}
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-800">Cửa thông minh</h3>
              <div className={`rounded-full p-2 ${isDoorOpen ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-500'}`}>
                <DoorOpen className="h-5 w-5" />
              </div>
            </div>
            <p className="mt-2 text-sm text-slate-500">
              Trạng thái: <strong className={isDoorOpen ? 'text-emerald-600' : 'text-slate-700'}>{isDoorOpen ? 'ĐANG MỞ' : 'ĐÃ ĐÓNG'}</strong>
            </p>
            <p className="text-xs text-slate-400 mt-1">Tự đóng sau {state.auto_close_seconds}s</p>
          </div>
          <form onSubmit={handleDoorUnlock} className="mt-4 flex gap-2">
            <div className="relative flex-1">
              <KeyRound className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="password"
                value={doorPin}
                onChange={(e) => setDoorPin(e.target.value)}
                required
                autoComplete="off"
                disabled={isDoorOpen}
                placeholder="Nhập PIN..."
                className="w-full rounded-lg border border-slate-300 py-2 pl-8 pr-2 text-sm disabled:bg-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={isDoorOpen || !doorPin.trim()}
              className="rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
            >
              {isDoorOpen ? 'Đang mở' : 'Mở'}
            </button>
          </form>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-800">Tưới cây ({state.watering_mode})</h3>
              <div className={`rounded-full p-2 ${isPumpOn ? 'bg-sky-100 text-sky-600' : 'bg-slate-100 text-slate-500'}`}>
                <Droplets className="h-5 w-5" />
              </div>
            </div>
            <p className="mt-2 text-sm text-slate-500">
              Bơm nước: <strong className={isPumpOn ? 'text-sky-600' : 'text-slate-700'}>{state.pump_state}</strong>
            </p>
            <p className="text-xs text-slate-400 mt-1">Thời lượng mỗi đợt: {state.pump_duration_sec}s</p>
          </div>
          <button
            onClick={() => onCommand('WATER_NOW', { duration_sec: state.pump_duration_sec })}
            disabled={isPumpOn}
            className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            {isPumpOn ? 'Đang tưới...' : 'Tưới ngay'}
          </button>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-800">Bộ cho cá ăn</h3>
              <div className={`rounded-full p-2 ${isFeeding ? 'bg-orange-100 text-orange-600' : 'bg-slate-100 text-slate-500'}`}>
                <Fish className="h-5 w-5" />
              </div>
            </div>
            <p className="mt-2 text-sm text-slate-500">
              Trạng thái: <strong>{isFeeding ? 'Đang xả hạt...' : 'Sẵn sàng'}</strong>
            </p>
            <p className="text-xs text-slate-400 mt-1">Nghỉ tối thiểu {state.feed_cooldown_sec}s</p>
          </div>
          <button
            onClick={() => onCommand('FEED_NOW', { portion: 1 })}
            disabled={isFeeding}
            className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-orange-600 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {isFeeding ? 'Đang thả hạt...' : 'Cho ăn ngay'}
          </button>
        </div>
      </div>

      {/* Bieu do lich su */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-800">Biểu đồ Độ ẩm đất (%) & Nhiệt độ (°C)</h3>
            <p className="text-xs text-slate-500">Dữ liệu lưu trữ trong PostgreSQL từ YoloUNO → N16R8 → WebServer</p>
          </div>
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
            Ngưỡng đất khô {state.soil_threshold}%
          </span>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="time" tick={{ fontSize: 12 }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
              <Tooltip />
              <ReferenceLine y={Number(state.soil_threshold)} stroke="#ef4444" strokeDasharray="4 4" />
              <Area type="monotone" dataKey="soil" name="Độ ẩm đất (%)" stroke="#10b981" fill="#d1fae5" strokeWidth={2} />
              <Area type="monotone" dataKey="temp" name="Nhiệt độ (°C)" stroke="#f43f5e" fill="#ffe4e6" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
