const fs = require('node:fs');
const path = require('node:path');

// ======================================================
// CONFIG
// ======================================================

const enabled =
  process.env.COREIOT_DASHBOARD_AUTO_IMPORT
    === 'true';

const token =
  String(
    process.env.COREIOT_REST_TOKEN || ''
  ).trim();

const baseUrl =
  String(
    process.env.COREIOT_REST_URL ||
    'https://app.coreiot.io'
  ).replace(/\/+$/, '');

const authScheme =
  process.env.COREIOT_REST_AUTH_SCHEME ||
  'Bearer';

const dashboardFile =
  process.env.COREIOT_DASHBOARD_FILE ||
  path.resolve(
    __dirname,
    '../../../coreiot/' +
    'smart_living_iot_-_gateway_&_child_devices.json'
  );

// ======================================================
// DASHBOARD VALIDATION
// ======================================================

const BLOCKED_NAMES = [
  'unlockDoor',
  'openDoor',
  'setDoorLocked',
  'unlock_door',
  'setLightSchedule',
  'setWateringSchedule',
  'setFeedSchedule',
  'updateConfig',
  'triggerScene',
  'setPanelSwitch',
  'keypad_fail',
  'keypad_pass',
];

function inspectDashboard(dashboard) {
  if (
    !dashboard ||
    typeof dashboard.title !== 'string' ||
    !dashboard.configuration ||
    typeof dashboard.configuration !== 'object'
  ) {
    throw new Error(
      'Invalid dashboard export format'
    );
  }

  const serialized =
    JSON.stringify(dashboard).toLowerCase();

  const blocked = BLOCKED_NAMES.filter(
    (name) =>
      serialized.includes(name.toLowerCase())
  );

  if (blocked.length) {
    throw new Error(
      'Legacy dashboard contains blocked controls: ' +
      blocked.join(', ')
    );
  }
}

// ======================================================
// COREIOT HTTP
// ======================================================

async function requestJson(endpoint, {
  method = 'GET',
  body,
} = {}) {
  const cleanToken = token.replace(
    /^(Bearer|ApiKey)\s+/i,
    ''
  );

  const response = await fetch(
    new URL(endpoint, `${baseUrl}/`),
    {
      method,

      redirect: 'error',

      headers: {
        Accept: 'application/json',

        'X-Authorization':
          `${authScheme} ${cleanToken}`,

        ...(body
          ? {
              'Content-Type': 'application/json',
            }
          : {}),
      },

      ...(body
        ? {
            body: JSON.stringify(body),
          }
        : {}),

      signal: AbortSignal.timeout(15000),
    }
  );

  if (!response.ok) {
    throw new Error(
      `CoreIoT REST HTTP ${response.status}`
    );
  }

  return response.json();
}

// ======================================================
// EXISTING DASHBOARDS
// ======================================================

async function findDashboard(title) {
  for (let page = 0; page < 100; page++) {
    const response = await requestJson(
      `/api/tenant/dashboards?pageSize=100&page=${page}`
    );

    const entries =
      Array.isArray(response)
        ? response
        : response?.data;

    if (!Array.isArray(entries)) {
      throw new Error(
        'Unexpected dashboard API response'
      );
    }

    const existing = entries.find(
      (entry) => entry.title === title
    );

    if (existing) return existing;

    if (
      Array.isArray(response) ||
      response.hasNext !== true
    ) {
      return null;
    }
  }

  throw new Error(
    'Dashboard list pagination limit reached'
  );
}

// ======================================================
// IMPORT — CREATE ONLY
// ======================================================

async function main() {
  if (!enabled) {
    console.log(
      '[BOOTSTRAP] Auto import disabled'
    );

    return;
  }

  if (
    process.env.COREIOT_DASHBOARD_REVIEWED
      !== 'true'
  ) {
    throw new Error(
      'Dashboard must be reviewed before import'
    );
  }

  if (!token) {
    throw new Error(
      'Missing COREIOT_REST_TOKEN'
    );
  }

  if (!['Bearer', 'ApiKey'].includes(authScheme)) {
    throw new Error(
      'Invalid REST authentication scheme'
    );
  }

  const url = new URL(baseUrl);

  if (url.protocol !== 'https:') {
    throw new Error(
      'HTTPS required for CoreIoT REST'
    );
  }

  const dashboard = JSON.parse(
    fs.readFileSync(
      dashboardFile,
      'utf8'
    )
  );

  inspectDashboard(dashboard);

  const existing = await findDashboard(
    dashboard.title
  );

  if (existing) {
    console.log(
      '[BOOTSTRAP] Dashboard already exists; unchanged.'
    );

    return;
  }

  const result = await requestJson(
    '/api/dashboard',
    {
      method: 'POST',

      body: {
        title: dashboard.title,
        configuration:
          dashboard.configuration,
      },
    }
  );

  if (!result?.id) {
    throw new Error(
      'Dashboard import unconfirmed'
    );
  }

  console.log(
    '[BOOTSTRAP] Dashboard created'
  );
}

main().catch((error) => {
  console.error(
    '[BOOTSTRAP] Failed:',
    error.message
  );

  process.exitCode = 1;
});
