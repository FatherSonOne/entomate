/**
 * Calendar API Routes
 * One connected calendar per person: Google Calendar or Outlook.
 */

const express = require('express');
const router = express.Router();
const { supabase } = require('../config/supabase');
const calendarService = require('../services/calendarService');
const outlook = require('../services/outlookCalendar');
const log = require('../utils/log');
const { authenticate, authorizeOrgRole } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const schemas = require('../schemas/calendar');
const { attachOrgIds } = require('../utils/orgContext');
const autoJoin = require('../services/calendarAutoJoin');
const { readCalendarSettings, updateCalendarSettings } = require('../services/calendarSettings');
const followUpPrefs = require('../services/followUpPrefs');
const hostTold = require('../services/hostTold');
const { createState, verifyState } = require('../utils/oauthState');
const { calendarEventId, getCalendarProfile, setCalendarProfile, validateProfileChoice } = require('../services/meetingIntelligenceProfile');
router.use(attachOrgIds); // org-owned tables below are limited to req.orgIds (audit finding 3)

// Initialize calendar service
calendarService.initialize();

/** @returns {'google'|'microsoft'|null} */
const providerOf = (tokens) => (tokens ? (tokens.provider === 'microsoft' ? 'microsoft' : 'google') : null);

/** Tokens that save themselves when refreshed. Outlook replaces its refresh token each time. */
const liveTokens = (userId, tokens) => tokens && ({
  ...tokens, _onRefresh: (next) => autoJoin.persistTokens(userId, next, tokens),
});

/**
 * GET /api/calendar/status
 * Check calendar integration status
 */
router.get('/status', async (req, res) => {
  const isConfigured = calendarService.isConfigured();

  // Check for tokens in session first, then DB
  let hasTokens = !!req.session?.calendarTokens;
  let tokens = req.session?.calendarTokens || null;
  if (!hasTokens && supabase) {
    // Try to resolve user from Authorization header (optional — non-blocking)
    try {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        const { data: { user } } = await supabase.auth.getUser(token);
        if (user?.id) {
          const { data } = await supabase
            .from('user_settings')
            .select('calendar_json')
            .eq('user_id', user.id)
            .single();
          tokens = data?.calendar_json?.tokens || null;
          hasTokens = !!tokens;
        }
      }
    } catch (e) {
      // Not critical — fall through to session check
    }
  }

  const outlookReady = calendarService.isConfigured('microsoft');
  res.json({
    configured: isConfigured,
    connected: hasTokens,
    provider: providerOf(tokens),
    providers: { google: calendarService.isConfigured('google'), microsoft: outlookReady },
    ...(outlookReady ? { outlook: { redirectUri: outlook.redirectUri(), adminConsentUrl: outlook.adminConsentUrl() } } : {}),
    // Shown so a redirect_uri_mismatch can be checked against Google Cloud.
    redirectUri: calendarService.redirectUri(),
    message: isConfigured
      ? (hasTokens ? 'Calendar connected' : 'Not connected - authorization required')
      : 'No calendar provider configured - add the Google or Microsoft client id and secret'
  });
});

/**
 * GET /api/calendar/auth?provider=google|microsoft
 * Get OAuth authorization URL
 */
