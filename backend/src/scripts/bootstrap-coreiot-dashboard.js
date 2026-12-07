const fs = require('node:fs');
const path = require('node:path');

const enabled = String(process.env.COREIOT_DASHBOARD_AUTO_IMPORT || 'true').toLowerCase() === 'true';
const token = String(process.env.COREIOT_REST_TOKEN || '').trim();
const baseUrl = String(process.env.COREIOT_REST_URL || 'https://app.coreiot.io').trim().replace(/\/+$/, '');
const authScheme = String(process.env.COREIOT_REST_AUTH_SCHEME || 'Bearer').trim();
const importMode = String(process.env.COREIOT_DASHBOARD_IMPORT_MODE || 'ensure').trim().toLowerCase();
const dashboardPath = process.env.COREIOT_DASHBOARD_FILE || path.resolve(__dirname, '../../../coreiot/smart_living_iot_-_gateway_&_child_devices.json');
const retryCount = Math.max(1, Number.parseInt(process.env.COREIOT_BOOTSTRAP_RETRIES || '25', 10));
const retryDelayMs = Math.max(250, Number.parseInt(process.env.COREIOT_BOOTSTRAP_RETRY_DELAY_MS || '2000', 10));

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function authHeaderValue() {
  const cleanToken = token.replace(/^(Bearer|ApiKey)\s+/i, '');
  return `${authScheme} ${cleanToken}`;
}

async function requestJson(endpoint, options = {}) {
  const url = new URL(endpoint, `${baseUrl}/`);
  const headers = {
    Accept: 'application/json',
    'X-Authorization': authHeaderValue(),
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
  };
  const response = await fetch(url, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!response.ok) {
    const message = typeof body === 'string' ? body : body?.message || body?.error || response.statusText;
    const error = new Error(`CoreIoT REST ${response.status} ${response.statusText}: ${message}`);
    error.status = response.status;
    throw error;
  }
  return body;
}

async function getTenantDashboards() {
  const results = [];
  for (let page = 0; page < 100; page += 1) {
    const response = await requestJson(`/api/tenant/dashboards?pageSize=100&page=${page}`);
    const entries = Array.isArray(response) ? response : response?.data;
    if (!Array.isArray(entries)) {
      throw new Error('CoreIoT returned an unexpected dashboard list response.');
    }
    results.push(...entries);
    if (Array.isArray(response) || response.hasNext !== true || entries.length === 0) break;
  }
  return results;
}

function buildDashboardPayload(source, existingId = undefined) {
  const payload = {
    title: source.title,
    configuration: source.configuration,
  };
  if (source.image !== undefined) payload.image = source.image;
  if (source.mobileHide !== undefined) payload.mobileHide = source.mobileHide;
  if (source.mobileOrder !== undefined) payload.mobileOrder = source.mobileOrder;
  if (existingId) payload.id = existingId;
  return payload;
}

async function provisionDashboard() {
  if (!enabled) {
    console.log('[CoreIoT bootstrap] Dashboard auto-import is disabled.');
    return;
  }
  if (!token) {
    console.log('[CoreIoT bootstrap] COREIOT_REST_TOKEN is empty; skipped dashboard import. Import the bundled JSON manually or provide a tenant REST token.');
    return;
  }
  if (!['ensure', 'replace'].includes(importMode)) {
    throw new Error('COREIOT_DASHBOARD_IMPORT_MODE must be "ensure" or "replace".');
  }

  const dashboard = JSON.parse(fs.readFileSync(dashboardPath, 'utf8'));
  if (!dashboard.title || !dashboard.configuration) {
    throw new Error(`Dashboard export is missing title or configuration: ${dashboardPath}`);
  }

  let dashboards;
  for (let attempt = 1; attempt <= retryCount; attempt += 1) {
    try {
      dashboards = await getTenantDashboards();
      break;
    } catch (error) {
      if (error.status && error.status < 500) throw error;
      if (attempt === retryCount) throw error;
      console.log(`[CoreIoT bootstrap] REST API not ready (attempt ${attempt}/${retryCount}); retrying.`);
      await sleep(retryDelayMs);
    }
  }

  const existing = dashboards.find((item) => String(item.title || '').trim() === dashboard.title.trim());
  if (existing && importMode === 'ensure') {
    console.log(`[CoreIoT bootstrap] Dashboard already exists; kept it unchanged: ${dashboard.title}`);
    return;
  }

  const payload = buildDashboardPayload(dashboard, existing?.id);
  await requestJson('/api/dashboard', { method: 'POST', body: payload });
  console.log(`[CoreIoT bootstrap] ${existing ? 'Updated' : 'Imported'} dashboard: ${dashboard.title}`);
}

provisionDashboard().catch((error) => {
  console.error(`[CoreIoT bootstrap] Failed: ${error.message}`);
  process.exitCode = 1;
});
