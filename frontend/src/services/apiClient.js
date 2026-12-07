const BASE = '/api';

export const telemetryApi = {
  getState: () => fetch(`${BASE}/state`).then((r) => r.json()),
  getHistory: (limit = 40) => fetch(`${BASE}/telemetry?limit=${limit}`).then((r) => r.json()),
};

export const commandApi = {
  dispatch: (action, payload = {}, source = 'WEB') =>
    fetch(`${BASE}/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload, source }),
    }).then(async (r) => {
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || 'Không gửi được lệnh.');
      return result;
    }),
};

export const scheduleApi = {
  update: (deviceKey, data) =>
    fetch(`${BASE}/schedules/${deviceKey}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }).then(async (r) => {
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || 'Không lưu được lịch.');
      return result;
    }),
};

export const securityApi = {
  getLogs: () => fetch(`${BASE}/logs`).then((r) => r.json()),
  getRfidCards: () => fetch(`${BASE}/rfid-cards`).then((r) => r.json()),
  addRfidCard: (uid, owner_name) =>
    fetch(`${BASE}/rfid-cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid, owner_name }),
    }).then((r) => r.json()),
  toggleRfidCard: (uid, is_active) =>
    fetch(`${BASE}/rfid-cards/${uid}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active }),
    }).then((r) => r.json()),
  exportJsonUrl: `${BASE}/export/json`,
};

export const simulatorApi = {
  runScenario: (scenario) =>
    fetch(`${BASE}/simulator/scenario`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scenario }),
    }).then(async (r) => {
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Không thể chạy kịch bản mô phỏng.');
      return data;
    }),
  toggle: (enabled) =>
    fetch(`${BASE}/simulator/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    }).then((r) => r.json()),
};
