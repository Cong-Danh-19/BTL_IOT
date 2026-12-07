import React, { useState, useEffect, useCallback } from 'react';
import {
  Home, DoorOpen, Lightbulb, Droplets, Fish, ClipboardList,
  Radio, Cloud, Wifi, Loader2, CheckCircle2, XCircle
} from 'lucide-react';
import { telemetryApi, commandApi, securityApi } from './services/apiClient';
import { createSocketConnection } from './services/socketClient';
import OverviewView from './modules/overview/OverviewView';
import DoorSecurityView from './modules/door/DoorSecurityView';
import LightingView from './modules/lighting/LightingView';
import GardenView from './modules/garden/GardenView';
import FishFeederView from './modules/feeder/FishFeederView';
import AuditTestView from './modules/audit/AuditTestView';

const TABS = [
  { id: 'overview', label: 'Tổng quan (UC1–UC2)', icon: Home },
  { id: 'door', label: 'Cửa & An ninh (UC2,3,5)', icon: DoorOpen },
  { id: 'lights', label: 'Đèn 3 LED (UC2,4)', icon: Lightbulb },
  { id: 'garden', label: 'Sân vườn (UC2,3,4)', icon: Droplets },
  { id: 'fish', label: 'Hồ cá (UC2,3,4)', icon: Fish },
  { id: 'audit', label: 'Kiểm thử & Xuất JSON (UC5)', icon: ClipboardList },
];