router.get('/auth', authenticate, (req, res) => {
  try {
    const provider = req.query.provider === 'microsoft' ? 'microsoft' : 'google';
    if (!calendarService.isConfigured(provider)) {
      return res.status(503).json({
        error: 'Calendar service not configured',
        setup: provider === 'microsoft'
          ? 'Add MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET (docs/setup/OUTLOOK_CALENDAR.md)'
          : 'Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI to .env'
      });
    }

    // Signed: the callback learns who is connecting from this, not a cookie.
    const state = createState({ userId: req.user.id, returnUrl: req.query.returnUrl, provider });
    const authUrl = calendarService.getAuthUrl(state, provider);

    res.json({ authUrl });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/calendar/callback
 * OAuth callback handler
 */
router.get('/callback', async (req, res) => {
  const { code, state, error: providerError } = req.query;
  // A Microsoft 365 admin approved Entomate for their organization. They may not have an
  // Entomate account, and nothing is connected or changed here: Microsoft keeps the approval.
  if (req.query.admin_consent !== undefined && !code && !providerError) {
    return res.type('text/plain').send('Entomate is approved for your organization. People can now connect their Outlook calendar in Entomate. You can close this page.');
  }
  const verified = verifyState(state);
  if (!verified) return res.status(400).json({ error: 'Invalid or expired calendar authorization' });

  const { userId, returnUrl, provider = 'google' } = verified;
  const reason = (why) => `calendar_error=${provider === 'microsoft' ? 'outlook_' : ''}${why}`;
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  const separator = returnUrl.includes('?') ? '&' : '?';
  const returnToApp = (result) => res.redirect(`${frontendUrl}${returnUrl}${separator}${result}`);

  if (providerError === 'access_denied') return returnToApp(reason('cancelled'));
  if (typeof code !== 'string' || !code || providerError) {
    if (providerError) log.warn('Calendar sign-in was refused', { provider, error: String(providerError).slice(0, 80), detail: String(req.query.error_description || '').slice(0, 300) });
    return returnToApp(reason('failed'));
  }

  try {
    const tokens = await calendarService.getTokensFromCode(code, provider);
    if (!tokens?.access_token || !tokens.refresh_token) throw new Error('Offline calendar access was not granted');

    // A changed account must not inherit consent, overrides or booked calls
    // from the old calendar. Keep it connected until the new grant is saved.
    const switchedAt = new Date();
    const saved = await updateCalendarSettings(userId, () => ({
      tokens, connected_at: switchedAt.toISOString(),
    }), { create: true });
    if (!saved) throw new Error('Calendar connection was not saved');

    // Only withdraw bookings created before the switch. A newly enabled rule
    // in another tab may already be scheduling calls for the new calendar.
    await autoJoin.withdrawScheduled(userId, switchedAt, { createdBefore: switchedAt }).catch((err) =>
      log.warn('Auto-join withdraw on calendar change failed:', err.message));
    if (req.session) delete req.session.calendarTokens;
    res.clearCookie('calendar_tokens');
    return returnToApp('connected=true');
  } catch (error) {
    log.error('Calendar OAuth error:', { provider, error: error.message || error });
    return returnToApp(reason(error.graphCode === 'MailboxNotEnabledForRESTAPI' ? 'no_mailbox' : 'failed'));
  }
});

/**
 * POST /api/calendar/disconnect
 * Disconnect calendar integration
 */
router.post('/disconnect', authenticate, async (req, res) => {
  try {
    await updateCalendarSettings(req.user.id, () => ({}));
  } catch (error) {
    log.error('Failed to disconnect calendar', { error: error.message });
    return res.status(500).json({ error: 'Failed to disconnect the calendar' });
  }
  // Clear the connection first so the scheduler stops dispatching new bots.
  await autoJoin.withdrawScheduled(req.user.id).catch((err) =>
    log.warn('Auto-join withdraw on disconnect failed:', err.message));
  // Clear session/cookie fallbacks
  if (req.session) {
    delete req.session.calendarTokens;
  }
  res.clearCookie('calendar_tokens');
  res.json({ success: true, message: 'Calendar disconnected' });
});

/**
 * Get tokens — checks DB first, then session/cookie as fallback.
 * If tokens are found in session/cookie but not yet in DB, saves them (migration path).
 */
const getTokens = async (req) => {
  // 1. Check DB (preferred storage)
  if (supabase && req.user?.id) {
    try {
      const { data } = await supabase
        .from('user_settings')
        .select('calendar_json')
        .eq('user_id', req.user.id)
        .single();

      if (data?.calendar_json?.tokens) {
        return data.calendar_json.tokens;
      }
    } catch (e) {
      // Table may not have the column yet — fall through
    }
  }

  // 2. Session fallback
  if (req.session?.calendarTokens) {
    const tokens = req.session.calendarTokens;
    // Migrate to DB if user is known
    saveTokensToDB(req.user?.id, tokens);
    return tokens;
  }

  // 3. Cookie fallback
  if (req.cookies?.calendar_tokens) {
    try {
      const tokens = JSON.parse(req.cookies.calendar_tokens);
      saveTokensToDB(req.user?.id, tokens);
      return tokens;
    } catch (e) {
      return null;
    }
  }

  return null;
};

/**
 * Persist calendar tokens to user_settings DB (non-blocking)
 */
const saveTokensToDB = (userId, tokens) => {
  if (!supabase || !userId || !tokens) return Promise.resolve();
  const { _onRefresh, ...clean } = tokens;
  return updateCalendarSettings(userId, (prev) => ({
    ...prev,
    tokens: clean,
    connected_at: new Date().toISOString(),
  }), { create: true }).catch((err) => log.warn('Failed to save calendar tokens to DB:', err.message));
};

/**
 * Middleware to require calendar connection
 */
const requireCalendar = async (req, res, next) => {
  const tokens = await getTokens(req);
  if (!tokens) {
    return res.status(401).json({
      error: 'Calendar not connected',
      authUrl: calendarService.isConfigured() ? '/api/calendar/auth' : null
    });
  }
  // Attach refresh callback so calendarService can persist updated tokens
  const original = { ...tokens };
  tokens._onRefresh = (updatedTokens) => {
    // Save refreshed tokens to DB
    autoJoin.persistTokens(req.user.id, updatedTokens, original, supabase);
    // Also update session for current request
    if (req.session) {
      req.session.calendarTokens = updatedTokens;
    }
  };

  req.calendarTokens = tokens;
  next();
};

/**
 * GET /api/calendar/calendars
 * List user's calendars
 */
router.get('/calendars', authenticate, requireCalendar, async (req, res) => {
  try {
    const calendars = await calendarService.listCalendars(req.calendarTokens);
    res.json({
      calendars: calendars.map(cal => ({
        id: cal.id,
        summary: cal.summaryOverride || cal.summary,
        primary: cal.primary || false,
        backgroundColor: cal.backgroundColor,
        accessRole: cal.accessRole
      }))
    });
  } catch (error) {
    log.error('Error listing calendars:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to list calendars', details: error.message });
  }
});

/**
 * GET /api/calendar/events
 * Get calendar events
 */
router.get('/events', authenticate, requireCalendar, async (req, res) => {
  try {
    const { calendarId, days = 30 } = req.query;
    const { addDays } = require('date-fns');

    const events = await calendarService.getEvents(req.calendarTokens, {
      calendarId: calendarId || 'primary',
      timeMin: new Date().toISOString(),
      timeMax: addDays(new Date(), parseInt(days)).toISOString()
    });

    res.json({
      events: events.map(event => ({
        id: event.id,
        title: event.summary,
        description: event.description,
        start: event.start?.dateTime || event.start?.date,
        end: event.end?.dateTime || event.end?.date,
        allDay: !event.start?.dateTime,
        location: event.location,
        htmlLink: event.htmlLink,
        meetingLink: autoJoin.meetingLink(event)?.url || null,
        status: event.status,
        colorId: event.colorId
      }))
    });
  } catch (error) {
    log.error('Error getting events:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to get events', details: error.message });
  }
});

/**
 * POST /api/calendar/events
 * Create a calendar event
 */
router.post('/events', authenticate, requireCalendar, validate(schemas.createEvent), async (req, res) => {
  try {
    const { calendarId = 'primary', ...eventData } = req.body;

    if (!eventData.title || !eventData.startDate) {
      return res.status(400).json({ error: 'title and startDate are required' });
    }

    const event = await calendarService.createEvent(req.calendarTokens, eventData, calendarId);

    res.status(201).json({
      success: true,
      event: {
        id: event.id,
        title: event.summary,
        htmlLink: event.htmlLink
      }
    });
  } catch (error) {
    log.error('Error creating event:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to create event', details: error.message });
  }
});

