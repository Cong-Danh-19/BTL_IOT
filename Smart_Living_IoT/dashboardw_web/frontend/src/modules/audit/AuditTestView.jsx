import React, {
  useState,
  useRef,
} from 'react';

import {
  FlaskConical,
  Download,
  Terminal,
  RefreshCw,
} from 'lucide-react';

import {
  simulatorApi,
  securityApi,
} from '../../services/apiClient';

// ======================================================
// SIMULATION SCENARIOS
// ======================================================

const SCENARIOS = [
  {
    id: 'T01_VISITOR',
    code: 'T01',
    label: 'Phát hiện vật thể trước cửa',
  },
  {
    id: 'T02_RFID_VALID',
    code: 'T02',
    label: 'RFID hợp lệ',
  },
  {
    id: 'T03_RFID_INVALID',
    code: 'T03',
    label: 'RFID không hợp lệ',
  },
  {
    id: 'T05_PHYSICAL_TOUCH',
    code: 'T05',
    label: 'Touch Mini bật/tắt LED',
  },
  {
    id: 'T06_DRY_SOIL',
    code: 'T06',
    label: 'Mô phỏng đất khô',
  },
  {
    id: 'T09_TOGGLE_ESPNOW',
    code: 'T09',
    label: 'Ngắt/khôi phục ESP-NOW mô phỏng',
  },
];

// ======================================================
// HELPERS
// ======================================================

function formatTime(value) {
  if (!value) return '—';

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('vi-VN');
}

function resultClass(result) {
  switch (result) {
    case 'ACK':
      return 'bg-emerald-100 text-emerald-800';

    case 'NACK':
    case 'TIMEOUT':
      return 'bg-rose-100 text-rose-800';

    case 'PENDING':
      return 'bg-amber-100 text-amber-800';

    default:
      return 'bg-slate-100 text-slate-700';
  }
}

// ======================================================
// AUDIT VIEW
// ======================================================