export default function App() {
  const [activeTab, setActiveTab] = useState('overview');
  const [state, setState] = useState(null);
  const [connectivity, setConnectivity] = useState({ local_mqtt_connected: false });
  const [schedules, setSchedules] = useState([]);
  const [simInfo, setSimInfo] = useState({ enabled: true, espnowOffline: false });
  const [telemetry, setTelemetry] = useState([]);
  const [logs, setLogs] = useState({ commands: [], events: [] });
  const [activeToast, setActiveToast] = useState(null);

  const loadAll = useCallback(async () => {
    try {
      const [stRes, telRes, logRes] = await Promise.all([
        telemetryApi.getState(),
        telemetryApi.getHistory(40),
        securityApi.getLogs(),
      ]);
      if (stRes?.state) setState(stRes.state);
      if (stRes?.connectivity) setConnectivity(stRes.connectivity);
      if (stRes?.schedules) setSchedules(stRes.schedules);
      if (stRes?.simulator) setSimInfo(stRes.simulator);
      if (Array.isArray(telRes)) setTelemetry(telRes);
      if (logRes) setLogs(logRes);
    } catch (e) {
      console.error('Load data error:', e);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const socket = createSocketConnection();

    socket.on('state:update', (newState) => {
      setState(newState);
      setConnectivity((current) => ({
        ...current,
        wifi_connected: newState?.wifi_connected !== false,
        espnow_connected: newState?.espnow_connected !== false,
        coreiot_connected: newState?.coreiot_connected === true,
      }));
      telemetryApi.getHistory(40).then((t) => Array.isArray(t) && setTelemetry(t)).catch(() => {});
    });

    socket.on('connectivity:update', (status) => {
      setConnectivity((current) => ({ ...current, ...status }));
    });

    socket.on('schedule:update', (updatedSchedule) => {
      if (!updatedSchedule?.device_key) return;
      setSchedules((current) => {
        const exists = current.some((item) => item.device_key === updatedSchedule.device_key);
        return exists
          ? current.map((item) => item.device_key === updatedSchedule.device_key ? updatedSchedule : item)
          : [...current, updatedSchedule];
      });
    });

    socket.on('command:update', (cmd) => {
      setActiveToast(cmd);
      securityApi.getLogs().then(setLogs).catch(() => {});
      if (cmd.result !== 'PENDING') {
        setTimeout(() => {
          setActiveToast((curr) => (curr?.command_id === cmd.command_id ? null : curr));
        }, 4500);
      }
    });

    socket.on('event:new', () => {
      securityApi.getLogs().then(setLogs).catch(() => {});
    });

    return () => socket.disconnect();
  }, [loadAll]);

  const handleCommand = async (action, payload) => {
    try {
      const cmd = await commandApi.dispatch(action, payload, 'WEB');
      setActiveToast(cmd);
    } catch (error) {
      setActiveToast({ result: 'NACK', reason: error.message || 'Không gửi được lệnh.' });
    }
  };

  const getSchedule = (key) => schedules.find((s) => s.device_key === key);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <h1 className="text-lg font-bold text-slate-900">SMART LIVING IoT — MODULAR WEBSERVER</h1>
            <p className="text-xs text-slate-500">Kiến trúc khóa cứng 5 Use Case • Đồng bộ 2 chiều YoloUNO ↔ N16R8 ↔ CORE IoT</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${
              state?.espnow_connected ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
            }`}>
              <Radio className="h-3.5 w-3.5" />
              ESP-NOW: {state?.espnow_connected ? 'OK' : 'MẤT KẾT NỐI'}
            </span>
            <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${
              connectivity.wifi_connected ? 'bg-sky-100 text-sky-700' : 'bg-rose-100 text-rose-700'
            }`}>
              <Wifi className="h-3.5 w-3.5" />
              N16R8 Wi-Fi: {connectivity.wifi_connected ? 'OK' : 'MẤT KẾT NỐI'}
            </span>
            <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${
              connectivity.local_mqtt_connected ? 'bg-sky-100 text-sky-700' : 'bg-rose-100 text-rose-700'
            }`}>
              <Wifi className="h-3.5 w-3.5" />
              Gateway MQTT: {connectivity.local_mqtt_connected ? 'ĐÃ KẾT NỐI' : 'MẤT KẾT NỐI'}
            </span>
            <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${
              state?.coreiot_connected ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-200 text-slate-600'
            }`}>
              <Cloud className="h-3.5 w-3.5" />
              CORE IoT: {state?.coreiot_connected ? 'ĐÃ KẾT NỐI' : 'CHƯA CẤU HÌNH TOKEN'}
            </span>
          </div>
        </div>

        <nav className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                  active ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </nav>
      </header>

      {activeToast && (
        <div className="mx-auto mt-4 max-w-7xl px-4">
          <div className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm shadow-sm ${
            activeToast.result === 'PENDING'
              ? 'border-amber-300 bg-amber-50 text-amber-900'
              : activeToast.result === 'ACK'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-rose-300 bg-rose-50 text-rose-900'
          }`}>
            <div className="flex items-center gap-2.5">
              {activeToast.result === 'PENDING' && <Loader2 className="h-4 w-4 animate-spin text-amber-600" />}
              {activeToast.result === 'ACK' && <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
              {(activeToast.result === 'NACK' || activeToast.result === 'TIMEOUT') && <XCircle className="h-4 w-4 text-rose-600" />}
              <span>
                <strong className="font-mono">[{activeToast.command_id}]</strong> {activeToast.reason}
                {activeToast.latency_ms != null && ` (${activeToast.latency_ms}ms)`}
              </span>
            </div>
            <span className="text-xs font-bold uppercase">{activeToast.result}</span>
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 py-6">
        {activeTab === 'overview' && <OverviewView state={state} telemetry={telemetry} onCommand={handleCommand} />}
        {activeTab === 'door' && <DoorSecurityView state={state} events={logs.events} onCommand={handleCommand} />}
        {activeTab === 'lights' && <LightingView state={state} schedule={getSchedule('light')} onCommand={handleCommand} onRefresh={loadAll} />}
        {activeTab === 'garden' && <GardenView state={state} schedule={getSchedule('watering')} onCommand={handleCommand} onRefresh={loadAll} />}
        {activeTab === 'fish' && <FishFeederView state={state} schedule={getSchedule('feeder')} onCommand={handleCommand} onRefresh={loadAll} />}
        {activeTab === 'audit' && <AuditTestView commands={logs.commands} events={logs.events} state={state} simInfo={simInfo} onRefresh={loadAll} />}
      </main>
    </div>
  );
}