/**
 * PATCH /api/calendar/events/:eventId
 * Update a calendar event
 */
router.patch('/events/:eventId', authenticate, requireCalendar, validate(schemas.updateEvent), async (req, res) => {
  try {
    const { eventId } = req.params;
    const { calendarId = 'primary', ...eventData } = req.body;

    const event = await calendarService.updateEvent(req.calendarTokens, eventId, eventData, calendarId);

    res.json({
      success: true,
      event: {
        id: event.id,
        title: event.summary,
        htmlLink: event.htmlLink
      }
    });
  } catch (error) {
    log.error('Error updating event:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to update event', details: error.message });
  }
});

/**
 * DELETE /api/calendar/events/:eventId
 * Delete a calendar event
 */
router.delete('/events/:eventId', authenticate, requireCalendar, async (req, res) => {
  try {
    const { eventId } = req.params;
    const { calendarId = 'primary' } = req.query;

    await calendarService.deleteEvent(req.calendarTokens, eventId, calendarId);

    res.json({ success: true, message: 'Event deleted' });
  } catch (error) {
    log.error('Error deleting event:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to delete event', details: error.message });
  }
});

/**
 * POST /api/calendar/sync/action-item/:id
 * Sync a single action item to calendar
 */
router.post('/sync/action-item/:id', authenticate, requireCalendar, validate(schemas.syncActionItem), async (req, res) => {
  try {
    const { id } = req.params;
    const { calendarId = 'primary' } = req.body;

    if (!supabase) {
      return res.status(503).json({ error: 'Database not configured' });
    }

    const { data: actionItem, error } = await supabase
      .from('action_items')
      .select('*')
      .in('org_id', req.orgIds)
      .eq('id', id)
      .single();

    if (error || !actionItem) {
      return res.status(404).json({ error: 'Action item not found' });
    }

    if (!actionItem.due_date) {
      return res.status(400).json({ error: 'Action item has no due date' });
    }

    const event = await calendarService.createEventFromActionItem(req.calendarTokens, actionItem, calendarId);

    res.json({
      success: true,
      event: {
        id: event.id,
        title: event.summary,
        htmlLink: event.htmlLink
      }
    });
  } catch (error) {
    log.error('Error syncing action item:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to sync action item', details: error.message });
  }
});

