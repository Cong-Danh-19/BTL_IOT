import React, { useState } from 'react';
import { FlaskConical, Terminal, WifiOff, Download, CheckCircle2, XCircle } from 'lucide-react';
import { simulatorApi, securityApi } from '../../services/apiClient';

const TEST_CASES = [
  { id: 'T01_VISITOR', code: 'T01', label: 'Vật thể đến gần HC-SR04 (Buzzer 5 tiếng + Cảnh báo)' },
  { id: 'T02_RFID_VALID', code: 'T02', label: 'Quẹt RFID hợp lệ (mở cửa + tự đóng theo cấu hình)' },
  { id: 'T03_RFID_INVALID', code: 'T03', label: 'Quẹt RFID sai + nhập PIN sai (Từ chối mở cửa + Cảnh báo)' },
  { id: 'T04_PIN_VALID', code: 'T04', label: 'Nhập đúng PIN (Mở cửa + tự đóng theo cấu hình)' },
  { id: 'T05_PHYSICAL_TOUCH', code: 'T05', label: 'Chạm Touch vật lý bật/tắt 3 LED (Đồng bộ Web & CORE IoT)' },
  { id: 'T06_DRY_SOIL', code: 'T06', label: 'Cảm biến đất khô 22% (bơm chạy nếu AUTO và dưới ngưỡng)' },
];

