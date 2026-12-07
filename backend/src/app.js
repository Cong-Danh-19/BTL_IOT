const express = require('express');
const cors = require('cors');

const telemetryRoutes = require('./modules/telemetry/telemetry.routes');
const commandRoutes = require('./modules/command/command.routes');
const scheduleRoutes = require('./modules/schedule/schedule.routes');
const securityRoutes = require('./modules/security/security.routes');
const simulatorRoutes = require('./modules/simulator/simulator.routes');

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Gan cac module routes theo dung 5 nhom Use Case
app.use('/api', telemetryRoutes);
app.use('/api', commandRoutes);
app.use('/api', scheduleRoutes);
app.use('/api', securityRoutes);
app.use('/api', simulatorRoutes);

module.exports = app;