/**
 * POST /api/calendar/sync/action-items
 * Sync all action items with due dates to calendar
 */
router.post('/sync/action-items', authenticate, requireCalendar, validate(schemas.syncActionItems), async (req, res) => {
  try {
    const { calendarId = 'primary', meetingId } = req.body;

    if (!supabase) {
      return res.status(503).json({ error: 'Database not configured' });
    }

    let query = supabase
      .from('action_items')
      .select('*')
      .in('org_id', req.orgIds)
      .not('due_date', 'is', null)
      .not('status', 'in', '("done","complete","completed","cancelled")');

    if (meetingId) {
      query = query.eq('meeting_id', meetingId);
    }

    const { data: actionItems, error } = await query;

    if (error) throw error;

    const results = await calendarService.syncActionItemsToCalendar(
      req.calendarTokens,
      actionItems || [],
      calendarId
    );

    res.json({
      success: true,
      synced: results.synced.length,
      errors: results.errors.length,
      details: results
    });
  } catch (error) {
    log.error('Error syncing action items:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to sync action items', details: error.message });
  }
});

/**
 * POST /api/calendar/sync/meeting/:id
 * Sync meeting to calendar
 */
router.post('/sync/meeting/:id', authenticate, requireCalendar, validate(schemas.syncMeeting), async (req, res) => {
  try {
    const { id } = req.params;
    const { calendarId = 'primary' } = req.body;

    if (!supabase) {
      return res.status(503).json({ error: 'Database not configured' });
    }

    const { data: meeting, error } = await supabase
      .from('meetings')
      .select('*')
      .in('org_id', req.orgIds)
      .eq('id', id)
      .single();

    if (error || !meeting) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    const event = await calendarService.createEventFromMeeting(req.calendarTokens, meeting, calendarId);

    res.json({
      success: true,
      event: {
        id: event.id,
        title: event.summary,
        htmlLink: event.htmlLink
      }
    });
  } catch (error) {
    log.error('Error syncing meeting:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to sync meeting', details: error.message });
  }
});