export default function AuditTestView({
  mode,
  state = {},
  commands = [],
  events = [],
  simInfo,
  apiOnline,
  onRefresh,
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const operationLock = useRef(false);

  const simulationAllowed =
    mode === 'SIMULATION' &&
    simInfo?.allowed === true;

  const simulationEnabled =
    simulationAllowed &&
    simInfo?.enabled === true;

  // ====================================================
  // RUN SIMULATION
  // ====================================================

  const runScenario = async (scenario) => {
    if (
      !simulationEnabled ||
      !apiOnline ||
      operationLock.current
    ) {
      return;
    }

    operationLock.current = true;

    setBusy(true);
    setFeedback(null);

    try {
      const response =
        await simulatorApi.runScenario(scenario);

      setFeedback({
        ok: true,
        message:
          response?.message ||
          'Backend đã tiếp nhận yêu cầu mô phỏng.',
      });

      await onRefresh?.();

    } catch (error) {
      setFeedback({
        ok: false,
        message: error.message,
      });

    } finally {
      operationLock.current = false;
      setBusy(false);
    }
  };

  // ====================================================
  // ENABLE / DISABLE SIMULATOR
  // ====================================================

  const toggleSimulator = async () => {
    if (
      !simulationAllowed ||
      !apiOnline ||
      operationLock.current
    ) {
      return;
    }

    operationLock.current = true;
    setBusy(true);
    setFeedback(null);

    try {
      await simulatorApi.toggle(!simInfo.enabled);

      setFeedback({
        ok: true,
        message: 'Đã gửi yêu cầu cập nhật Simulator.',
      });

      await onRefresh?.();

    } catch (error) {
      setFeedback({
        ok: false,
        message: error.message,
      });

    } finally {
      operationLock.current = false;
      setBusy(false);
    }
  };

  // ====================================================
  // EXPORT AUTHENTICATED JSON
  // ====================================================

  const exportJson = async () => {
    if (!apiOnline || operationLock.current) return;

    operationLock.current = true;
    setBusy(true);
    setFeedback(null);

    let url = null;
    let anchor = null;

    try {
      const blob = await securityApi.exportJson();

      url = URL.createObjectURL(blob);

      anchor = document.createElement('a');

      const timestamp = new Date()
        .toISOString()
        .replace(/[:.]/g, '-');

      anchor.href = url;

      anchor.download =
        `smartliving-${mode || 'unknown'}-${timestamp}.json`;

      document.body.appendChild(anchor);

      anchor.click();

      setFeedback({
        ok: true,
        message: 'Đã nhận dữ liệu JSON để tải xuống.',
      });

    } catch (error) {
      setFeedback({
        ok: false,
        message: error.message,
      });

    } finally {
      anchor?.remove();

      if (url) {
        const objectUrl = url;

        setTimeout(() => {
          URL.revokeObjectURL(objectUrl);
        }, 1000);
      }

      operationLock.current = false;
      setBusy(false);
    }
  };

  // ====================================================
  // STATISTICS
  // ====================================================

  const ackCount = commands.filter(
    (item) => item.result === 'ACK'
  ).length;

  const nackCount = commands.filter(
    (item) => item.result === 'NACK'
  ).length;

  const timeoutCount = commands.filter(
    (item) => item.result === 'TIMEOUT'
  ).length;

  const pendingCount = commands.filter(
    (item) => item.result === 'PENDING'
  ).length;

  // ====================================================
  // RENDER
  // ====================================================

  return (
    <div className="space-y-6">

      <div className="flex flex-wrap items-center justify-between gap-3">

        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Kiểm thử & Nhật ký hệ thống
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            Command Log, Event Log và dữ liệu kiểm thử.
          </p>
        </div>

        <div className="flex gap-2">

          <button
            disabled={busy}
            onClick={() => onRefresh?.()}
            className="flex items-center gap-2 rounded-lg border bg-white px-4 py-2 text-sm disabled:opacity-40"
          >

            <RefreshCw className="h-4 w-4" />

            Làm mới

          </button>

          <button
            disabled={busy || !apiOnline}
            onClick={exportJson}
            className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
          >

            <Download className="h-4 w-4" />

            Xuất JSON

          </button>

        </div>
      </div>

      <div className="rounded-xl border bg-white p-5 shadow-sm">

        <div className="mb-4 flex items-center gap-2">

          <FlaskConical className="h-6 w-6 text-indigo-600" />

          <h3 className="font-semibold">
            Test Environment
          </h3>

        </div>

        <div className="grid gap-3 sm:grid-cols-3">

          <div className="rounded-lg bg-slate-50 p-4">

            <p className="text-xs text-slate-500">
              System Mode
            </p>

            <strong>{mode || 'UNKNOWN'}</strong>

          </div>

          <div className="rounded-lg bg-slate-50 p-4">

            <p className="text-xs text-slate-500">
              System Status
            </p>

            <strong>
              {state.system_status || 'UNKNOWN'}
            </strong>

          </div>

          <div className="rounded-lg bg-slate-50 p-4">

            <p className="text-xs text-slate-500">
              Hardware Test Result
            </p>

            <strong className="text-amber-700">
              NOT EVALUATED
            </strong>

          </div>

        </div>

        <p className="mt-4 text-sm text-slate-500">
          ACK và dữ liệu mô phỏng không đủ để kết luận
          kiểm thử phần cứng đã PASS.
        </p>

      </div>

      <div className="rounded-xl border bg-white p-5 shadow-sm">

        <div className="flex items-center justify-between gap-3">

          <h3 className="font-semibold">
            Simulator Control
          </h3>

          {simulationAllowed && (
            <button
              disabled={busy || !apiOnline}
              onClick={toggleSimulator}
              className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              {simulationEnabled
                ? 'Tắt Simulator'
                : 'Bật Simulator'}
            </button>
          )}

        </div>

        {!simulationAllowed ? (
          <div className="mt-4 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">

            Simulator bị khóa trong HARDWARE MODE
            hoặc khi chưa xác nhận chế độ vận hành.

          </div>
        ) : (
          <>
            <p className="mt-3 text-sm text-amber-700">
              Simulation Mode: kết quả không đại diện
              cho hoạt động của phần cứng thật.
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">

              {SCENARIOS.map((scenario) => (
                <button
                  key={scenario.id}
                  disabled={
                    busy ||
                    !apiOnline ||
                    !simulationEnabled
                  }
                  onClick={() =>
                    runScenario(scenario.id)
                  }
                  className="flex items-start gap-3 rounded-lg border bg-slate-50 p-4 text-left disabled:opacity-40"
                >

                  <span className="rounded bg-indigo-600 px-2 py-1 text-xs font-bold text-white">

                    {scenario.code}

                  </span>

                  <span className="text-sm">

                    {scenario.label}

                  </span>

                </button>
              ))}

            </div>

            <p className="mt-3 text-xs text-slate-500">
              ESP-NOW mô phỏng:
              {' '}
              {simInfo?.espnowOffline
                ? 'OFFLINE'
                : 'Không đặt cờ OFFLINE'}
            </p>
          </>
        )}

        {feedback && (
          <div className={`mt-4 rounded-lg p-3 text-sm ${
            feedback.ok
              ? 'bg-emerald-50 text-emerald-800'
              : 'bg-rose-50 text-rose-800'
          }`}>

            {feedback.message}

          </div>
        )}

      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">

        {[
          ['ACK', ackCount],
          ['NACK', nackCount],
          ['TIMEOUT', timeoutCount],
          ['PENDING', pendingCount],
        ].map(([label, value]) => (
          <div
            key={label}
            className="rounded-xl border bg-white p-5 shadow-sm"
          >

            <span className={`rounded px-2 py-1 text-xs font-semibold ${
              resultClass(label)
            }`}>

              {label}

            </span>

            <p className="mt-3 text-3xl font-bold">
              {value}
            </p>

          </div>
        ))}

      </div>

      <div className="rounded-xl border bg-white p-5 shadow-sm">

        <div className="mb-4 flex items-center gap-2">

          <Terminal className="h-5 w-5 text-indigo-600" />

          <h3 className="font-semibold">
            Command Logs
          </h3>

        </div>

        <p className="mb-4 text-xs text-slate-500">
          Thống kê trên các lệnh được tải về, không phải
          tỷ lệ thành công của toàn bộ hệ thống.
        </p>

        {commands.length === 0 ? (
          <p className="text-sm text-slate-400">
            Chưa có lệnh điều khiển.
          </p>
        ) : (
          <div className="overflow-x-auto">

            <table className="w-full text-left text-sm">

              <thead className="bg-slate-100 text-xs text-slate-600">

                <tr>
                  <th className="p-3">Command ID</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Source</th>
                  <th className="p-3">Result</th>
                  <th className="p-3">Latency</th>
                  <th className="p-3">Reason</th>
                  <th className="p-3">Time</th>
                </tr>

              </thead>

              <tbody>

                {commands.map((command, index) => (
                  <tr
                    key={command.command_id ?? index}
                    className="border-b"
                  >

                    <td className="max-w-48 break-all p-3 font-mono text-xs">
                      {command.command_id || '—'}
                    </td>

                    <td className="p-3 font-medium">
                      {command.action || '—'}
                    </td>

                    <td className="p-3">
                      {command.source || '—'}
                    </td>

                    <td className="p-3">

                      <span className={`rounded px-2 py-1 text-xs font-semibold ${
                        resultClass(command.result)
                      }`}>

                        {command.result || 'UNKNOWN'}

                      </span>

                    </td>

                    <td className="whitespace-nowrap p-3">

                      {command.latency_ms == null
                        ? '—'
                        : `${command.latency_ms} ms`}

                    </td>

                    <td className="p-3 text-xs">
                      {command.reason || '—'}
                    </td>

                    <td className="whitespace-nowrap p-3 text-xs">
                      {formatTime(command.created_at)}
                    </td>

                  </tr>
                ))}

              </tbody>
            </table>

          </div>
        )}

      </div>

      <div className="rounded-xl border bg-white p-5 shadow-sm">

        <h3 className="mb-4 font-semibold">
          Event Logs
        </h3>

        {events.length === 0 ? (
          <p className="text-sm text-slate-400">
            Chưa có sự kiện.
          </p>
        ) : (
          <div className="space-y-2">

            {events.map((event, index) => (
              <div
                key={event.id ?? index}
                className="rounded-lg border p-4"
              >

                <div className="flex flex-wrap justify-between gap-2">

                  <strong className="text-sm">
                    {event.event_type || 'UNKNOWN'}
                  </strong>

                  <span className="text-xs text-slate-500">
                    {formatTime(event.created_at)}
                  </span>

                </div>

                <p className="mt-2 text-sm text-slate-600">
                  {event.message || '—'}
                </p>

                <p className="mt-2 text-xs text-slate-400">

                  Severity: {event.severity || 'UNKNOWN'}

                  {' | '}

                  Origin: {event.metadata?.data_origin ||
                    event.metadata?.origin ||
                    'UNKNOWN'}

                </p>

              </div>
            ))}

          </div>
        )}

      </div>
    </div>
  );
}
