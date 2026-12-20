import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
} from 'react';

import {
  Home,
  DoorOpen,
  Lightbulb,
  Droplets,
  Fish,
  ClipboardList,
  Radio,
  Cloud,
  Wifi,
  KeyRound,
  LogOut,
  AlertTriangle,
} from 'lucide-react';

import {
  setAccessToken,
  telemetryApi,
  commandApi,
  securityApi,
} from './services/apiClient';

import {
  createSocketConnection,
} from './services/socketClient';

import OverviewView from './modules/overview/OverviewView';
import DoorSecurityView from './modules/door/DoorSecurityView';
import LightingView from './modules/lighting/LightingView';
import GardenView from './modules/garden/GardenView';
import FishFeederView from './modules/feeder/FishFeederView';
import AuditTestView from './modules/audit/AuditTestView';

// ======================================================
// CONFIGURATION
// ======================================================

const REFRESH_INTERVAL_MS = 3000;

const TABS = [
  { id: 'overview', label: 'Tổng quan', icon: Home },
  { id: 'door', label: 'Cửa & An ninh', icon: DoorOpen },
  { id: 'lights', label: 'Đèn LED', icon: Lightbulb },
  { id: 'garden', label: 'Sân vườn', icon: Droplets },
  { id: 'fish', label: 'Hồ cá', icon: Fish },
  { id: 'audit', label: 'Kiểm thử & Nhật ký', icon: ClipboardList },
];

const EMPTY_CONNECTIVITY = {
  backend_online: false,
  broker_connected: false,
  gateway_online: false,
  wifi_connected: false,
  espnow_connected: false,
  ready_for_commands: false,
  data_stale: true,
  telemetry_stale: true,
};

const EMPTY_LOGS = {
  commands: [],
  events: [],
};

const TERMINAL_RESULTS = new Set([
  'ACK',
  'NACK',
  'TIMEOUT',
]);

// ======================================================
// SHARED UI HELPERS
// ======================================================

function ConnectionBadge({ icon: Icon, label, online }) {
  return (
    <span
      className={`flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ${
        online
          ? 'bg-emerald-100 text-emerald-700'
          : 'bg-slate-200 text-slate-600'
      }`}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}: {online ? 'ONLINE' : 'OFFLINE'}
    </span>
  );
}

function mergeCommand(oldCommand, newCommand) {
  if (
    oldCommand?.command_id === newCommand?.command_id &&
    TERMINAL_RESULTS.has(oldCommand?.result)
  ) {
    return oldCommand;
  }

  return newCommand;
}

// ======================================================
// LOGIN
// ======================================================