/**
 * GET /api/calendar/upcoming
 * Get upcoming deadlines and events combined view
 */
router.get('/upcoming', authenticate, async (req, res) => {
  try {
    const { days = 14 } = req.query;
    const { addDays } = require('date-fns');

    const now = new Date();
    const endDate = addDays(now, parseInt(days));

    // Get calendar events (only if a calendar is connected)
    let calendarEvents = [];
    const tokens = await getTokens(req);
    if (tokens && calendarService.isConfigured()) {
      try {
        const events = await calendarService.getEvents(liveTokens(req.user.id, tokens), {
          timeMin: now.toISOString(),
          timeMax: endDate.toISOString()
        });
        calendarEvents = events.map(e => ({
          type: 'calendar',
          id: e.id,
          title: e.summary,
          date: e.start?.dateTime || e.start?.date,
          allDay: !e.start?.dateTime,
          source: providerOf(tokens) === 'microsoft' ? 'outlook_calendar' : 'google_calendar',
          // For carry-forward on Today: who is invited (not the room or yourself twice).
          attendees: (e.attendees || [])
            .filter(a => !a.resource)
            .map(a => ({ name: a.displayName || null, email: a.email || null }))
        }));
      } catch (e) {
        log.info('Could not fetch calendar events:', e.message);
      }
    }

    // Get action items with due dates
    let actionItems = [];
    if (supabase) {
      const { data } = await supabase
        .from('action_items')
        .select('id, task_description, due_date, priority, status')
        .in('org_id', req.orgIds)
        .not('due_date', 'is', null)
        .not('status', 'in', '("done","complete","completed","cancelled")')
        .gte('due_date', now.toISOString())
        .lte('due_date', endDate.toISOString())
        .order('due_date');

      actionItems = (data || []).map(item => ({
        type: 'action_item',
        id: item.id,
        title: item.task_description,
        date: item.due_date,
        priority: item.priority,
        status: item.status,
        source: 'entomate'
      }));
    }


    // Combine and sort by date
    const allItems = [...calendarEvents, ...actionItems]
      .sort((a, b) => new Date(a.date) - new Date(b.date));

    res.json({
      upcoming: allItems,
      counts: {
        calendarEvents: calendarEvents.length,
        actionItems: actionItems.length,
        total: allItems.length
      }
    });
  } catch (error) {
    log.error('Error getting upcoming items:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to get upcoming items', details: error.message });
  }
});

/**
 * GET /api/calendar/auto-join
 * The user's auto-join settings and what it will do with their next day.
 */
router.get('/auto-join', authenticate, async (req, res) => {
  try {
    const tokens = await getTokens(req);
    const { data } = await supabase
      .from('user_settings')
      .select('calendar_json')
      .eq('user_id', req.user.id)
      .maybeSingle();
    const settings = autoJoin.normalizeSettings(data?.calendar_json?.auto_join);
    let upcoming = [];
    let previewError = null;
    if (tokens && calendarService.isConfigured()) {
      try {
        upcoming = await autoJoin.preview(req.user.id, liveTokens(req.user.id, tokens), settings);
      } catch (err) {
        previewError = err.code === 'shared_calendar_unavailable' ? err.message : 'Could not read your calendar. Try connecting it again.';
        log.warn('Auto-join preview failed:', err.message);
      }
    }
    res.json({
      configured: calendarService.isConfigured(),
      botsConfigured: Boolean(process.env.RECALL_API_KEY),
      connected: Boolean(tokens),
      provider: providerOf(tokens),
      settings,
      upcoming,
      previewError,
      health: autoJoin.healthOf(data?.calendar_json)
    });
  } catch (error) {
    log.error('Error getting auto-join settings:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to load auto-join settings' });
  }
});

/** A sync from the app runs at most this often per person; the scheduled runs cover the rest. */
const SYNC_MIN_GAP_MS = 5 * 60 * 1000;

/**
 * GET /api/calendar/auto-join/health
 * When auto-join last checked this person's calendar, and meetings it missed.
 */
