import React from 'react';

import {
  Lightbulb,
  DoorOpen,
  Droplets,
  Fish,
  Thermometer,
  Radar,
  AlertTriangle,
  Activity,
} from 'lucide-react';

import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';

// ======================================================
// FORMAT HELPERS
// ======================================================

function numericValue(value) {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    typeof value === 'boolean'
  ) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : null;
}

function formatValue(value, unit = '', digits = 1) {
  const number = numericValue(value);

  return number === null
    ? '—'
    : `${number.toFixed(digits)}${unit}`;
}

function formatTime(value) {
  if (!value) return '—';

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('vi-VN');
}

// ======================================================
// UI COMPONENTS
// ======================================================

function SensorCard({
  icon: Icon,
  title,
  value,
  detail,
  color = 'text-indigo-600',
}) {
  return (
    <div className="rounded-xl border bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">
          {title}
        </p>

        <Icon className={`h-5 w-5 ${color}`} />
      </div>

      <p className="mt-3 text-3xl font-bold text-slate-900">
        {value}
      </p>

      <p className="mt-2 text-xs text-slate-500">
        {detail}
      </p>
    </div>
  );
}

function DeviceCard({
  icon: Icon,
  title,
  status,
  detail,
  children,
}) {
  return (
    <div className="flex flex-col justify-between rounded-xl border bg-white p-5 shadow-sm">

      <div>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-slate-800">
            {title}
          </h3>

          <Icon className="h-5 w-5 text-indigo-600" />
        </div>

        <p className="mt-3 text-xl font-bold text-slate-900">
          {status || 'UNKNOWN'}
        </p>

        <p className="mt-2 text-xs text-slate-500">
          {detail}
        </p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {children}
      </div>

    </div>
  );
}

