import React from 'react';

import {
  Fish,
  Clock,
  RotateCw,
} from 'lucide-react';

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

      <p className="mt-2 font-semibold text-slate-900">
        {value}
      </p>

    </div>
  );
}

export default function FishFeederView({
  state = {},
  onCommand,
  disabled,
  capabilities = {},
}) {
  const feeding =
    state.feeder_state === 'FEEDING';

  const controlDisabled =
    disabled ||
    capabilities.feeder_control !== true;

  return (
    <div className="space-y-6">

      <div>
        <h2 className="text-xl font-bold text-slate-900">
          Smart Fish Feeder
        </h2>

        <p className="mt-1 text-sm text-slate-500">
          Điều khiển servo đĩa thả thức ăn cá.
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">

        <div className="rounded-xl border bg-white p-6 shadow-sm">

          <div className="flex items-center gap-3">

            <div className={`rounded-xl p-4 ${
              feeding
                ? 'bg-orange-100 text-orange-600'
                : 'bg-slate-100 text-slate-500'
            }`}>

              <Fish className="h-8 w-8" />

            </div>

            <div>
              <h3 className="font-semibold">
                Feeder Servo
              </h3>

              <p className="text-xs text-slate-500">
                ACT_FEED_NOW
              </p>
            </div>

          </div>

          <div className="mt-6 rounded-lg bg-slate-50 p-4">

            <p className="text-sm text-slate-500">
              Current State
            </p>

            <p className="mt-1 text-2xl font-bold">

              {state.feeder_state || 'UNKNOWN'}

            </p>

          </div>

          <button
            disabled={
              controlDisabled ||
              state.feeder_state !== 'IDLE'
            }
            onClick={() =>
              onCommand('FEED_NOW', {
                portion: 1,
              })
            }
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500 py-3 font-semibold text-white disabled:opacity-40"
          >

            <RotateCw className={`h-5 w-5 ${
              feeding ? 'animate-spin' : ''
            }`} />

            {feeding
              ? 'Đang thả thức ăn'
              : 'Cho ăn ngay'}

          </button>

          <p className="mt-3 text-xs text-slate-500">
            Mỗi lệnh yêu cầu một chu kỳ thả thức ăn.
            Firmware quyết định có chấp nhận lệnh hay không.
          </p>

        </div>

        <div className="rounded-xl border bg-white p-6 shadow-sm">

          <div className="flex items-center gap-3">

            <Clock className="h-7 w-7 text-indigo-600" />

            <h3 className="font-semibold">
              Feeding Mode
            </h3>

          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">

            <DataItem
              label="Current Mode"
              value={state.feeder_mode || 'UNKNOWN'}
            />

            <DataItem
              label="AUTO Interval"
              value={
                state.feed_interval_s == null
                  ? '—'
                  : `${state.feed_interval_s}s`
              }
            />

            <DataItem
              label="Số lần cho ăn hôm nay"
              value={state.feeds_today ?? '—'}
            />

            <DataItem
              label="Cooldown"
              value={
                state.feed_cooldown_sec == null
                  ? '—'
                  : `${state.feed_cooldown_sec}s`
              }
            />

          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">

            {['AUTO', 'MANUAL'].map((mode) => (
              <button
                key={mode}
                disabled={
                  controlDisabled ||
                  state.feeder_mode === mode
                }
                onClick={() =>
                  onCommand('SET_FEEDER_MODE', {
                    mode,
                  })
                }
                className={`rounded-lg py-3 font-semibold text-white disabled:opacity-40 ${
                  state.feeder_mode === mode
                    ? 'bg-emerald-600'
                    : 'bg-slate-700'
                }`}
              >
                {mode}
              </button>
            ))}

          </div>

          <div className="mt-5 space-y-3">

            <DataItem
              label="Lần cho ăn gần nhất"
              value={formatTime(state.last_feed_at)}
            />

            <DataItem
              label="Lần cho ăn tiếp theo"
              value={formatTime(state.next_feed_at)}
            />

          </div>

        </div>
      </div>

      <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-5">

        <h3 className="font-semibold text-indigo-900">
          Automatic Feeding
        </h3>

        <p className="mt-2 text-sm text-indigo-800">
          AUTO thực hiện theo chu kỳ được cấu hình
          trong YoloUNO. WebServer không chạy bộ
          đếm thời gian cho cá ăn độc lập.
        </p>

        <p className="mt-3 text-sm text-indigo-800">
          Chưa hỗ trợ chỉnh lịch cho cá ăn theo
          khung giờ từ Dashboard.
        </p>

      </div>

    </div>
  );
}
