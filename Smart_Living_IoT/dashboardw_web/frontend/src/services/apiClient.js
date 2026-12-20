const BASE = '/api';
const REQUEST_TIMEOUT_MS = 10000;

let accessToken = '';

// ======================================================
// ACCESS TOKEN
// ======================================================

export function setAccessToken(token = '') {
  accessToken = String(token).trim();
}

export function getAccessToken() {
  return accessToken;
}

// ======================================================
// API ERROR
// ======================================================

export class ApiError extends Error {
  constructor(message, status = 0, details = null) {
    super(message);

    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

// ======================================================
// HTTP REQUEST
// ======================================================

async function request(path, options = {}) {
  const {
    method = 'GET',
    body,
    responseType = 'json',
    authenticated = true,
  } = options;

  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  const headers = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (authenticated && accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  try {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers,
      cache: 'no-store',
      signal: controller.signal,

      ...(body !== undefined
        ? { body: JSON.stringify(body) }
        : {}),
    });

    if (!response.ok) {
      let details = null;

      try {
        details = await response.json();
      } catch {
        // Response không chứa JSON.
      }

      let message =
        details?.error ||
        details?.message ||
        `HTTP ${response.status}`;

      if (response.status === 401) {
        message = 'Access Token không hợp lệ.';
      }

      if (response.status === 503) {
        message =
          details?.error ||
          'Backend chưa sẵn sàng hoặc chưa cấu hình xác thực.';
      }

      throw new ApiError(
        message,
        response.status,
        details
      );
    }

    if (responseType === 'blob') {
      return response.blob();
    }

    if (response.status === 204) {
      return null;
    }

    return await response.json();

  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    if (error.name === 'AbortError') {
      throw new ApiError(
        'Backend không phản hồi trong thời gian cho phép.'
      );
    }

    throw new ApiError(
      'Không thể kết nối đến WebServer.'
    );

  } finally {
    clearTimeout(timeout);
  }
}

// ======================================================
// SYSTEM API
// ======================================================

export const systemApi = {
  getHealth: () =>
    request('/health', {
      authenticated: false,
    }),
};

// ======================================================
// TELEMETRY API
// ======================================================

export const telemetryApi = {
  getState: () => request('/state'),

  getHistory: (limit = 40) =>
    request(
      `/telemetry?limit=${encodeURIComponent(limit)}`
    ),
};

// ======================================================
// COMMAND API
// ======================================================

export const commandApi = {
  dispatch: (
    action,
    payload = {},
    source = 'WEB'
  ) =>
    request('/commands', {
      method: 'POST',
      body: {
        source,
        action,
        payload,
      },
    }),

  getRecent: (limit = 100) =>
    request(
      `/commands?limit=${encodeURIComponent(limit)}`
    ),
};

// ======================================================
// SCHEDULE API — READ ONLY
// ======================================================

export const scheduleApi = {
  getAll: () => request('/schedules'),

  getArchive: () =>
    request('/schedules/archive'),
};

// ======================================================
// SECURITY API
// ======================================================

export const securityApi = {
  getLogs: () => request('/logs'),

  getArchive: () =>
    request('/logs/archive'),

  getRfidCards: () =>
    request('/rfid-cards'),

  getRfidStatus: () =>
    request('/rfid-cards/status'),

  exportJson: () =>
    request('/export/json', {
      responseType: 'blob',
    }),
};

// ======================================================
// SIMULATOR API
// ======================================================

export const simulatorApi = {
  getStatus: () =>
    request('/simulator/status'),

  runScenario: (scenario) =>
    request('/simulator/scenario', {
      method: 'POST',
      body: {
        scenario,
      },
    }),

  toggle: (enabled) =>
    request('/simulator/toggle', {
      method: 'POST',
      body: {
        enabled,
      },
    }),
};
