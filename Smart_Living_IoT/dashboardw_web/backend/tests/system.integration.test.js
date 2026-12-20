'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const BASE_URL = (
  process.env.TEST_API_URL ||
  'http://127.0.0.1:4000/api'
).replace(/\/+$/, '');

const TOKEN =
  process.env.API_ACCESS_TOKEN || '';

const EXPECTED_MODE =
  process.env.IOT_MODE || 'HARDWARE';

const ENABLE_SIM_TESTS =
  process.env.RUN_SIMULATION_TESTS === 'true';

const TIMEOUT_MS = 15000;

const sleep = (ms) =>
  new Promise((resolve) =>
    setTimeout(resolve, ms)
  );

async function request(
  path,
  {
    method = 'GET',
    body,
    authenticated = true,
    token = TOKEN,
  } = {}
) {
  const headers = {
    Accept: 'application/json',
  };

  if (authenticated && token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (body !== undefined) {
    headers['Content-Type'] =
      'application/json';
  }

  const response = await fetch(
    `${BASE_URL}${path}`,
    {
      method,
      headers,

      ...(body !== undefined
        ? { body: JSON.stringify(body) }
        : {}),

      signal: AbortSignal.timeout(
        TIMEOUT_MS
      ),
    }
  );

  let data = null;

  try {
    data = await response.json();
  } catch {
    // Non-JSON response.
  }

  return {
    status: response.status,
    ok: response.ok,
    data,
  };
}

async function getSnapshot() {
  const response = await request('/state');

  assert.equal(response.status, 200);

  assert.equal(
    response.data.mode,
    EXPECTED_MODE
  );

  return response.data;
}

async function waitFor(
  operation,
  predicate,
  timeout = 15000
) {
  const deadline = Date.now() + timeout;

  while (Date.now() < deadline) {
    const value = await operation();

    if (predicate(value)) {
      return value;
    }

    await sleep(300);
  }

  throw new Error(
    'Condition was not confirmed before timeout'
  );
}

async function dispatch(action, payload) {
  const response = await request(
    '/commands',
    {
      method: 'POST',
      body: {
        source: 'WEB',
        action,
        payload,
      },
    }
  );

  assert.equal(response.status, 202);

  assert.ok(response.data.command_id);

  return response.data;
}

async function waitCommandResult(id) {
  return waitFor(
    async () => {
      const response =
        await request('/commands?limit=100');

      assert.equal(response.status, 200);

      assert.ok(
        Array.isArray(response.data)
      );

      return response.data.find(
        (command) =>
          command.command_id === id
      );
    },

    (command) =>
      command &&
      ['ACK', 'NACK', 'TIMEOUT']
        .includes(command.result)
  );
}

// ======================================================
// SYSTEM INTEGRATION
// ======================================================

test('Smart Living integration suite', async (t) => {

  await t.test('IT01: Backend health', async () => {
    const response = await request(
      '/health',
      {
        authenticated: false,
      }
    );

    assert.equal(response.status, 200);
  });

  await t.test('IT02: API blocks missing token', async () => {
    const response = await request(
      '/state',
      {
        authenticated: false,
      }
    );

    assert.equal(response.status, 401);
  });

  await t.test('IT03: API blocks invalid token', async () => {
    const response = await request(
      '/logs',
      {
        token: 'INVALID_TEST_TOKEN',
      }
    );

    assert.equal(response.status, 401);
  });

  await t.test('IT04: API accepts configured token', async () => {
    assert.ok(
      TOKEN.length >= 32,
      'API_ACCESS_TOKEN must be configured'
    );

    const response =
      await request('/state');

    assert.equal(response.status, 200);
  });

  await t.test('IT05: State API contract', async () => {
    const snapshot = await getSnapshot();

    assert.ok(snapshot.state);

    assert.ok(snapshot.connectivity);

    assert.ok(snapshot.capabilities);

    assert.ok(
      Array.isArray(snapshot.schedules)
    );

    assert.equal(
      typeof snapshot.connectivity.data_stale,
      'boolean'
    );

    assert.equal(
      typeof snapshot.connectivity.telemetry_stale,
      'boolean'
    );
  });

  await t.test('IT06: Telemetry origin isolation', async () => {
    const response =
      await request('/telemetry?limit=40');

    assert.equal(response.status, 200);

    assert.ok(
      Array.isArray(response.data)
    );

    for (const row of response.data) {
      assert.equal(
        row.data_origin,
        EXPECTED_MODE
      );

      for (const field of [
        'temperature_c',
        'humidity_c',
        'distance_cm',
      ]) {
        const value = row[field];

        if (value !== null &&
            value !== undefined) {
          assert.ok(
            Number.isFinite(Number(value)),
            `Invalid numeric field: ${field}`
          );
        }
      }
    }

    if (!response.data.length) {
      t.diagnostic(
        'Telemetry history empty; no real sample verified'
      );
    }
  });

  await t.test('IT07: Unsupported command rejected', async () => {
    const response = await request(
      '/commands',
      {
        method: 'POST',
        body: {
          source: 'WEB',
          action: 'INVALID_TEST_ACTION',
          payload: {},
        },
      }
    );

    assert.ok(
      [400, 403, 409, 422]
        .includes(response.status)
    );
  });

  await t.test('IT08: Invalid payload rejected', async () => {
    const response = await request(
      '/commands',
      {
        method: 'POST',
        body: {
          source: 'WEB',
          action: 'SET_LIGHT',
          payload: {
            state: 'INVALID',
          },
        },
      }
    );

    assert.ok(
      [400, 403, 409, 422]
        .includes(response.status)
    );
  });

  await t.test('IT09: Remote unlock capability enabled, keypad disabled', async () => {
    const snapshot =
      await getSnapshot();

    assert.equal(
      snapshot.capabilities.remote_door,
      true
    );

    assert.equal(
      snapshot.capabilities.keypad,
      false
    );
  });

  await t.test('IT10: Schedule API reports device schedules', async () => {
    const response =
      await request('/schedules');

    assert.equal(response.status, 200);

    assert.ok(
      Array.isArray(response.data)
    );

    for (const schedule of response.data) {
      assert.equal(schedule.supported, true);

      assert.equal(
        schedule.editable,
        schedule.confirmed
      );
    }
  });

  await t.test('IT11: Remote RFID registry disabled', async () => {
    const response = await request(
      '/rfid-cards/status'
    );

    assert.equal(response.status, 200);

    assert.equal(
      response.data.remote_registration,
      false
    );

    assert.equal(
      response.data.registry_synchronized,
      false
    );
  });

  await t.test('IT12: Command and event logs', async () => {
    const response =
      await request('/logs');

    assert.equal(response.status, 200);

    assert.ok(
      Array.isArray(
        response.data.commands
      )
    );

    assert.ok(
      Array.isArray(
        response.data.events
      )
    );
  });

  await t.test('IT13: JSON export protected', async () => {
    const unauthorized =
      await request(
        '/export/json',
        { authenticated: false }
      );

    assert.equal(
      unauthorized.status,
      401
    );

    const authorized =
      await request('/export/json');

    assert.equal(
      authorized.status,
      200
    );

    assert.ok(authorized.data);

    assert.equal(
      authorized.data.mode,
      EXPECTED_MODE
    );
  });

  await t.test('IT14: Simulator mode isolation', async () => {
    const snapshot =
      await getSnapshot();

    if (EXPECTED_MODE === 'HARDWARE') {
      assert.equal(
        snapshot.simulator.allowed,
        false
      );

      const response = await request(
        '/simulator/scenario',
        {
          method: 'POST',
          body: {
            scenario: 'T01_VISITOR',
          },
        }
      );

      assert.ok(
        [403, 409]
          .includes(response.status)
      );
    } else {
      assert.equal(
        snapshot.simulator.allowed,
        true
      );
    }
  });

  await t.test('IT15: Offline state blocks commands', async (sub) => {
    const snapshot =
      await getSnapshot();

    if (
      snapshot.connectivity.gateway_online &&
      snapshot.connectivity.data_stale === false &&
      snapshot.connectivity.espnow_connected
    ) {
      sub.skip(
        'Gateway currently online; offline behavior not exercised'
      );

      return;
    }

    assert.equal(
      snapshot.connectivity.ready_for_commands,
      false
    );
  });

  await t.test('IT16: Simulation command ACK and state', async (sub) => {
    if (
      EXPECTED_MODE !== 'SIMULATION' ||
      !ENABLE_SIM_TESTS
    ) {
      sub.skip(
        'Actuation test enabled only in isolated simulation'
      );

      return;
    }

    const snapshot =
      await getSnapshot();

    assert.equal(
      snapshot.mode,
      'SIMULATION'
    );

    assert.equal(
      snapshot.simulator.enabled,
      true
    );

    assert.equal(
      snapshot.capabilities.remote_door,
      true
    );

    const command =
      await dispatch(
        'SET_LIGHT',
        { state: 'ON' }
      );

    const result =
      await waitCommandResult(
        command.command_id
      );

    assert.equal(
      result.result,
      'ACK'
    );

    await waitFor(
      getSnapshot,
      (data) =>
        data.state.light_state === 'ON' &&
        data.connectivity.data_stale === false
    );

    const offCommand =
      await dispatch(
        'SET_LIGHT',
        { state: 'OFF' }
      );

    const offResult =
      await waitCommandResult(
        offCommand.command_id
      );

    assert.equal(offResult.result, 'ACK');

    await waitFor(
      getSnapshot,
      (data) =>
        data.state.light_state === 'OFF' &&
        data.connectivity.data_stale === false
    );
  });

  await t.test('IT17: Simulation commands rejected while ESP-NOW offline', async (sub) => {
    if (
      EXPECTED_MODE !== 'SIMULATION' ||
      !ENABLE_SIM_TESTS
    ) {
      sub.skip(
        'Requires isolated simulation mode'
      );

      return;
    }

    const before =
      await getSnapshot();

    assert.equal(
      before.simulator.enabled,
      true
    );

    assert.equal(
      before.simulator.espnowOffline,
      false,
      'Start with ESP-NOW simulator online'
    );

    const toggle = () =>
      request(
        '/simulator/scenario',
        {
          method: 'POST',
          body: {
            scenario: 'T09_TOGGLE_ESPNOW',
          },
        }
      );

    try {
      const response = await toggle();

      assert.ok(response.ok);

      await waitFor(
        getSnapshot,
        (snapshot) =>
          snapshot.connectivity
            .ready_for_commands === false
      );

      const command = await dispatch(
        'SET_LIGHT',
        { state: 'ON' }
      );

      const result =
        await waitCommandResult(
          command.command_id
        );

      assert.equal(
        result.result,
        'NACK'
      );

    } finally {
      const current =
        await getSnapshot();

      if (current.simulator.espnowOffline) {
        const restored = await toggle();

        assert.ok(restored.ok);
      }
    }
  });

});