router.get('/auto-join/health', authenticate, async (req, res) => {
  try {
    const row = await readCalendarSettings(req.user.id);
    res.set('Cache-Control', 'no-store');
    res.json({ enabled: autoJoin.normalizeSettings(row?.calendar_json?.auto_join).enabled, ...autoJoin.healthOf(row?.calendar_json) });
  } catch (error) {
    log.error('Error reading auto-join health:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to read auto-join status' });
  }
});

/**
 * POST /api/calendar/auto-join/sync
 * Check this person's calendar now (the app calls it when opened), so a skipped
 * scheduled run cannot leave a meeting without its bot. At most every 5 minutes.
 */
router.post('/auto-join/sync', authenticate, async (req, res) => {
  try {
    const row = await readCalendarSettings(req.user.id);
    const health = autoJoin.healthOf(row?.calendar_json);
    const enabled = autoJoin.normalizeSettings(row?.calendar_json?.auto_join).enabled;
    const recent = health.lastRunAt && Date.now() - Date.parse(health.lastRunAt) < SYNC_MIN_GAP_MS;
    if (!enabled || recent || !calendarService.isConfigured() || !process.env.RECALL_API_KEY) {
      return res.json({ ran: false, enabled, ...health });
    }
    const result = await autoJoin.runForUser(row);
    const after = autoJoin.healthOf((await readCalendarSettings(req.user.id))?.calendar_json);
    res.json({ ran: true, enabled, scheduled: result.scheduled, ...after });
  } catch (error) {
    log.error('Error syncing auto-join:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to check your calendar' });
  }
});

/**
 * POST /api/calendar/auto-join/missed/dismiss  { key }
 * Hide a missed-meeting notice.
 */
router.post('/auto-join/missed/dismiss', authenticate, async (req, res) => {
  try {
    const key = typeof req.body?.key === 'string' ? req.body.key : '';
    await updateCalendarSettings(req.user.id, (json) => {
      const h = json.auto_join_health || {};
      const missed = (Array.isArray(h.missed) ? h.missed : [])
        .map((m) => (m.key === key ? { ...m, dismissedAt: new Date().toISOString() } : m));
      return { ...json, auto_join_health: { ...h, missed } };
    });
    res.json({ success: true });
  } catch (error) {
    log.error('Error dismissing missed auto-join:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to dismiss' });
  }
});

/**
 * PUT /api/calendar/auto-join
 * Switch auto-join on or off. Turning it on needs a connected calendar, an
 * org the user owns or administers, and their consent: they confirm that
 * the people they invite are told the meeting is recorded. Turning it off
 * withdraws bots that have not joined yet.
 */
router.put('/auto-join', authenticate, validate(schemas.autoJoin), async (req, res) => {
  try {
    const { enabled } = req.body;
    const settings = await autoJoin.configure(req.user.id, req.orgIds || [], req.body);

    let withdrawn = 0;
    if (!enabled) {
      // The setting is saved; a failed withdraw must not report it as failed.
      withdrawn = await autoJoin.withdrawScheduled(req.user.id, new Date(), { keepBookings: true }).catch((err) => {
        log.warn('Auto-join withdraw failed:', err.message);
        return 0;
      });
    }

    res.json({ settings, withdrawn });
  } catch (error) {
    if (error instanceof autoJoin.SettingsError) {
      return res.status(error.status).json({ error: error.code, message: error.message });
    }
    log.error('Error saving auto-join settings:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to save auto-join settings' });
  }
});

/**
 * GET /api/calendar/upcoming-meetings?days=60
 * Meetings › Upcoming: calendar events for the next days with what the bot
 * will do for each (join, reason, the person's own skip/join) and why.
 */