export default function AuditTestView({ commands, events, state, simInfo, onRefresh }) {
  const [runningScenario, setRunningScenario] = useState(null);
  const [scenarioResult, setScenarioResult] = useState(null);

  const handleRunScenario = async (id) => {
    setRunningScenario(id);
    setScenarioResult(null);
    try {
      const result = await simulatorApi.runScenario(id);
      setScenarioResult({ ok: true, ...result });
      await onRefresh?.();
    } catch (error) {
      setScenarioResult({ ok: false, scenario: id, message: error.message });
    } finally {
      setRunningScenario(null);
    }
  };

  const handleToggleSim = async () => {
    try {
      await simulatorApi.toggle(!simInfo?.enabled);
      await onRefresh?.();
    } catch (error) {
      setScenarioResult({ ok: false, message: error.message });
    }
  };

  const stateSummary = [
    ['Cửa', state?.door_state || '—'],
    ['Vật thể trước cửa', state?.visitor_alert === 'DETECTED' ? `Có (${state?.distance_cm} cm)` : 'Không'],
    ['Đèn 3 LED', state?.light_state || '—'],
    ['Độ ẩm đất', `${state?.soil_percent ?? '—'}%`],
    ['Bơm / chế độ', `${state?.pump_state || '—'} / ${state?.watering_mode || '—'}`],
  ];

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-5 w-5 text-indigo-600" />
            <div>
              <h3 className="font-semibold text-slate-900">Bàn kiểm thử mô phỏng T01–T06, T09 (UC5)</h3>
              <p className="text-xs text-slate-600">Kịch bản cảm biến được ghi ở nhật ký sự kiện; lệnh điều khiển được ghi ACK/NACK ở nhật ký lệnh.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={securityApi.exportJsonUrl}
              className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900"
            >
              <Download className="h-3.5 w-3.5" />
              Xuất dữ liệu & Log JSON
            </a>
            <button
              onClick={() => handleRunScenario('T09_TOGGLE_ESPNOW')}
              disabled={Boolean(runningScenario)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border ${
                simInfo?.espnowOffline ? 'border-rose-600 bg-rose-600 text-white' : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              <WifiOff className="h-3.5 w-3.5" />
              {simInfo?.espnowOffline ? 'T09: Đang ngắt ESP-NOW (Bấm nối lại)' : 'T09: Giả lập mất ESP-NOW'}
            </button>
            <button
              onClick={handleToggleSim}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                simInfo?.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-600 text-white'
              }`}
            >
              Simulator: {simInfo?.enabled ? 'BẬT' : 'TẮT (Mạch thật)'}
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {TEST_CASES.map((tc) => (
            <button
              key={tc.id}
              onClick={() => handleRunScenario(tc.id)}
              disabled={!simInfo?.enabled || Boolean(runningScenario)}
              className="flex items-start gap-2 rounded-lg border border-indigo-200 bg-white p-3 text-left text-xs transition hover:border-indigo-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="rounded bg-indigo-600 px-1.5 py-0.5 font-mono font-bold text-white">{tc.code}</span>
              <span className="font-medium text-slate-700">
                {runningScenario === tc.id ? 'Đang gửi… ' : ''}{tc.label}
              </span>
            </button>
          ))}
        </div>
        {!simInfo?.enabled && <p className="mt-3 text-xs text-amber-700">Bật Simulator để chạy các kịch bản T01–T06.</p>}
        {scenarioResult && (
          <div className={`mt-3 flex items-start gap-2 rounded-lg border p-3 text-xs ${
            scenarioResult.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}>
            {scenarioResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
            <span><strong>{scenarioResult.scenario || 'Kịch bản'}:</strong> {scenarioResult.message}</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-5">
        {stateSummary.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-slate-50 p-3">
            <p className="text-[11px] text-slate-500">{label}</p>
            <p className="mt-1 text-sm font-semibold text-slate-800">{value}</p>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex items-center gap-2">
          <Terminal className="h-5 w-5 text-amber-600" />
          <div>
            <h3 className="text-base font-semibold text-slate-800">Nhật ký sự kiện cảm biến / kịch bản</h3>
            <p className="text-xs text-slate-500">T01–T06 là sự kiện đầu vào, nên được ghi ở đây thay vì nhật ký ACK/NACK lệnh điều khiển.</p>
          </div>
        </div>
        {events?.length ? (
          <div className="space-y-2">
            {events.slice(0, 8).map((event) => (
              <div key={event.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-100 p-3">
                <div>
                  <p className="text-xs font-bold text-slate-700">{event.event_type} <span className="ml-1 font-medium text-slate-500">{event.severity}</span></p>
                  <p className="mt-1 text-sm text-slate-600">{event.message}</p>
                </div>
                <time className="text-xs text-slate-400">{new Date(event.created_at).toLocaleTimeString('vi-VN')}</time>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-slate-400">Chưa có sự kiện. Chạy T01–T06 để tạo nhật ký.</p>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <Terminal className="h-5 w-5 text-slate-700" />
          <h3 className="text-base font-semibold text-slate-800">Nhật ký xác nhận lệnh (command_id → ACK / NACK / TIMEOUT)</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="p-2.5">Command ID</th>
                <th className="p-2.5">Nguồn</th>
                <th className="p-2.5">Hành động</th>
                <th className="p-2.5">Kết quả</th>
                <th className="p-2.5">Độ trễ</th>
                <th className="p-2.5">Phản hồi phần cứng</th>
                <th className="p-2.5">Thời gian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(commands || []).map((c) => (
                <tr key={c.command_id} className="hover:bg-slate-50">
                  <td className="p-2.5 font-mono font-semibold text-slate-700">{c.command_id}</td>
                  <td className="p-2.5"><span className="rounded bg-slate-100 px-2 py-0.5 font-semibold">{c.source}</span></td>
                  <td className="p-2.5 font-semibold text-indigo-700">{c.action}</td>
                  <td className="p-2.5">
                    <span className={`rounded-full px-2.5 py-0.5 font-bold ${
                      c.result === 'ACK' ? 'bg-emerald-100 text-emerald-700' : c.result === 'PENDING' ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'
                    }`}>
                      {c.result}
                    </span>
                  </td>
                  <td className="p-2.5 font-mono">{c.latency_ms != null ? `${c.latency_ms} ms` : '—'}</td>
                  <td className="p-2.5 text-slate-600">{c.reason}</td>
                  <td className="p-2.5 text-slate-500">{new Date(c.created_at).toLocaleTimeString('vi-VN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