function LoginView({ onLogin }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event) => {
    event.preventDefault();

    setBusy(true);
    setError('');

    try {
      await onLogin(token.trim());
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border bg-white p-8 shadow-sm"
      >
        <KeyRound className="mb-4 h-10 w-10 text-indigo-600" />

        <h1 className="text-2xl font-bold text-slate-900">
          SMART LIVING IoT
        </h1>

        <p className="mt-2 text-sm text-slate-500">
          Nhập Access Token của Backend để truy cập Dashboard.
        </p>

        <input
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder="API_ACCESS_TOKEN"
          autoComplete="off"
          required
          className="mt-6 w-full rounded-lg border p-3"
        />

        {error && (
          <p role="alert" className="mt-3 text-sm text-rose-600">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || !token.trim()}
          className="mt-5 w-full rounded-lg bg-indigo-600 py-3 font-semibold text-white disabled:opacity-50"
        >
          {busy ? 'Đang xác thực...' : 'Kết nối Dashboard'}
        </button>
      </form>
    </div>
  );
}

// ======================================================
// AUTHENTICATED DASHBOARD
// ======================================================

function Dashboard({ token, onLogout }) {
  const [activeTab, setActiveTab] = useState('overview');

  const [mode, setMode] = useState(null);
  const [state, setState] = useState(null);

  const [connectivity, setConnectivity] =
    useState(EMPTY_CONNECTIVITY);

  const [capabilities, setCapabilities] = useState({});

  const [schedules, setSchedules] = useState([]);
  const [telemetry, setTelemetry] = useState([]);
  const [logs, setLogs] = useState(EMPTY_LOGS);

  const [simInfo, setSimInfo] = useState(null);
  const [apiOnline, setApiOnline] = useState(false);
  const [socketOnline, setSocketOnline] = useState(false);

  const [activeCommand, setActiveCommand] = useState(null);
  const [commandBusy, setCommandBusy] = useState(false);
  const [error, setError] = useState('');

  const alive = useRef(true);
  const refreshing = useRef(false);
  const socketConnected = useRef(false);
  const submissionLock = useRef(false);

  const commandCache = useRef(new Map());
  const trackedCommandId = useRef(null);

  // ====================================================
  // COMMAND RESULT
  // ====================================================

  const consumeCommand = useCallback((command) => {
    if (!command?.command_id) return;

    const id = command.command_id;

    const previous = commandCache.current.get(id);
    const merged = mergeCommand(previous, command);

    commandCache.current.set(id, merged);

    if (commandCache.current.size > 500) {
      const firstKey = commandCache.current.keys().next().value;
      commandCache.current.delete(firstKey);
    }

    if (trackedCommandId.current === id) {
      setActiveCommand(merged);

      if (TERMINAL_RESULTS.has(merged.result)) {
        submissionLock.current = false;
        setCommandBusy(false);
      }
    }
  }, []);

  // ====================================================
  // LOAD BACKEND SNAPSHOT
  // ====================================================

  const loadAll = useCallback(async () => {
    if (!alive.current || refreshing.current) return;

    refreshing.current = true;

    try {
      const snapshot = await telemetryApi.getState();

      if (!alive.current) return;

      if (!snapshot?.state || !snapshot?.connectivity) {
        throw new Error('State API trả về dữ liệu không hợp lệ.');
      }

      setMode(snapshot.mode);
      setState(snapshot.state);
      setConnectivity(snapshot.connectivity);
      setCapabilities(snapshot.capabilities || {});
      setSchedules(
        Array.isArray(snapshot.schedules)
          ? snapshot.schedules
          : []
      );

      setSimInfo(snapshot.simulator || null);

      setApiOnline(true);
      setError('');

      const [historyResult, logsResult] =
        await Promise.allSettled([
          telemetryApi.getHistory(60),
          securityApi.getLogs(),
        ]);

      if (!alive.current) return;

      if (
        historyResult.status === 'fulfilled' &&
        Array.isArray(historyResult.value)
      ) {
        setTelemetry(historyResult.value);
      }

      if (logsResult.status === 'fulfilled') {
        const data = logsResult.value;

        const commands = Array.isArray(data?.commands)
          ? data.commands
          : [];

        const events = Array.isArray(data?.events)
          ? data.events
          : [];

        commands.forEach(consumeCommand);

        setLogs({
          ...data,
          commands,
          events,
        });
      }

      for (const result of [historyResult, logsResult]) {
        if (
          result.status === 'rejected' &&
          result.reason?.status === 401
        ) {
          onLogout();
          return;
        }
      }

    } catch (err) {
      if (!alive.current) return;

      setApiOnline(false);
      setConnectivity(EMPTY_CONNECTIVITY);
      setError(err.message);

      if (err.status === 401) {
        onLogout();
      }

    } finally {
      refreshing.current = false;
    }

  }, [consumeCommand, onLogout]);

  // ====================================================
  // SOCKET.IO
  // ====================================================

  useEffect(() => {
    alive.current = true;

    const socket = createSocketConnection(token);

    socket.on('connect', () => {
      socketConnected.current = true;

      setSocketOnline(true);

      loadAll();
    });

    socket.on('disconnect', () => {
      socketConnected.current = false;

      setSocketOnline(false);
      setConnectivity(EMPTY_CONNECTIVITY);
    });

    socket.on('connect_error', (err) => {
      socketConnected.current = false;

      setSocketOnline(false);

      setError(
        err.message || 'Realtime connection unavailable.'
      );
    });

    socket.on('state:update', (payload) => {
      // Áp dụng ngay state do Backend đẩy (đã ghi DB, phát theo đúng thứ tự
      // xử lý MQTT) thay vì chờ polling 3 s. Polling vẫn chạy để đồng bộ lại.
      if (!alive.current) return;
      if (!payload || typeof payload !== 'object') return;

      setState((previous) =>
        previous
          ? { ...previous, ...payload }
          : payload
      );
    });

    socket.on('connectivity:update', (status) => {
      if (!alive.current) return;

      // Mất kết nối phải khóa điều khiển ngay.
      if (
        status?.gateway_online === false ||
        status?.espnow_connected === false ||
        status?.data_stale === true ||
        status?.ready_for_commands === false
      ) {
        setConnectivity((current) => ({
          ...current,
          ...status,
          ready_for_commands: false,
        }));
      }

      // Chỉ mở lại quyền điều khiển sau khi REST xác nhận.
    });

    socket.on('command:update', (command) => {
      if (!alive.current) return;

      consumeCommand(command);
    });

    socket.on('event:new', () => {
      // Nhật ký được cập nhật ở lần polling tiếp theo.
    });

    socket.connect();

    loadAll();

    const interval = setInterval(
      loadAll,
      REFRESH_INTERVAL_MS
    );

    return () => {
      alive.current = false;
      socketConnected.current = false;

      clearInterval(interval);

      socket.removeAllListeners();
      socket.disconnect();
    };

  }, [token, loadAll, consumeCommand]);

  // ====================================================
  // DATA VALIDITY
  // ====================================================

  const stateFresh =
    apiOnline &&
    socketOnline &&
    connectivity.gateway_online === true &&
    connectivity.espnow_connected === true &&
    connectivity.data_stale === false;

  const telemetryFresh =
    stateFresh &&
    connectivity.telemetry_stale === false;

  const connectedForCommands =
    stateFresh &&
    connectivity.ready_for_commands === true;

  const controlsDisabled =
    !connectedForCommands || commandBusy;

  // ====================================================
  // SEND COMMAND
  // ====================================================

  const handleCommand = async (
    action,
    payload = {}
  ) => {
    if (
      !connectedForCommands ||
      !socketConnected.current ||
      submissionLock.current
    ) {
      return;
    }

    submissionLock.current = true;

    setCommandBusy(true);
    setError('');

    trackedCommandId.current = null;

    setActiveCommand({
      action,
      result: 'PENDING',
      reason: 'Đang gửi lệnh đến Backend...',
    });

    try {
      const command = await commandApi.dispatch(
        action,
        payload,
        'WEB'
      );

      if (!alive.current) return;

      if (!command?.command_id) {
        throw new Error('Backend không trả về Command ID.');
      }

      trackedCommandId.current = command.command_id;

      consumeCommand(command);

      loadAll();

    } catch (err) {
      if (!alive.current) return;

      setActiveCommand({
        action,
        result: 'UNCONFIRMED',
        reason: `${err.message} Không tự động gửi lại lệnh.`,
      });

      submissionLock.current = false;
      setCommandBusy(false);

      loadAll();

      if (err.status === 401) {
        onLogout();
      }
    }
  };

  // ====================================================
  // RESOLVE LOST COMMAND RESPONSES
  // ====================================================

  useEffect(() => {
    if (!commandBusy) return;

    const timer = setTimeout(() => {
      submissionLock.current = false;
      setCommandBusy(false);

      setActiveCommand((previous) => {
        if (TERMINAL_RESULTS.has(previous?.result)) {
          return previous;
        }

        return {
          ...previous,
          result: 'UNCONFIRMED',
          reason:
            'Chưa nhận được kết quả cuối. Kiểm tra nhật ký trước khi gửi lại.',
        };
      });

      loadAll();
    }, 20000);

    return () => clearTimeout(timer);

  }, [commandBusy, loadAll]);

  // ====================================================
  // SAFE VIEW STATE
  // ====================================================

  const visibleState = {
    ...(stateFresh ? state : {}),

    temperature_c: telemetryFresh
      ? state?.temperature_c
      : null,

    humidity_c: telemetryFresh
      ? state?.humidity_c
      : null,

    soil_percent: telemetryFresh
      ? state?.soil_percent
      : null,

    soil_raw: telemetryFresh
      ? state?.soil_raw
      : null,

    distance_cm: telemetryFresh
      ? state?.distance_cm
      : null,

    data_stale: !stateFresh,
    telemetry_stale: !telemetryFresh,
  };

  const getSchedule = (key) =>
    schedules.find((item) => item.device_key === key);

  const viewProps = {
    state: visibleState,
    onCommand: handleCommand,
    disabled: controlsDisabled,
    capabilities,
    mode,
  };

  // ====================================================
  // RENDER
  // ====================================================

  return (
    <div className="min-h-screen bg-slate-50">

      <header className="sticky top-0 z-20 border-b bg-white">

        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4">

          <div>
            <h1 className="text-lg font-bold text-slate-900">
              SMART LIVING IoT
            </h1>

            <p className="text-xs text-slate-500">
              YoloUNO • N16R8 • Web Dashboard • CoreIoT
            </p>

            <span className={`mt-2 inline-flex rounded-full px-3 py-1 text-xs font-bold ${
              mode === 'HARDWARE'
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-amber-100 text-amber-800'
            }`}>
              {mode || 'AWAITING BACKEND'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">

            <ConnectionBadge
              icon={Wifi}
              label="Backend"
              online={apiOnline}
            />

            <ConnectionBadge
              icon={Radio}
              label="Realtime"
              online={socketOnline}
            />

            <ConnectionBadge
              icon={Wifi}
              label="MQTT"
              online={
                apiOnline &&
                connectivity.broker_connected === true
              }
            />

            <ConnectionBadge
              icon={Wifi}
              label="N16R8"
              online={
                apiOnline &&
                connectivity.gateway_online === true
              }
            />

            <ConnectionBadge
              icon={Radio}
              label="ESP-NOW"
              online={
                apiOnline &&
                connectivity.gateway_online === true &&
                connectivity.espnow_connected === true
              }
            />

            <ConnectionBadge
              icon={Cloud}
              label="CoreIoT"
              online={
                apiOnline &&
                state?.coreiot_connected === true
              }
            />

            <button
              onClick={onLogout}
              className="rounded-lg border p-2 text-slate-600"
              title="Đăng xuất"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4">

          {TABS.map((tab) => {
            const Icon = tab.icon;

            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium ${
                  activeTab === tab.id
                    ? 'border-indigo-600 text-indigo-600'
                    : 'border-transparent text-slate-600'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}

        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6">

        {mode === 'SIMULATION' && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            SIMULATION MODE — Dữ liệu mô phỏng, không phải kết quả phần cứng.
          </div>
        )}

        {!stateFresh && (
          <div className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            Mất kết nối hoặc dữ liệu trạng thái đã cũ.
            Các lệnh điều khiển đang bị khóa.
          </div>
        )}

        {stateFresh && !telemetryFresh && (
          <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
            Telemetry đã cũ hoặc chưa có dữ liệu cảm biến.
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-700">
            {error}
          </div>
        )}

        {activeCommand && (
          <div role="status" className={`rounded-xl border p-4 text-sm ${
            activeCommand.result === 'ACK'
              ? 'border-emerald-200 bg-emerald-50'
              : activeCommand.result === 'PENDING'
              ? 'border-amber-200 bg-amber-50'
              : 'border-rose-200 bg-rose-50'
          }`}>

            <strong>
              {activeCommand.action || 'COMMAND'}
              {' — '}
              {activeCommand.result}
            </strong>

            <p className="mt-1">
              {activeCommand.reason || ''}
            </p>

            {activeCommand.command_id && (
              <p className="mt-1 break-all font-mono text-xs">
                {activeCommand.command_id}
              </p>
            )}

            {activeCommand.result === 'ACK' && (
              <p className="mt-2 text-xs text-slate-600">
                Lệnh đã được phản hồi. Trạng thái thực tế
                được cập nhật từ YoloUNO, không suy ra từ ACK.
              </p>
            )}
          </div>
        )}

        {activeTab === 'overview' && (
          <OverviewView
            {...viewProps}
            telemetry={telemetry}
          />
        )}

        {activeTab === 'door' && (
          <DoorSecurityView
            {...viewProps}
            events={logs.events}
          />
        )}

        {activeTab === 'lights' && (
          <LightingView
            {...viewProps}
            schedule={getSchedule('light')}
          />
        )}

        {activeTab === 'garden' && (
          <GardenView
            {...viewProps}
            schedule={getSchedule('watering')}
          />
        )}

        {activeTab === 'fish' && (
          <FishFeederView
            {...viewProps}
            schedule={getSchedule('feeder')}
          />
        )}

        {activeTab === 'audit' && (
          <AuditTestView
            {...viewProps}
            commands={logs.commands}
            events={logs.events}
            simInfo={simInfo}
            apiOnline={apiOnline}
            onRefresh={loadAll}
          />
        )}

      </main>
    </div>
  );
}

// ======================================================
// APPLICATION ROOT
// ======================================================

export default function App() {
  const [token, setToken] = useState('');

  const handleLogin = useCallback(async (value) => {
    setAccessToken(value);

    try {
      await telemetryApi.getState();

      setToken(value);

    } catch (err) {
      setAccessToken('');
      throw err;
    }
  }, []);

  const handleLogout = useCallback(() => {
    setAccessToken('');
    setToken('');
  }, []);

  if (!token) {
    return (
      <LoginView onLogin={handleLogin} />
    );
  }

  return (
    <Dashboard
      key={token}
      token={token}
      onLogout={handleLogout}
    />
  );
}