router.get('/upcoming-meetings', authenticate, async (req, res) => {
  try {
    const { data } = await supabase
      .from('user_settings')
      .select('calendar_json')
      .eq('user_id', req.user.id)
      .maybeSingle();
    const calendarJson = data?.calendar_json || {};
    const settings = autoJoin.normalizeSettings(calendarJson.auto_join);
    const tokens = calendarJson.tokens || null;
    const base = {
      configured: calendarService.isConfigured(),
      connected: Boolean(tokens),
      provider: providerOf(tokens),
      providers: { google: calendarService.isConfigured('google'), microsoft: calendarService.isConfigured('microsoft') },
      autoJoin: { enabled: settings.enabled, scope: settings.scope, leadMinutes: settings.lead_minutes },
      workspaceId: settings.org_id,
      health: autoJoin.healthOf(calendarJson),
      events: [],
      error: null
    };
    if (!tokens || !base.configured) return res.json(base);
    try {
      const prefs = followUpPrefs.normalizePrefs(calendarJson.follow_up_prefs);
      const told = hostTold.normalize(calendarJson.host_told);
      base.events = (await autoJoin.upcoming(req.user.id, liveTokens(req.user.id, tokens), settings, { days: req.query.days })).filter(followUpPrefs.isMeeting).map((e) => ({
        ...e,
        followUp: e.key ? followUpPrefs.prefFor(prefs, { keys: [e.key, ...(e.copyKeys || [])], seriesId: e.seriesId }) : null,
        hostToldAt: e.key ? hostTold.toldAt(told, { eventKey: e.key, copyKeys: e.copyKeys, seriesId: e.seriesId }) : null,
      }));
    } catch (err) {
      log.warn('Upcoming meetings failed:', err.message);
      base.error = err.code === 'shared_calendar_unavailable' ? err.message : 'Could not read your calendar. Try connecting it again.';
    }
    res.set('Cache-Control', 'no-store');
    res.json(base);
  } catch (error) {
    log.error('Error getting upcoming meetings:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to load upcoming meetings' });
  }
});

const profileRoles = ['owner', 'admin'];

router.put('/meeting-room', authenticate, authorizeOrgRole(profileRoles, req => req.body?.workspaceId), async (req, res) => {
  try {
    await autoJoin.saveRoom(req.user.id, req.orgId, req.body.eventKey, req.body.address);
    res.json({ saved: true });
  } catch (error) {
    if (error instanceof autoJoin.SettingsError) return res.status(error.status).json({ message: error.message });
    log.warn('Could not update the bot room', { error: error.message });
    res.status(500).json({ message: 'Could not save the bot room. Refresh Upcoming and try again.' });
  }
});

router.get('/meeting-profile', authenticate, authorizeOrgRole(profileRoles, req => req.query.workspaceId), async (req, res) => {
  const eventId = calendarEventId(req.query.eventKey);
  if (!eventId) return res.status(400).json({ error: 'Choose an upcoming calendar meeting.' });
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ profileId: await getCalendarProfile(req.orgId, eventId) });
  } catch (error) {
    log.warn('Could not read calendar meeting profile', { error: error.message });
    res.status(500).json({ error: 'Could not read this meeting’s profile.' });
  }
});

router.put('/meeting-profile', authenticate, authorizeOrgRole(profileRoles, req => req.body?.workspaceId), async (req, res) => {
  const { eventKey, profileId } = req.body || {};
  const eventId = calendarEventId(eventKey);
  if (!eventId || profileId === undefined) return res.status(400).json({ error: 'Choose a calendar meeting and profile.' });

  try {
    const tokens = (await readCalendarSettings(req.user.id))?.calendar_json?.tokens;
    if (!tokens || !calendarService.isConfigured()) return res.status(409).json({ error: 'Connect your calendar to set a profile.' });
    const event = await calendarService.getEvent(liveTokens(req.user.id, tokens), eventId).catch(error => {
      if ([404, 410].includes(Number(error.response?.status ?? error.code))) return null;
      throw error;
    });
    const start = Date.parse(event?.start?.dateTime);
    if (!(start > Date.now()) || event.status === 'cancelled' || autoJoin.eventKey(event) !== eventKey || !autoJoin.meetingLink(event)) {
      return res.status(409).json({ error: 'This meeting changed or already started. Open Upcoming again.' });
    }
    if (profileId !== null && !await validateProfileChoice(profileId, req.user.id)) {
      return res.status(400).json({ error: 'Choose an available intelligence profile.' });
    }
    await setCalendarProfile(req.orgId, eventId, profileId);
    res.json({ profileId });
  } catch (error) {
    log.warn('Could not save calendar meeting profile', { error: error.message });
    res.status(500).json({ error: 'Could not save this meeting’s profile. Try again.' });
  }
});

