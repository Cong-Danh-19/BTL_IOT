const http = require('node:http');

const { Server } = require('socket.io');

const app = require('./app');

const env = require('./config/env');

const pool = require('./db/pool');

const telemetryService =
  require('./modules/telemetry/telemetry.service');

const commandManager =
  require('./modules/command/command.manager');

const gateway =
  require('./modules/gateway/n16r8.mqtt');

const coreIot =
  require('./modules/coreiot/coreiot.bridge');

const scheduleService =
  require('./modules/schedule/schedule.service');

const simulatorService =
  require('./modules/simulator/simulator.service');

// ======================================================
// HTTP + SOCKET.IO
// ======================================================

const server = http.createServer(app);

const io = new Server(server, {
  cors: app.locals.corsOptions,

  maxHttpBufferSize: 32768,

  pingInterval: 25000,
  pingTimeout: 20000,
});

io.use(app.locals.authorizeSocket);

app.set('io', io);

let shuttingDown = false;

// ======================================================
// DATABASE SCHEMA VALIDATION
// ======================================================

async function validateDatabase() {
  await pool.query('SELECT 1');

  const required = [
    ['device_state', 'data_origin'],
    ['device_state', 'data_stale'],
    ['device_state', 'last_gateway_at'],
    ['device_state', 'last_state_at'],
    ['device_state', 'last_telemetry_at'],
    ['telemetry_history', 'data_origin'],
    ['command_logs', 'data_origin'],
  ];

  for (const [table, column] of required) {
    const result = await pool.query(
      `
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = $1
          AND column_name = $2
      `,
      [table, column]
    );

    if (result.rowCount === 0) {
      throw new Error(
        `Missing column ${table}.${column}. ` +
        'Run migration 001_hardware_sync.sql.'
      );
    }
  }

  console.log('[DB] Database schema ready');
}

// ======================================================
// SOCKET.IO INITIAL SNAPSHOT
// ======================================================

io.on('connection', async (socket) => {
  try {
    const state =
      await telemetryService.getCurrentState();

    socket.emit('state:update', state);

    socket.emit(
      'connectivity:update',
      gateway.getConnectivity()
    );

  } catch (error) {
    console.error(
      '[SOCKET] Initial state failed:',
      error.message
    );
  }
});

// ======================================================
// START SERVER
// ======================================================

async function startServer() {
  console.log('====================================');
  console.log('SMART LIVING IoT BACKEND');
  console.log(`MODE: ${env.mode}`);
  console.log('====================================');

  await validateDatabase();

  await telemetryService.resetRuntimeState();

  await commandManager.recoverPending();

  // Command Manager là đường điều khiển duy nhất.

  commandManager.bindHooks({
    io,

    mqttPublisher:
      gateway.publishToGateway,

    gatewayReady:
      gateway.isGatewayReady,

    coreiotSync:
      coreIot.pushToCoreIot,
  });

  // Local MQTT Gateway

  await gateway.initGatewayMqtt({
    io,
  });

  // Scheduler không được tự điều khiển
  // thiết bị vật lý thay YoloUNO.

  scheduleService.startScheduler();

  // Simulator chỉ chạy trong SIMULATION mode.

  if (env.mode === 'SIMULATION') {
    simulatorService.start();

    console.log(
      '[SYSTEM] Simulation mode'
    );
  } else {
    console.log(
      '[SYSTEM] Hardware mode; simulator disabled'
    );
  }

  // Cloud service không được làm sập Local Backend.

  try {
    await coreIot.initCoreIotBridge({
      io,
    });
  } catch (error) {
    console.error(
      '[COREIOT] Initialization failed:',
      error.message
    );
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);

    server.listen(
      env.port,
      '0.0.0.0',

      () => {
        server.removeListener('error', reject);

        resolve();
      }
    );
  });

  console.log(
    `[HTTP] Listening on port ${env.port}`
  );

  console.log(
    '[SYSTEM] Backend started'
  );

  console.log(
    '[SYSTEM] Waiting for confirmed gateway heartbeat/state'
  );
}

// ======================================================
// GRACEFUL SHUTDOWN
// ======================================================

async function shutdown(signal) {
  if (shuttingDown) return;

  shuttingDown = true;

  console.log(`[SYSTEM] Shutdown: ${signal}`);

  const forceExit = setTimeout(() => {
    process.exit(1);
  }, 12000);

  forceExit.unref();

  try {
    if (typeof simulatorService.stop === 'function') {
      await simulatorService.stop();
    }

    await commandManager.failPendingOnDisconnect();

    await Promise.allSettled([
      coreIot.stopCoreIotBridge(),

      Promise.resolve().then(() =>
        gateway.stopGatewayMqtt()
      ),
    ]);

    await new Promise((resolve) => {
      io.close(resolve);
    });

    await pool.end();

    clearTimeout(forceExit);

    process.exit(0);

  } catch (error) {
    console.error(
      '[SYSTEM] Shutdown failed:',
      error.message
    );

    process.exit(1);
  }
}

process.on('SIGINT', () =>
  shutdown('SIGINT')
);

process.on('SIGTERM', () =>
  shutdown('SIGTERM')
);

// ======================================================
// ENTRY POINT
// ======================================================

startServer().catch(async (error) => {
  console.error(
    '[SYSTEM] Startup failed:',
    error.message
  );

  try {
    await Promise.allSettled([
      coreIot.stopCoreIotBridge(),

      Promise.resolve().then(() =>
        gateway.stopGatewayMqtt()
      ),
    ]);

    await pool.end();
  } finally {
    process.exit(1);
  }
});
