import React from 'react';

import {
  Lightbulb,
  CalendarClock,
  Hand,
} from 'lucide-react';

const BUTTON =
  'rounded-lg px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40';

export default function LightingView({
  state = {},
  schedule,
  onCommand,
  disabled,
  capabilities = {},
}) {
  const isOn = state.light_state === 'ON';

  const controlDisabled =
    disabled ||
    capabilities.light_control !== true;

  const modeDisabled =
    disabled ||
    capabilities.light_mode !== true;

  return (
    <div className="space-y-6">

      <div>
        <h2 className="text-xl font-bold text-slate-900">
          Smart Lighting
        </h2>

        <p className="mt-1 text-sm text-slate-500">
          Điều khiển nhóm LED đồng bộ với YoloUNO.
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">

        <div className="rounded-xl border bg-white p-6 shadow-sm">

          <div className="flex items-center gap-4">

            <div className={`rounded-xl p-4 ${
              isOn
                ? 'bg-amber-100 text-amber-600'
                : 'bg-slate-100 text-slate-400'
            }`}>

              <Lightbulb className="h-9 w-9" />

            </div>

            <div>
              <h3 className="font-semibold">
                Nhóm 3 LED
              </h3>

              <p className="mt-1 text-sm text-slate-500">
                Trạng thái từ phần cứng
              </p>
            </div>

          </div>

          <div className="mt-6 rounded-lg bg-slate-50 p-4">

            <p className="text-sm text-slate-500">
              Current State
            </p>

            <strong className="text-2xl">
              {state.light_state || 'UNKNOWN'}
            </strong>

          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">

            <button
              disabled={controlDisabled}
              onClick={() =>
                onCommand('SET_LIGHT', {
                  state: 'ON',
                })
              }
              className={`${BUTTON} bg-amber-500`}
            >
              Bật LED
            </button>

            <button
              disabled={controlDisabled}
              onClick={() =>
                onCommand('SET_LIGHT', {
                  state: 'OFF',
                })
              }
              className={`${BUTTON} bg-slate-700`}
            >
              Tắt LED
            </button>

          </div>

          <button
            disabled={
              controlDisabled ||
              !['ON', 'OFF'].includes(state.light_state)
            }
            onClick={() =>
              onCommand('TOGGLE_LIGHT', {})
            }
            className={`${BUTTON} mt-3 w-full bg-indigo-600`}
          >
            Đảo trạng thái
          </button>

          <div className="mt-5 flex items-center gap-2 text-xs text-slate-500">

            <Hand className="h-4 w-4" />

            Touch Mini và các nút vật lý vẫn được
            điều khiển trực tiếp tại YoloUNO.

          </div>

        </div>

        <div className="rounded-xl border bg-white p-6 shadow-sm">

          <div className="flex items-center gap-3">

            <CalendarClock className="h-7 w-7 text-indigo-600" />

            <h3 className="font-semibold">
              Chế độ chiếu sáng
            </h3>

          </div>

          <div className="mt-6 rounded-lg bg-slate-50 p-4">

            <p className="text-sm text-slate-500">
              Current Mode
            </p>

            <strong className="text-xl">
              {state.light_mode || 'UNKNOWN'}
            </strong>

          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">

            {['MANUAL', 'SCHEDULE'].map((mode) => (
              <button
                key={mode}
                disabled={
                  modeDisabled ||
                  state.light_mode === mode
                }
                onClick={() =>
                  onCommand('SET_LIGHT_MODE', {
                    mode,
                  })
                }
                className={`${BUTTON} ${
                  state.light_mode === mode
                    ? 'bg-emerald-600'
                    : 'bg-indigo-600'
                }`}
              >
                {mode}
              </button>
            ))}

          </div>

          <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">

            <strong>Light Schedule</strong>

            <p className="mt-2">
              Lịch bật/tắt được thực thi trên YoloUNO.
              Dashboard hiện chưa nhận được báo cáo
              cấu hình lịch đã xác thực.
            </p>

            <p className="mt-2 text-xs">
              Status:
              {' '}
              {schedule?.status || 'NOT_SYNCHRONIZED'}
            </p>

          </div>

        </div>
      </div>
    </div>
  );
}
