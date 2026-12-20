const express = require('express');
const cors = require('cors');

const {
  timingSafeEqual,
} = require('crypto');

const telemetryRoutes =
  require('./modules/telemetry/telemetry.routes');

const commandRoutes =
  require('./modules/command/command.routes');

const scheduleRoutes =
  require('./modules/schedule/schedule.routes');

const securityRoutes =
  require('./modules/security/security.routes');

const simulatorRoutes =
  require('./modules/simulator/simulator.routes');

// =====================================================
// EXPRESS APPLICATION
// =====================================================

const app = express();

app.disable('x-powered-by');

// =====================================================
// API AUTHENTICATION CONFIGURATION
// =====================================================

const API_ACCESS_TOKEN = String(
  process.env.API_ACCESS_TOKEN || ''
).trim();

const API_AUTH_CONFIGURED =
  API_ACCESS_TOKEN.length >= 32;

// Cho UI cũ (không gửi token) chạy trong mạng nội bộ / localhost.
// CHỈ bật khi frontend/backend chỉ mở trên 127.0.0.1.
const API_AUTH_DISABLED =
  String(process.env.API_AUTH_DISABLED || '')
    .trim()
    .toLowerCase() === 'true';

if (API_AUTH_DISABLED) {
  console.warn(
    '[SECURITY] API_AUTH_DISABLED=true — REST/Socket.IO không yêu cầu token'
  );
}

// =====================================================
// CONSTANT-TIME TOKEN VALIDATION
// =====================================================

function verifyToken(token) {
  if (
    !API_AUTH_CONFIGURED ||
    typeof token !== 'string'
  ) {
    return false;
  }

  const expected = Buffer.from(
    API_ACCESS_TOKEN,
    'utf8'
  );

  const received = Buffer.from(
    token,
    'utf8'
  );

  if (received.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(
    received,
    expected
  );
}

// =====================================================
// EXTRACT HTTP BEARER TOKEN
// =====================================================

function extractBearerToken(req) {
  const header = req.get('Authorization');

  if (typeof header !== 'string') {
    return null;
  }

  const match = header.match(
    /^Bearer\s+(\S+)$/i
  );

  return match
    ? match[1]
    : null;
}

// =====================================================
// REST API AUTHORIZATION
// =====================================================

function requireApiAuth(req, res, next) {
  if (API_AUTH_DISABLED) {
    return next();
  }

  if (!API_AUTH_CONFIGURED) {
    return res.status(503).json({
      ok: false,

      error:
        'Backend chưa được cấu hình API_ACCESS_TOKEN',
    });
  }

  const token = extractBearerToken(req);

  if (!verifyToken(token)) {
    res.setHeader(
      'WWW-Authenticate',
      'Bearer realm="SmartLivingIoT"'
    );

    return res.status(401).json({
      ok: false,

      error: 'Unauthorized',
    });
  }

  return next();
}

// =====================================================
// SOCKET.IO AUTHORIZATION
// =====================================================

function authorizeSocket(socket, next) {
  if (API_AUTH_DISABLED) {
    return next();
  }

  if (!API_AUTH_CONFIGURED) {
    const error = new Error(
      'Backend authentication is not configured'
    );

    error.data = {
      code: 'AUTH_NOT_CONFIGURED',
    };

    return next(error);
  }

  const token =
    socket.handshake?.auth?.token;

  if (!verifyToken(token)) {
    const error = new Error(
      'Unauthorized Socket.IO connection'
    );

    error.data = {
      code: 'UNAUTHORIZED',
    };

    return next(error);
  }

  return next();
}

// =====================================================
// CORS
// Same-origin deployment through Nginx is preferred.
// Cross-origin development access must be configured.
// =====================================================

const ALLOWED_ORIGINS = new Set(
  String(
    process.env.API_ALLOWED_ORIGINS || ''
  )
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)
);

const corsOptions = {
  origin(origin, callback) {
    if (!origin) {
      return callback(null, false);
    }

    return callback(
      null,
      ALLOWED_ORIGINS.has(origin)
    );
  },

  methods: [
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS',
  ],

  allowedHeaders: [
    'Content-Type',
    'Authorization',
  ],

  exposedHeaders: [
    'Content-Disposition',
    'X-RFID-Registry-Status',
  ],

  credentials: false,

  maxAge: 600,
};

app.use(cors(corsOptions));

// =====================================================
// SECURITY RESPONSE HEADERS
// =====================================================

app.use((req, res, next) => {
  res.setHeader(
    'X-Content-Type-Options',
    'nosniff'
  );

  res.setHeader(
    'X-Frame-Options',
    'DENY'
  );

  res.setHeader(
    'Referrer-Policy',
    'no-referrer'
  );

  return next();
});

// =====================================================
// JSON REQUEST PARSER
// =====================================================

app.use(express.json({
  limit: '32kb',
  strict: true,
}));

// =====================================================
// PUBLIC HEALTH CHECK
// No sensor values or device control.
// =====================================================

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',

    service: 'smart-living-iot-backend',

    authentication_configured:
      API_AUTH_CONFIGURED,

    timestamp: new Date().toISOString(),
  });
});

// =====================================================
// PROTECTED API
// =====================================================

app.use(
  '/api',

  (req, res, next) => {
    res.setHeader(
      'Cache-Control',
      'no-store'
    );

    return next();
  },

  requireApiAuth
);

// =====================================================
// ROUTE REGISTRATION
// =====================================================

app.use('/api', telemetryRoutes);

app.use('/api', commandRoutes);

app.use('/api', scheduleRoutes);

app.use('/api', securityRoutes);

app.use('/api', simulatorRoutes);

// =====================================================
// API NOT FOUND
// =====================================================

app.use('/api', (req, res) => {
  res.status(404).json({
    ok: false,

    error: 'API endpoint not found',
  });
});

// =====================================================
// CENTRAL ERROR HANDLER
// =====================================================

app.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }

  if (error.type === 'entity.too.large') {
    return res.status(413).json({
      ok: false,

      error: 'JSON payload quá lớn',
    });
  }

  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({
      ok: false,

      error: 'JSON request không hợp lệ',
    });
  }

  console.error(
    '[HTTP ERROR]',
    error.message
  );

  return res.status(500).json({
    ok: false,

    error: 'Internal Server Error',
  });
});

// =====================================================
// SHARE AUTHENTICATION HELPERS WITH SERVER.JS
// =====================================================

app.locals.authorizeSocket = authorizeSocket;

app.locals.corsOptions = corsOptions;

app.locals.apiAuthConfigured =
  API_AUTH_CONFIGURED;

module.exports = app;
