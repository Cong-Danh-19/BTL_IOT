import React, { useState, useEffect } from 'react';
import { DoorOpen, KeyRound, CreditCard, ShieldAlert, Plus } from 'lucide-react';
import { securityApi } from '../../services/apiClient';

export default function DoorSecurityView({ state, events, onCommand }) {
  const [pin, setPin] = useState('');
  const [autoClose, setAutoClose] = useState(state?.auto_close_seconds || 5);
  const [cards, setCards] = useState([]);
  const [newUid, setNewUid] = useState('');
  const [newOwner, setNewOwner] = useState('');

  useEffect(() => {
    securityApi.getRfidCards().then(setCards).catch(() => {});
  }, []);

  useEffect(() => {
    if (state?.auto_close_seconds) setAutoClose(state.auto_close_seconds);
  }, [state?.auto_close_seconds]);

  const handleUnlock = (e) => {
    e.preventDefault();
    onCommand('UNLOCK_DOOR', { pin });
    setPin('');
  };

  const handleAddCard = async (e) => {
    e.preventDefault();
    if (!newUid.trim() || !newOwner.trim()) return;
    await securityApi.addRfidCard(newUid, newOwner);
    setNewUid('');
    setNewOwner('');
    setCards(await securityApi.getRfidCards());
  };

  const handleToggleCard = async (uid, current) => {
    await securityApi.toggleRfidCard(uid, !current);
    setCards(await securityApi.getRfidCards());
  };

  const securityEvents = (events || []).filter((ev) =>
    ['RFID_PASS', 'RFID_FAIL', 'KEYPAD_PASS', 'KEYPAD_FAIL', 'VISITOR'].includes(ev.event_type)
  );

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div className="space-y-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-indigo-100 p-2.5 text-indigo-600">
              <DoorOpen className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-slate-800">Điều khiển & Cấu hình Cửa (UC2 & UC3)</h3>
              <p className="text-sm text-slate-500">PIN mở cửa từ xa được cấu hình bằng DOOR_REMOTE_PIN trong file .env.</p>
            </div>
          </div>

          <form onSubmit={handleUnlock} className="mt-5 flex gap-3">
            <div className="relative flex-1">
              <KeyRound className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
              <input
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                required
                autoComplete="off"
                placeholder="Nhập mã PIN mở cửa từ xa..."
                className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm"
              />
            </div>
            <button type="submit" disabled={!pin.trim()} className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
              Mở cửa
            </button>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-5">
            <label className="block text-sm font-medium text-slate-700">
              Thời gian tự đóng cửa: <strong>{autoClose} giây</strong>
            </label>
            <div className="mt-2 flex items-center gap-3">
              <input type="range" min="2" max="20" value={autoClose} onChange={(e) => setAutoClose(Number(e.target.value))} className="flex-1" />
              <button
                onClick={() => onCommand('UPDATE_CONFIG', { auto_close_seconds: autoClose })}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Lưu cấu hình
              </button>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 mb-4">
            <CreditCard className="h-5 w-5 text-indigo-600" />
            <h3 className="text-base font-semibold text-slate-800">Danh sách thẻ RFID hợp lệ (UC5)</h3>
          </div>

          <form onSubmit={handleAddCard} className="mb-4 flex gap-2">
            <input type="text" value={newUid} onChange={(e) => setNewUid(e.target.value)} placeholder="UID Hex" className="w-36 rounded-lg border border-slate-300 px-3 py-1.5 text-sm uppercase" />
            <input type="text" value={newOwner} onChange={(e) => setNewOwner(e.target.value)} placeholder="Tên chủ thẻ..." className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            <button type="submit" className="flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900">
              <Plus className="h-4 w-4" /> Thêm
            </button>
          </form>

          <div className="divide-y divide-slate-100">
            {cards.map((c) => (
              <div key={c.uid} className="flex items-center justify-between py-2.5 text-sm">
                <div>
                  <span className="font-mono font-semibold text-indigo-700">{c.uid}</span>
                  <span className="ml-2 text-slate-700">{c.owner_name}</span>
                </div>
                <button
                  onClick={() => handleToggleCard(c.uid, c.is_active)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${c.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}
                >
                  {c.is_active ? 'Đang kích hoạt' : 'Đã khóa'}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <ShieldAlert className="h-5 w-5 text-amber-600" />
          <h3 className="text-base font-semibold text-slate-800">Sự kiện An ninh & HC-SR04 (UC5)</h3>
        </div>
        <div className="space-y-3 max-h-[480px] overflow-y-auto">
          {securityEvents.length === 0 && <p className="text-sm text-slate-400">Chưa có sự kiện an ninh nào.</p>}
          {securityEvents.map((ev) => (
            <div
              key={ev.id}
              className={`rounded-lg border p-3 text-sm ${
                ev.severity === 'ALERT' || ev.event_type.includes('FAIL')
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : 'border-slate-200 bg-slate-50 text-slate-800'
              }`}
            >
              <div className="flex items-center justify-between text-xs opacity-75">
                <span className="font-semibold">{ev.event_type}</span>
                <span>{new Date(ev.created_at).toLocaleString('vi-VN')}</span>
              </div>
              <p className="mt-1 font-medium">{ev.message}</p>
              {ev.buzzer_pattern && <p className="mt-1 text-xs text-slate-600">Buzzer: {ev.buzzer_pattern}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
