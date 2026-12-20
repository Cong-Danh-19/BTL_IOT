import React from 'react';

import {
  DoorOpen,
  ShieldCheck,
  ShieldAlert,
  CreditCard,
  Radar,
  Clock,
} from 'lucide-react';

function formatTime(value) {
  if (!value) return '—';

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('vi-VN');
}

export default function DoorSecurityView({
  state = {},
  events = [],
  onCommand,
  disabled,
}) {
  const isOpen = state.door_state === 'OPEN';

  const securityEvents = events.filter((event) =>
    /RFID|DOOR|VISITOR|LOCKOUT|SECURITY|ALERT|ULTRASONIC/i
      .test(String(event.event_type || ''))
  );

  const visitorText =
    state.visitor_alert === 'DETECTED'
      ? 'PHÁT HIỆN VẬT THỂ'
      : state.visitor_alert === 'NONE'
      ? 'KHÔNG CÓ CẢNH BÁO'
      : 'UNKNOWN';

  return (
    <div className="space-y-6">

      <div>
        <h2 className="text-xl font-bold text-slate-900">
          Cửa thông minh & An ninh
        </h2>

        <p className="mt-1 text-sm text-slate-500">
          Xác thực truy cập trực tiếp trên YoloUNO.
        </p>
      </div>

      <div className="grid gap-5 md:grid-cols-2">

        <div className="rounded-xl border bg-white p-6 shadow-sm">

          <DoorOpen className="mb-4 h-8 w-8 text-indigo-600" />

          <h3 className="font-semibold">
            Trạng thái cửa
          </h3>

          <p className={`mt-3 text-3xl font-bold ${
            isOpen
              ? 'text-amber-600'
              : state.door_state === 'CLOSED'
              ? 'text-emerald-600'
              : 'text-slate-500'
          }`}>
            {state.door_state || 'UNKNOWN'}
          </p>

          <div className="mt-4 space-y-2 rounded-lg bg-slate-50 p-4 text-sm">

            <p>
              <Clock className="mr-1 inline h-4 w-4" />
              Thời gian tự đóng còn lại:
              {' '}
              {state.door_close_in_s == null
                ? '—'
                : `${state.door_close_in_s}s`}
            </p>

            <p>
              Security Lockout:
              {' '}
              {state.lockout === true
                ? 'ACTIVE'
                : state.lockout === false
                ? 'INACTIVE'
                : 'UNKNOWN'}
            </p>

          </div>

          <button
            disabled={disabled || !isOpen}
            onClick={() =>
              onCommand('CLOSE_DOOR', {})
            }
            className="mt-5 w-full rounded-lg bg-indigo-600 py-3 font-semibold text-white disabled:opacity-40"
          >
            Đóng cửa
          </button>

          <p className="mt-3 text-xs text-slate-500">
            Mở cửa từ xa bị vô hiệu hóa vì firmware
            chưa hỗ trợ xác thực an toàn cho đường truyền này.
          </p>

        </div>

        <div className="rounded-xl border bg-white p-6 shadow-sm">

          <Radar className="mb-4 h-8 w-8 text-indigo-600" />

          <h3 className="font-semibold">
            HC-SR04 — Phát hiện vật thể
          </h3>

          <p className="mt-3 text-3xl font-bold text-slate-900">
            {state.distance_cm == null
              ? '—'
              : `${state.distance_cm} cm`}
          </p>

          <p className={`mt-4 rounded-lg p-3 text-sm font-semibold ${
            state.visitor_alert === 'DETECTED'
              ? 'bg-amber-100 text-amber-800'
              : 'bg-slate-100 text-slate-700'
          }`}>
            {visitorText}
          </p>

          <button
            disabled={
              disabled ||
              state.visitor_alert !== 'DETECTED'
            }
            onClick={() =>
              onCommand('CLEAR_ALERT', {})
            }
            className="mt-5 w-full rounded-lg bg-slate-800 py-3 font-semibold text-white disabled:opacity-40"
          >
            Yêu cầu xóa cảnh báo
          </button>

          <p className="mt-3 text-xs text-slate-500">
            Nếu cảm biến vẫn phát hiện vật thể,
            YoloUNO có thể tiếp tục phát cảnh báo.
          </p>

        </div>
      </div>

      <div className="rounded-xl border bg-white p-6 shadow-sm">

        <div className="flex items-center gap-3">

          <CreditCard className="h-7 w-7 text-indigo-600" />

          <div>
            <h3 className="font-semibold">
              RFID RC522
            </h3>

            <p className="text-sm text-slate-500">
              LOCAL AUTHORIZATION ONLY
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">

          <div className="rounded-lg bg-slate-50 p-4">
            <p className="text-xs text-slate-500">
              Authorization Owner
            </p>
            <strong>YOLOUNO</strong>
          </div>

          <div className="rounded-lg bg-slate-50 p-4">
            <p className="text-xs text-slate-500">
              Remote Registration
            </p>
            <strong>DISABLED</strong>
          </div>

          <div className="rounded-lg bg-slate-50 p-4">
            <p className="text-xs text-slate-500">
              Keypad
            </p>
            <strong>DISABLED</strong>
          </div>

        </div>

        <p className="mt-4 text-sm text-slate-600">
          Danh sách thẻ RFID được quản lý tại firmware.
          WebServer chỉ nhận sự kiện RFID và không tạo
          danh sách thẻ giả.
        </p>

      </div>

      <div className="rounded-xl border bg-white p-6 shadow-sm">

        <div className="mb-4 flex items-center gap-2">

          <ShieldCheck className="h-6 w-6 text-indigo-600" />

          <h3 className="font-semibold">
            Nhật ký an ninh
          </h3>

        </div>

        {securityEvents.length === 0 ? (
          <p className="text-sm text-slate-400">
            Chưa có sự kiện an ninh.
          </p>
        ) : (
          <div className="space-y-2">

            {securityEvents.slice(0, 30).map((event, index) => (
              <div
                key={event.id ?? index}
                className="flex items-start gap-3 rounded-lg border p-3"
              >

                <ShieldAlert className="mt-1 h-5 w-5 shrink-0 text-slate-500" />

                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-slate-800">
                    {event.event_type}
                  </p>

                  <p className="mt-1 text-sm text-slate-600">
                    {event.message}
                  </p>

                  <p className="mt-1 text-xs text-slate-400">
                    {formatTime(event.created_at)}
                  </p>

                </div>

                <span className="rounded bg-slate-100 px-2 py-1 text-xs">
                  {event.severity || 'UNKNOWN'}
                </span>

              </div>
            ))}

          </div>
        )}

      </div>
    </div>
  );
}
