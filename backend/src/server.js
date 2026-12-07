const http = require('http');
const { Server } = require('socket.io');
const app = require('./app');
const env = require('./config/env');

const telemetryService = require('./modules/telemetry/telemetry.service');
const commandManager = require('./modules/command/command.manager');
const { initGatewayMqtt, publishToGateway } = require('./modules/gateway/n16r8.mqtt');
const { initCoreIotBridge, pushToCoreIot, pushDoorAccessFailureToCoreIot } = require('./modules/coreiot/coreiot.bridge');
const { startScheduler } = require('./modules/schedule/schedule.service');
const simulatorService = require('./modules/simulator/simulator.service');
const pool = require('./db/pool');

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
app.set('io', io);

async function startServer() {
  await pool.query('SELECT 1');

  io.on('connection', async (socket) => {
    try {
      const state = await telemetryService.getCurrentState();
      socket.emit('state:update', state);
    } catch (e) {
      // ignore startup race
    }
  });

  commandManager.bindHooks({
    io,
    mqttPublisher: publishToGateway,
    coreiotSync: pushToCoreIot,
    coreiotEventSync: pushDoorAccessFailureToCoreIot,
  });

  initGatewayMqtt({ io, coreiotSync: pushToCoreIot, coreiotEventSync: pushDoorAccessFailureToCoreIot });
  initCoreIotBridge({ io });
  startScheduler();
  simulatorService.start();

  server.listen(env.port, '0.0.0.0', () => {
    console.log(`[Smart Living IoT Modular Backend] Listening on port ${env.port}`);
  });
}

startServer().catch((error) => {
  console.error('[Smart Living IoT Modular Backend] Startup failed:', error.message);
  process.exitCode = 1;
  pool.end().catch(() => {});
});
