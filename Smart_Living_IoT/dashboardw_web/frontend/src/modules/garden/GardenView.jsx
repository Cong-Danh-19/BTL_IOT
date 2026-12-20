import React from 'react';

import {
  Droplets,
  Sprout,
  Power,
  AlertTriangle,
} from 'lucide-react';

function formatValue(value, unit = '') {
  return value === null ||
    value === undefined ||
    value === ''
    ? '—'
    : `${value}${unit}`;
}

function formatTime(value) {
  if (!value) return '—';

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('vi-VN');
}

function DataItem({ label, value }) {
  return (
    <div className="rounded-lg bg-slate-50 p-4">
      <p className="text-xs text-slate-500">
        {label}
      </p>

      <p className="mt-2 font-bold text-slate-900">
        {value}
      </p>
    </div>
  );
}

export default function GardenView({
  state = {},
  onCommand,
  disabled,
  capabilities = {},
}) {
  const moisture =
    state.soil_percent == null ||
    state.soil_percent === ''
      ? null
      : Number(state.soil_percent);

  const validMoisture =
    Number.isFinite(moisture) &&
    moisture >= 0 &&
    moisture <= 100;

  const pumpOn = state.pump_state === 'ON';

  const manualMode =
    state.watering_mode === 'MANUAL';

  const soilStatus =
    state.soil_dry === true
      ? 'DRY'
      : state.soil_dry === false
      ? 'NOT DRY'
      : 'UNKNOWN';

  return (
    <div className="space-y-6">

      <div>
        <h2 className="text-xl font-bold text-slate-900">
          Smart Garden
        </h2>

        <p className="mt-1 text-sm text-slate-500">
          Giám sát đất và điều khiển bơm tưới cây.
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">

        <div className="rounded-xl border bg-white p-6 shadow-sm">

          <div className="flex items-center gap-3">

            <Sprout className="h-8 w-8 text-emerald-600" />

            <h3 className="font-semibold">
              Soil Moisture Sensor
            </h3>

          </div>

          <p className="mt-5 text-4xl font-bold text-slate-900">
            {validMoisture
              ? `${moisture.toFixed(1)}%`
              : '—'}
          </p>

          <div className="mt-4 h-4 overflow-hidden rounded-full bg-slate-200">

            {validMoisture && (
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${moisture}%` }}
              />
            )}

          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">

            <DataItem
              label="ADC RAW"
              value={formatValue(state.soil_raw)}
            />

            <DataItem
              label="Soil State"
              value={soilStatus}
            />

            <DataItem
              label="Dry Threshold RAW"
              value={formatValue(state.soil_dry_raw)}
            />

            <DataItem
              label="Wet Threshold RAW"
              value={formatValue(state.soil_wet_raw)}
            />

          </div>

          {state.soil_dry === true && (
            <div className="mt-4 flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">

              <AlertTriangle className="h-5 w-5 shrink-0" />

              YoloUNO báo đất đang khô.

            </div>
          )}

        </div>

        <div className="rounded-xl border bg-white p-6 shadow-sm">

          <div className="flex items-center gap-3">

            <Droplets className="h-8 w-8 text-sky-600" />

            <h3 className="font-semibold">
              Water Pump
            </h3>

          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">

            <DataItem
              label="Pump State"
              value={state.pump_state || 'UNKNOWN'}
            />

            <DataItem
              label="Watering Mode"
              value={state.watering_mode || 'UNKNOWN'}
            />

            <DataItem
              label="Tổng thời gian tưới hôm nay"
              value={formatValue(state.water_today_s, 's')}
            />

            <DataItem
              label="AUTO Duration"
              value={formatValue(state.pump_auto_s, 's')}
            />

          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">

            {['AUTO', 'MANUAL'].map((mode) => (
              <button
                key={mode}
                disabled={
                  disabled ||
                  capabilities.pump_control !== true ||
                  state.watering_mode === mode
                }
                onClick={() =>
                  onCommand('SET_WATERING_MODE', {
                    mode,
                  })
                }
                className={`rounded-lg py-3 text-sm font-semibold text-white disabled:opacity-40 ${
                  state.watering_mode === mode
                    ? 'bg-emerald-600'
                    : 'bg-slate-700'
                }`}
              >
                {mode}
              </button>
            ))}

          </div>

          <div className="mt-3 grid grid-cols-2 gap-3">

            <button
              disabled={
                disabled ||
                capabilities.pump_control !== true ||
                !manualMode ||
                state.pump_state !== 'OFF'
              }
              onClick={() =>
                onCommand('WATER_NOW', {
                  duration_sec: 5,
                })
              }
              className="rounded-lg bg-sky-600 py-3 font-semibold text-white disabled:opacity-40"
            >
              Tưới 5 giây
            </button>

            <button
              disabled={
                disabled ||
                capabilities.pump_stop !== true ||
                !pumpOn
              }
              onClick={() =>
                onCommand('PUMP_STOP', {})
              }
              className="flex items-center justify-center gap-2 rounded-lg bg-rose-600 py-3 font-semibold text-white disabled:opacity-40"
            >

              <Power className="h-4 w-4" />

              Dừng bơm

            </button>

          </div>

          <p className="mt-4 text-xs text-slate-500">
            Lần tưới gần nhất:
            {' '}
            {formatTime(state.last_water_at)}
          </p>

        </div>
      </div>

      <div className="rounded-xl border bg-white p-6 shadow-sm">

        <h3 className="font-semibold text-slate-900">
          Automatic Watering Logic
        </h3>

        <div className="mt-4 grid gap-3 md:grid-cols-2">

          <div className="rounded-lg bg-emerald-50 p-4">

            <strong className="text-emerald-800">
              AUTO MODE
            </strong>

            <p className="mt-2 text-sm text-emerald-900">
              YoloUNO điều khiển bơm dựa trên cảm biến đất
              và các điều kiện bảo vệ trong firmware.
              Backend không tự phát lệnh tưới định kỳ.
            </p>

          </div>

          <div className="rounded-lg bg-sky-50 p-4">

            <strong className="text-sky-800">
              MANUAL MODE
            </strong>

            <p className="mt-2 text-sm text-sky-900">
              Cho phép gửi lệnh tưới 5 giây và dừng bơm.
              Kết quả thực tế phụ thuộc vào phản hồi và
              trạng thái từ YoloUNO.
            </p>

          </div>
        </div>

        <p className="mt-4 text-sm text-slate-500">
          Chức năng lập lịch tưới theo khung giờ chưa được
          firmware hiện tại hỗ trợ.
        </p>

      </div>
    </div>
  );
}
