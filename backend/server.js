// Load environment variables FIRST (before any other imports)
const dotenv = require('dotenv');
dotenv.config();

const path = require('path');

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const session = require('express-session');

// Import middleware
const { optionalAuth } = require('./middleware/auth');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { floodLimiter, apiLimiter } = require('./middleware/rateLimiter');

// Import services
const logger = require('./services/logger');
const errorTracking = require('./services/errorTracking');

// Validate environment variables
const { validateEnv } = require('./config/validateEnv');
validateEnv();

// Process-level error handlers
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Rejection:', { reason: reason?.message || reason, stack: reason?.stack });
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', { message: error.message, stack: error.stack });
  process.exit(1);
});

// Initialize app
const app = express();
const PORT = process.env.PORT || 3000;

// Initialize error tracking (Sentry)
errorTracking.initialize(app);

// Trust proxy (for load balancers)
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', parseInt(process.env.TRUST_PROXY) || 1);
}

// ========================================
// MIDDLEWARE
// ========================================

// Sentry request handler (must be first)
app.use(errorTracking.requestHandler());

// Security headers
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'", process.env.SUPABASE_URL || '', "https://*.supabase.co"].filter(Boolean),
    }
  },
  crossOriginEmbedderPolicy: false
}));

// CORS - Allow frontend
const corsOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',')
  : [process.env.FRONTEND_URL || 'http://localhost:5173'];

app.use(cors({
  origin: corsOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key', 'X-Request-ID']
}));

// Body parsing. The `verify` callback stashes the raw request buffer on
// req.rawBody so signature-verifying routes (e.g. Recall webhook HMAC) can
// run HMAC-SHA256 over the exact bytes Recall signed. Without this, body
// parsing destroys the byte-for-byte input and verification always fails.
// Audit finding 12: 1 MB everywhere by default, so one large post cannot
// exhaust memory. Meeting and ecosystem routes carry transcripts and get
// 10 MB. express.json skips a body that is already parsed, so the larger
// route parser must come first.
const keepRawBody = (req, _res, buf) => { req.rawBody = buf; };
app.use(['/api/meetings', '/api/ecosystem'], express.json({ limit: '10mb', verify: keepRawBody }));
app.use(express.json({ limit: '1mb', verify: keepRawBody }));
app.use(express.urlencoded({ limit: '1mb', extended: true }));

// Cookie and session (for calendar OAuth)
app.use(cookieParser());
app.use(session({
  secret: process.env.SESSION_SECRET || (process.env.NODE_ENV === 'production' ? (() => { throw new Error('SESSION_SECRET is required in production'); })() : 'entomate-dev-session-secret'),
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days
  }
}));

// Request logging
if (process.env.NODE_ENV !== 'test') {
  // Use morgan for HTTP logging
  app.use(morgan(
    process.env.NODE_ENV === 'production' ? 'combined' : 'dev',
    {
      stream: {
        write: (message) => logger.http(message.trim())
      }
    }
  ));
}

// AI apps (Claude, ChatGPT) connect here with their own tokens and rate limits, so this
// sits ahead of the /api limiter and the Supabase session check.
app.use(require('./routes/mcp'));

// Per address, before the token check
app.use('/api', floodLimiter);

// Optional auth - attaches user if token present
app.use(optionalAuth);

// Rate limiting (all API routes), after optionalAuth so signed-in people are counted one by one
app.use('/api', apiLimiter);