/**
 * PUT /api/calendar/follow-up-pref
 * { eventKey, copyKeys?, seriesId?, applyToSeries, mode: 'auto'|'review'|'off'|null, recipients: [{name,email}]|null }
 * One calendar meeting's follow-up email settings, or its whole series'.
 * mode null clears the choice (the meeting then waits for review).
 */
router.put('/follow-up-pref', authenticate, validate(schemas.followUpPref), async (req, res) => {
  try {
    const { eventKey, copyKeys = [], seriesId = null, applyToSeries = false, mode, recipients = null } = req.body;
    const nextJson = await updateCalendarSettings(req.user.id, (json) => {
      if (!json.tokens) return null;
      return { ...json, follow_up_prefs: followUpPrefs.applyPref(json.follow_up_prefs, { eventKey, copyKeys, seriesId, applyToSeries, mode, recipients }) };
    });
    if (!nextJson) return res.status(400).json({ error: 'calendar_not_connected', message: 'Connect your calendar first.' });
    const prefs = followUpPrefs.normalizePrefs(nextJson.follow_up_prefs);
    res.json({ followUp: followUpPrefs.prefFor(prefs, { keys: [eventKey, ...copyKeys], seriesId }) });
  } catch (error) {
    log.error('Error saving follow-up settings:', { error: error.message || error });
    res.status(500).json({ error: 'Could not save the follow-up settings. Try again.' });
  }
});

/**
 * PUT /api/calendar/host-told  { eventKey, copyKeys?, seriesId?, told }
 * The person copied the "let my bot in" message for this meeting's host (or
 * takes that back). A recurring meeting is marked once for the whole series.
 */
router.put('/host-told', authenticate, validate(schemas.hostTold), async (req, res) => {
  try {
    const nextJson = await updateCalendarSettings(req.user.id, (json) => (
      json.tokens ? { ...json, host_told: hostTold.mark(json.host_told, req.body) } : null
    ));
    if (!nextJson) return res.status(400).json({ error: 'calendar_not_connected', message: 'Connect your calendar first.' });
    res.json({ hostToldAt: hostTold.toldAt(hostTold.normalize(nextJson.host_told), req.body) });
  } catch (error) {
    log.error('Error saving who was told about the bot:', { error: error.message || error });
    res.status(500).json({ error: 'Could not save that. Try again.' });
  }
});

/**
 * PUT /api/calendar/auto-join/override  { eventKey, decision: 'skip'|'join'|null }
 * One meeting's bot choice. Takes effect on the next auto-join run; when
 * auto-join is on, this person's run happens now so a skip withdraws a
 * scheduled bot straight away.
 */
router.put('/auto-join/override', authenticate, validate(schemas.autoJoinOverride), async (req, res) => {
  try {
    const { eventKey, decision } = req.body;
    const nextJson = await updateCalendarSettings(req.user.id, (json) => {
      if (!json.tokens) return null;
      let { overrides } = autoJoin.normalizeSettings(json.auto_join);
      for (const key of [eventKey, ...(req.body.copyKeys || [])]) overrides = autoJoin.withOverride(overrides, key, decision);
      return { ...json, auto_join: { ...json.auto_join, overrides: autoJoin.normalizeOverrides(overrides) } };
    });
    if (!nextJson) {
      return res.status(400).json({ error: 'calendar_not_connected', message: 'Connect your calendar first.' });
    }

    let run = null;
    if (autoJoin.normalizeSettings(nextJson.auto_join).enabled) {
      run = await autoJoin.runForUser({ user_id: req.user.id, calendar_json: nextJson }).catch((err) => {
        log.warn('Auto-join run after override failed:', err.message);
        return null;
      });
    }
    res.json({ eventKey, decision: decision || null, applied: Boolean(run) });
  } catch (error) {
    log.error('Error saving auto-join override:', { error: error.message || error });
    res.status(500).json({ error: 'Failed to save that choice' });
  }
});

module.exports = router;