function CommandButton({
  children,
  disabled,
  onClick,
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className="flex-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

// ======================================================
// OVERVIEW
// ======================================================

export default function OverviewView({
  state = {},
  telemetry = [],
  onCommand,
  disabled,
  capabilities = {},
  mode,
}) {
  const chartData = [...telemetry]

    .filter((item) =>
      item.data_origin === mode &&
      item.recorded_at &&
      !Number.isNaN(
        new Date(item.recorded_at).getTime()
      )
    )

    .sort((a, b) =>
      new Date(a.recorded_at) -
      new Date(b.recorded_at)
    )

    .map((item) => ({
      time: new Date(
        item.recorded_at
      ).toLocaleTimeString('vi-VN'),

      soil: numericValue(item.soil_percent),
      temperature: numericValue(item.temperature_c),
      humidity: numericValue(item.humidity_c),
    }));

  return (
    <div className="space-y-6">

      <div className="flex items-center gap-3">
        <Activity className="h-6 w-6 text-indigo-600" />

        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Tổng quan hệ thống
          </h2>

          <p className="text-sm text-slate-500">
            Nguồn dữ liệu: {mode || 'UNKNOWN'}
          </p>
        </div>
      </div>

      {state.visitor_alert === 'DETECTED' && (
        <div className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900">

          <AlertTriangle className="h-6 w-6" />

          <div>
            <strong>Phát hiện vật thể trước cửa</strong>

            <p className="text-sm">
              Khoảng cách:
              {' '}
              {formatValue(state.distance_cm, ' cm')}
            </p>
          </div>
        </div>
      )}

      {state.soil_dry === true && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          YoloUNO báo trạng thái đất khô.
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">

        <SensorCard
          icon={Thermometer}
          title="Nhiệt độ không khí"
          value={formatValue(state.temperature_c, ' °C')}
          detail="DHT20"
          color="text-rose-500"
        />

        <SensorCard
          icon={Droplets}
          title="Độ ẩm không khí"
          value={formatValue(state.humidity_c, ' %RH')}
          detail="DHT20"
          color="text-sky-600"
        />

        <SensorCard
          icon={Droplets}
          title="Độ ẩm đất"
          value={formatValue(state.soil_percent, '%')}
          detail={`ADC RAW: ${formatValue(state.soil_raw, '', 0)}`}
          color="text-emerald-600"
        />

        <SensorCard
          icon={Radar}
          title="Khoảng cách"
          value={formatValue(state.distance_cm, ' cm')}
          detail="HC-SR04"
        />

      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">

        <DeviceCard
          icon={Lightbulb}
          title="Đèn trong nhà"
          status={state.light_state}
          detail={`Mode: ${state.light_mode || 'UNKNOWN'}`}
        >
          <CommandButton
            disabled={
              disabled ||
              capabilities.light_control !== true
            }
            onClick={() =>
              onCommand('SET_LIGHT', { state: 'ON' })
            }
          >
            Bật
          </CommandButton>

          <CommandButton
            disabled={
              disabled ||
              capabilities.light_control !== true
            }
            onClick={() =>
              onCommand('SET_LIGHT', { state: 'OFF' })
            }
          >
            Tắt
          </CommandButton>
        </DeviceCard>

        <DeviceCard
          icon={DoorOpen}
          title="Cửa thông minh"
          status={state.door_state}
          detail="RFID và nút vật lý"
        >
          <CommandButton
            disabled={disabled || state.door_state !== 'OPEN'}
            onClick={() =>
              onCommand('CLOSE_DOOR', {})
            }
          >
            Đóng cửa
          </CommandButton>
        </DeviceCard>

        <DeviceCard
          icon={Droplets}
          title="Bơm tưới cây"
          status={state.pump_state}
          detail={`Mode: ${state.watering_mode || 'UNKNOWN'}`}
        >
          <CommandButton
            disabled={
              disabled ||
              capabilities.pump_control !== true ||
              state.pump_state !== 'OFF' ||
              state.watering_mode !== 'MANUAL'
            }
            onClick={() =>
              onCommand('WATER_NOW', {
                duration_sec: 5,
              })
            }
          >
            Tưới 5s
          </CommandButton>

          <CommandButton
            disabled={
              disabled ||
              capabilities.pump_stop !== true ||
              state.pump_state !== 'ON'
            }
            onClick={() =>
              onCommand('PUMP_STOP', {})
            }
          >
            Dừng
          </CommandButton>
        </DeviceCard>

        <DeviceCard
          icon={Fish}
          title="Bộ cho cá ăn"
          status={state.feeder_state}
          detail={`Lần gần nhất: ${formatTime(state.last_feed_at)}`}
        >
          <CommandButton
            disabled={
              disabled ||
              capabilities.feeder_control !== true ||
              state.feeder_state !== 'IDLE'
            }
            onClick={() =>
              onCommand('FEED_NOW', { portion: 1 })
            }
          >
            Cho ăn
          </CommandButton>
        </DeviceCard>

      </div>

      <div className="rounded-xl border bg-white p-5 shadow-sm">

        <h3 className="font-semibold text-slate-900">
          Lịch sử cảm biến
        </h3>

        <p className="mb-4 mt-1 text-xs text-slate-500">
          Dữ liệu lịch sử PostgreSQL theo chế độ {mode}.
          Giá trị thiếu được bỏ trống, không thay thế bằng 0.
        </p>

        {chartData.length === 0 ? (
          <div className="flex h-48 items-center justify-center text-sm text-slate-400">
            Chưa có dữ liệu lịch sử.
          </div>
        ) : (
          <div className="h-72 w-full">

            <ResponsiveContainer
              width="100%"
              height="100%"
            >
              <LineChart data={chartData}>

                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="#e2e8f0"
                />

                <XAxis
                  dataKey="time"
                  tick={{ fontSize: 11 }}
                />

                <YAxis
                  yAxisId="percent"
                  domain={[0, 100]}
                  tick={{ fontSize: 11 }}
                />

                <YAxis
                  yAxisId="temperature"
                  orientation="right"
                  tick={{ fontSize: 11 }}
                />

                <Tooltip />
                <Legend />

                <Line
                  yAxisId="percent"
                  type="linear"
                  dataKey="soil"
                  name="Độ ẩm đất (%)"
                  stroke="#10b981"
                  dot={false}
                  connectNulls={false}
                />

                <Line
                  yAxisId="temperature"
                  type="linear"
                  dataKey="temperature"
                  name="Nhiệt độ (°C)"
                  stroke="#ef4444"
                  dot={false}
                  connectNulls={false}
                />

                <Line
                  yAxisId="percent"
                  type="linear"
                  dataKey="humidity"
                  name="Độ ẩm không khí (%RH)"
                  stroke="#0284c7"
                  dot={false}
                  connectNulls={false}
                />

              </LineChart>
            </ResponsiveContainer>

          </div>
        )}

      </div>
    </div>
  );
}