// Request ID and timing for tracking
app.use((req, res, next) => {
  req.requestId = req.headers['x-request-id'] || `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  req.startTime = Date.now();
  res.setHeader('X-Request-ID', req.requestId);

  // Log response when finished
  res.on('finish', () => {
    const duration = Date.now() - req.startTime;
    logger.logRequest(req, res, duration);
  });

  next();
});

// ========================================
// STATIC ASSETS
// ========================================

// Logo images referenced by the landing page (../logos/ resolves to /logos/)
app.use('/logos', express.static(path.join(__dirname, '../output/logos')));

// Serve built React app static files (JS/CSS chunks etc.)
// This must come before the SPA catch-all below
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '../frontend/dist'), {
    index: false // Don't auto-serve index.html here — we control that below
  }));
}

// ========================================
// ROOT — Landing page frontdoor
// ========================================

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../output/landing/index.html'));
});

// ========================================
// HEALTH CHECK ROUTES
// ========================================

// Enhanced health routes
app.use('/health', require('./routes/health'));

// Legacy health endpoint (for backwards compatibility)
app.get('/api/health', async (req, res) => {
  try {
    const crmService = require('./services/crmService');
    const chatService = require('./services/chatService');
    const ai = require('./config/ai');

    const services = {
      gemini: 'not configured',
      database: 'not configured',
      crm: 'not configured',
      chat: 'not configured'
    };

    // Test AI (OpenAI or Gemini)
    if (ai.isConfigured()) {
      services.gemini = `connected (${ai.getProviderName()})`;
    } else {
      services.gemini = 'not configured';
    }

    // Test Supabase
    if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) {
      try {
        const { createClient } = require('@supabase/supabase-js');
        const supabase = createClient(
          process.env.SUPABASE_URL,
          process.env.SUPABASE_ANON_KEY
        );
        const { error } = await supabase.from('meetings').select('count', { count: 'exact', head: true });
        services.database = error ? `error: ${error.message}` : 'connected';
      } catch (error) {
        services.database = `error: ${error.message}`;
      }
    }

    // Test CRM
    const crmStatus = await crmService.checkConnection();
    services.crm = crmStatus.connected ? `connected (${crmStatus.provider})` : crmStatus.message;

    // Test Chat
    const chatStatus = await chatService.checkConnection();
    services.chat = chatStatus.connected ? `connected (${chatStatus.provider})` : chatStatus.message;

    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      environment: process.env.NODE_ENV,
      version: '1.0.0',
      services
    });
  } catch (error) {
    logger.logError(error, { context: 'health_check' });
    res.status(500).json({
      status: 'error',
      message: error.message
    });
  }
});

// ========================================
// API ROUTES
// ========================================

// Meetings
// Notes first: its own router, scoped to one meeting (private-or-team rule in the service).
app.use('/api/meetings/:meetingId/notes', require('./routes/meetingNotes'));
app.use('/api/meetings/:meetingId/share-link', require('./routes/meetingShare'));
app.use('/api/meetings', require('./routes/meetings'));
app.use('/api/live-meeting-rooms', require('./routes/liveMeetingRooms'));
// In-browser recorder (no bot): audio pieces in, transcript out.
app.use('/api/recordings', require('./routes/recordings'));

// Projects
app.use('/api/projects', require('./routes/projects'));

// Tasks
app.use('/api/tasks', require('./routes/tasks'));

// Automations run on the workflow engine (/api/workflows). /api/automations
// and its rules engine were removed when the modules merged (2026-11-22).

// Search
app.use('/api/search', require('./routes/search'));

// Integrations
app.use('/api/integrations', require('./routes/integrations'));

// AI Agents
app.use('/api/agents', require('./routes/agents'));

// Agent Task Intelligence (ETA, overdue, auto-assign)
app.use('/api/agent-tasks', require('./routes/agentTasks'));


// Analytics
app.use('/api/analytics', require('./routes/analytics'));

// Dashboard
app.use('/api/dashboard', require('./routes/dashboard'));

// Reports & Export
app.use('/api/reports', require('./routes/reports'));

// Calendar Integration
app.use('/api/calendar', require('./routes/calendar'));

// Workflows v2 (Node-based)
app.use('/api/workflows', require('./routes/workflows'));

// Secrets Vault
app.use('/api/secrets', require('./routes/secrets'));

// Inbound Webhooks (for workflow triggers)
app.use('/hooks', require('./routes/webhooks'));

// Learning System (AI Feedback & Pattern Detection)
app.use('/api/learning', require('./routes/learning'));

// AI Explainability Layer
app.use('/api/explainability', require('./routes/explainability'));

// ========================================
// QUICK WIN ROUTES
// ========================================

// Cross-App Search (Cmd/Ctrl+K unified search)
app.use('/api/cross-search', require('./routes/crossAppSearch'));

// Today's Intelligence Dashboard
app.use('/api/intelligence', require('./routes/intelligence'));

// Slack Notifications
app.use('/api/slack', require('./routes/slack'));

// Meeting Summary Widget
app.use('/api/meeting-summary', require('./routes/meetingSummary'));

// Workflow Templates
app.use('/api/templates', require('./routes/templates'));

// Ecosystem Bridge (Pulse + Logos Vision cross-app communication)
app.use('/api/ecosystem', require('./routes/ecosystem'));

// Internal job triggers for an external scheduler (audit finding 11)
app.use('/api/internal', require('./routes/internalJobs'));

// User & Workspace Settings
app.use('/api/settings', require('./routes/settings'));

// Stripe Checkout + Stripe webhook (billing rebuild, Phase 3)
app.use('/api/billing', require('./routes/billing'));

// AI Assistant (context-aware streaming)
app.use('/api/assistant', require('./routes/assistant'));

// Entomate AI agent loop with read tools (EAI-04)
app.use('/api/ento-ai', require('./routes/entoAi'));

// Meeting bot fleet (admin) + bot status callbacks
app.use('/api/admin/bots', require('./routes/bots'));

// The panel inside Google Meet
app.use('/api/meet-panel', require('./routes/meetPanel'));

// Web push sign-up (bot status on the phone; services/botPush.js)
app.use('/api/push', require('./routes/push'));

// Workspace invite emails
app.use('/api/workspace-invites', require('./routes/workspaceInvites'));

// Shared minutes: the token in the address is the permission
app.use('/api/shared', require('./routes/shared'));

// AI app connections of the signed-in person
app.use('/api/mcp-connections', require('./routes/mcpConnections'));

// Public consent / opt-out endpoints (P1.7 Slice 2). Token-authenticated;
// no Supabase JWT required. See backend/routes/consent.js.
app.use('/api/consent', require('./routes/consent'));

// Public GDPR right-to-delete submission + platform-admin fulfillment
// (P1.7 Slice 3). See backend/routes/dataDeletion.js.
app.use('/api/consent/data-deletion', require('./routes/dataDeletion'));


// ========================================
// SPA FALLBACK (production only)
// ========================================

// Any non-API, non-logo, non-root route serves the React SPA
// Covers: /sign-in, /sign-up, /dashboard, /meetings, etc.
if (process.env.NODE_ENV === 'production') {
  app.get(/^(?!\/(api|health|hooks|logos)\/).*/, (req, res, next) => {
    const spaIndex = path.join(__dirname, '../frontend/dist/index.html');
    res.sendFile(spaIndex, (err) => {
      if (err) next(); // Fall through to 404 if dist not built
    });
  });
}

// ========================================
// ERROR HANDLING
// ========================================

// Sentry error handler (must be before other error handlers)
app.use(errorTracking.errorHandler());

// 404 handler
app.use(notFoundHandler);

// Global error handler
app.use(errorHandler);

// ========================================
// GRACEFUL SHUTDOWN
// ========================================

async function gracefulShutdown(signal) {
  logger.info(`Received ${signal}. Starting graceful shutdown...`);

  // Stop workflow scheduler
  try {
    const workflowScheduler = require('./services/workflow/WorkflowScheduler');
    workflowScheduler.stopAll();
    logger.info('Workflow scheduler stopped');
  } catch {
    // Ignore if not initialized
  }

  try {
    require('./services/calendarAutoJoin').stop();
    require('./services/entoAi/scheduledBriefs').stop();
  } catch {
    // Ignore if not initialized
  }

  // Stop retention scheduler
  try {
    const retentionScheduler = require('./services/retentionScheduler');
    retentionScheduler.stop();
  } catch {
    // Ignore if not initialized
  }

  // Flush error tracking events
  await errorTracking.flush();

  logger.info('Graceful shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// ========================================
// START SERVER
// ========================================

if (process.env.NODE_ENV !== 'test') {
  // Verify Recall-managed bot path schema before binding the port. In prod a
  // missing migration exits the process so Render's deploy fails loud; in dev
  // we just log and continue. See backend/config/verifyBotSchema.js.
  const { verifyBotSchema } = require('./config/verifyBotSchema');

  (async () => {
    try {
      await verifyBotSchema();
    } catch (err) {
      logger.error('verifyBotSchema threw unexpectedly', { error: err.message });
      if (process.env.NODE_ENV === 'production') process.exit(1);
    }

    app.listen(PORT, () => {
    logger.info(`Entomate Backend running on http://localhost:${PORT}`);
    logger.info(`Environment: ${process.env.NODE_ENV || 'development'}`);
    logger.info(`Health check: http://localhost:${PORT}/health`);
    require('./services/dailyRoomRecording').initialize();

    if (errorTracking.isEnabled()) {
      logger.info('Error tracking: enabled (Sentry)');
    }

    // Initialize legacy scheduler service
    try {
      const schedulerService = require('./services/schedulerService');
      schedulerService.initialize();
      logger.info('Scheduler service initialized');
    } catch (error) {
      logger.warn('Scheduler service not initialized:', error.message);
    }

    // Initialize workflow scheduler (v2)
    try {
      const workflowScheduler = require('./services/workflow/WorkflowScheduler');
      workflowScheduler.initialize();
      logger.info('Workflow scheduler initialized');
    } catch (error) {
      logger.warn('Workflow scheduler not initialized:', error.message);
    }

    // Initialize ecosystem auto-sync scheduler
    try {
      const ecosystemScheduler = require('./services/ecosystemScheduler');
      ecosystemScheduler.initialize();
    } catch (error) {
      logger.warn('Ecosystem scheduler not initialized:', error.message);
    }

    // Bot alerts: lobby wait and "the bot hears nothing" emails, checked every minute.
    try {
      require('./services/botAlerts').initialize();
    } catch (error) {
      logger.warn('Bot alerts not initialized:', error.message);
    }

    // Calendar auto-join: schedule bots for upcoming meetings every 10 min
    // while awake (GitHub Actions calls /api/internal/jobs/autojoin too).
    try {
      require('./services/calendarAutoJoin').initialize();
    } catch (error) {
      logger.warn('Calendar auto-join not initialized:', error.message);
    }

    try {
      require('./services/entoAi/scheduledBriefs').initialize();
    } catch (error) {
      logger.warn('Meeting brief scheduler not initialized:', error.message);
    }

    // Follow-up emails: draft after the minutes land, send the due ones
    // every 5 min while awake (pg_cron calls /api/internal/jobs/followups too).
    try {
      require('./services/followUp').initialize();
    } catch (error) {
      logger.warn('Follow-up job not initialized:', error.message);
    }

    // Initialize retention sweep scheduler (P1.7 Slice 3 — daily 03:00 UTC)
    try {
      const retentionScheduler = require('./services/retentionScheduler');
      retentionScheduler.initialize();
    } catch (error) {
      logger.warn('Retention scheduler not initialized:', error.message);
    }
  });
  })();
}

module.exports = app;
