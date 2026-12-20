'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mqtt = require('mqtt');
const { randomUUID } = require('node:crypto');

const localProtocol =
  require('../src/modules/gateway/protocol');

const RUN_LIVE =
  process.env.RUN_MQTT_TESTS === 'true';

const MQTT_URL =
  process.env.TEST_MQTT_URL ||
  'mqtt://mosquitto:1883';

// ======================================================
// LOCAL MQTT CONTRACT
// ======================================================

test('MQ01: Topic names match deployment ACL', () => {
  const prefix =
    process.env.IOT_MODE === 'SIMULATION'
      ? 'smartliving/simulator'
      : 'smartliving/n16r8';

  const expected = {
    STATUS: `${prefix}/status`,
    STATE: `${prefix}/state`,
    TELEMETRY: `${prefix}/telemetry`,
    EVENT: `${prefix}/event`,
    ACK: `${prefix}/ack`,
    COMMAND: `${prefix}/command`,
  };

  for (const [key, topic] of
    Object.entries(expected)) {

    assert.equal(
      localProtocol.TOPICS[key],
      topic
    );
  }
});

const SUPPORTED_ACTIONS = [
  'SET_LIGHT',
  'TOGGLE_LIGHT',
  'SET_LIGHT_MODE',
  'WATER_NOW',
  'PUMP_STOP',
  'FEED_NOW',
  'SET_FEEDER_MODE',
  'UNLOCK_DOOR',
  'CLOSE_DOOR',
  'CLEAR_ALERT',
  'UPDATE_CONFIG',
  'SET_SCHEDULE',
];

test('MQ02: Supported command actions', () => {
  for (const action of SUPPORTED_ACTIONS) {
    assert.ok(
      Object.hasOwn(
        localProtocol.ACTION_MAP,
        action
      ),
      `Missing action: ${action}`
    );
  }

  for (const blocked of [
    'OPEN_DOOR',
  ]) {
    assert.equal(
      Object.hasOwn(
        localProtocol.ACTION_MAP,
        blocked
      ),
      false
    );
  }
});

// ======================================================
// MQTT CONNECTION TEST HELPERS
// ======================================================

function connectClient(options = {}) {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(
      MQTT_URL,
      {
        clientId:
          `smartliving-test-${randomUUID()}`,

        clean: true,
        reconnectPeriod: 0,
        connectTimeout: 4000,
        protocolVersion: 5,

        ...options,
      }
    );

    const timer = setTimeout(() => {
      client.end(true);

      reject(
        new Error('MQTT connect timeout')
      );
    }, 5000);

    client.once('connect', () => {
      clearTimeout(timer);
      resolve(client);
    });

    client.once('error', (error) => {
      clearTimeout(timer);
      client.end(true);
      reject(error);
    });
  });
}

function closeClient(client) {
  return new Promise((resolve) => {
    client.end(true, {}, resolve);
  });
}

function publishAsync(client, topic, data) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(
        new Error('MQTT publish timeout')
      );
    }, 5000);

    client.publish(
      topic,
      JSON.stringify(data),
      {
        qos: 1,
        retain: false,
      },
      (error, packet) => {
        clearTimeout(timeout);

        if (error) {
          reject(error);
          return;
        }

        resolve(packet);
      }
    );
  });
}

function subscribeAsync(client, topic) {
  return new Promise((resolve, reject) => {
    client.subscribe(
      topic,
      { qos: 1 },
      (error, granted) => {
        if (error) {
          reject(error);
          return;
        }

        if (
          !granted?.length ||
          granted.some(
            (item) => item.qos >= 128
          )
        ) {
          reject(
            new Error(
              'MQTT subscription denied'
            )
          );

          return;
        }

        resolve(granted);
      }
    );
  });
}

// ======================================================
// LIVE BROKER TESTS
// ======================================================

test(
  'MQ03: Anonymous MQTT connection rejected',
  { skip: !RUN_LIVE },
  async () => {
    let client;

    try {
      client = await connectClient();

    } catch (error) {
      // A network error is not evidence of auth rejection.
      assert.ok(
        [4, 5, 134, 135].includes(
          Number(error.code)
        ) ||
        /not authorized|bad username|bad user name/i
          .test(error.message)
      );

      return;
    }

    await closeClient(client);

    assert.fail(
      'Anonymous MQTT connection was accepted'
    );
  }
);

test(
  'MQ04: Backend MQTT account authenticated',
  { skip: !RUN_LIVE },
  async () => {
    assert.ok(
      process.env.LOCAL_MQTT_PASSWORD
    );

    const client = await connectClient({
      username:
        process.env.LOCAL_MQTT_USERNAME,

      password:
        process.env.LOCAL_MQTT_PASSWORD,
    });

    try {
      assert.equal(client.connected, true);

    } finally {
      await closeClient(client);
    }
  }
);

test(
  'MQ05: Backend simulation namespace round-trip',
  { skip: !RUN_LIVE },
  async () => {
    const client = await connectClient({
      username:
        process.env.LOCAL_MQTT_USERNAME,

      password:
        process.env.LOCAL_MQTT_PASSWORD,
    });

    const id = randomUUID();

    const topic =
      `smartliving/simulator/test/${id}`;

    let timer;
    let onMessage;

    try {
      await subscribeAsync(
        client,
        topic
      );

      const received = new Promise(
        (resolve, reject) => {
          timer = setTimeout(() => {
            reject(
              new Error(
                'MQTT round-trip timeout'
              )
            );
          }, 5000);

          onMessage = (
            incomingTopic,
            buffer
          ) => {
            if (incomingTopic !== topic) {
              return;
            }

            clearTimeout(timer);

            try {
              resolve(
                JSON.parse(
                  buffer.toString()
                )
              );

            } catch (error) {
              reject(error);
            }
          };

          client.on(
            'message',
            onMessage
          );
        }
      );

      // Attach rejection handler before publish.
      received.catch(() => {});

      await publishAsync(
        client,
        topic,
        {
          test_id: id,
          data_origin: 'TEST',
        }
      );

      const data = await received;

      assert.equal(data.test_id, id);

    } finally {
      clearTimeout(timer);

      if (onMessage) {
        client.off('message', onMessage);
      }

      await closeClient(client);
    }
  }
);

test(
  'MQ06: N16R8 cannot publish simulation data',
  {
    skip:
      !RUN_LIVE ||
      !process.env.N16R8_MQTT_PASSWORD,
  },
  async () => {
    const client = await connectClient({
      username:
        process.env.N16R8_MQTT_USERNAME,

      password:
        process.env.N16R8_MQTT_PASSWORD,
    });

    try {
      let denied = false;

      try {
        const packet = await publishAsync(
          client,
          `smartliving/simulator/test/${randomUUID()}`,
          { test_only: true }
        );

        denied =
          Number(packet?.reasonCode) === 135;

      } catch (error) {
        denied =
          Number(error.code) === 135 ||
          /not authorized/i.test(
            error.message
          );
      }

      assert.equal(
        denied,
        true,
        'N16R8 must not publish to simulation namespace'
      );

    } finally {
      await closeClient(client);
    }
  }
);
