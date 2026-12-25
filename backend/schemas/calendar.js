const { z } = require('zod');
const { MAX_LEAD_MINUTES, MAX_EVENT_KEY } = require('../services/calendarAutoJoin');

const isoDateString = z.string().refine(
  (val) => !isNaN(Date.parse(val)),
  { message: 'Must be a valid ISO date string' }
);

const createEvent = z.object({
  body: z.object({
    title: z.string().min(1, 'Title is required'),
    startDate: isoDateString,
    endDate: isoDateString.optional(),
    description: z.string().max(8000).optional(),
    location: z.string().max(500).optional(),
    calendarId: z.string().optional(),
    allDay: z.boolean().optional(),
    timeZone: z.string().optional(),
    attendees: z.array(z.string().email()).optional(),
    colorId: z.string().optional(),
    sendNotifications: z.boolean().optional(),
    recurrence: z.string().regex(/^RRULE:/).optional()
  }),
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough()
});

const updateEvent = z.object({
  body: z.object({
    title: z.string().min(1).optional(),
    startDate: isoDateString.optional(),
    endDate: isoDateString.optional(),
    description: z.string().max(8000).optional(),
    location: z.string().max(500).optional(),
    calendarId: z.string().optional(),
    allDay: z.boolean().optional(),
    timeZone: z.string().optional()
  }),
  query: z.object({}).passthrough(),
  params: z.object({
    eventId: z.string().min(1)
  })
});

const syncActionItem = z.object({
  body: z.object({
    calendarId: z.string().optional()
  }),
  query: z.object({}).passthrough(),
  params: z.object({
    id: z.string().uuid()
  })
});

const syncActionItems = z.object({
  body: z.object({
    calendarId: z.string().optional(),
    meetingId: z.string().uuid().optional()
  }),
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough()
});

const syncMeeting = z.object({
  body: z.object({
    calendarId: z.string().optional()
  }),
  query: z.object({}).passthrough(),
  params: z.object({
    id: z.string().uuid()
  })
});

const autoJoin = z.object({
  body: z.object({
    enabled: z.boolean(),
    scope: z.enum(['organized', 'all']).optional(),
    calendarIds: z.array(z.string().min(1).max(1024)).max(100).optional(),
    invitedOnlyIds: z.array(z.string().min(1).max(1024)).max(100).optional(),
    leadMinutes: z.number().int().min(0).max(MAX_LEAD_MINUTES).optional(),
    orgId: z.string().uuid().optional(),
    consentAcknowledged: z.boolean().optional()
  }),
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough()
});

const autoJoinOverride = z.object({
  body: z.object({
    eventKey: z.string().min(3).max(MAX_EVENT_KEY),
    copyKeys: z.array(z.string().regex(/^shared_[0-9a-f]{64}@/).max(300)).max(300).optional(),
    decision: z.enum(['skip', 'join']).nullable()
  }),
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough()
});

const followUpPref = z.object({
  body: z.object({
    eventKey: z.string().min(3).max(MAX_EVENT_KEY),
    copyKeys: z.array(z.string().regex(/^shared_[0-9a-f]{64}@/).max(300)).max(300).optional(),
    seriesId: z.string().regex(/^[a-z0-9_-]{1,1024}$/i).nullable().optional(),
    applyToSeries: z.boolean().optional(),
    mode: z.enum(['auto', 'review', 'off']).nullable(),
    recipients: z.array(z.object({ name: z.string().max(200).nullable().optional(), email: z.email().max(320) })).max(20).nullable().optional()
  }),
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough()
});

const hostTold = z.object({
  body: z.object({
    eventKey: z.string().min(3).max(MAX_EVENT_KEY),
    copyKeys: z.array(z.string().regex(/^shared_[0-9a-f]{64}@/).max(300)).max(300).optional(),
    seriesId: z.string().regex(/^[a-z0-9_-]{1,1024}$/i).nullable().optional(),
    told: z.boolean()
  }),
  query: z.object({}).passthrough(),
  params: z.object({}).passthrough()
});

module.exports = { createEvent, updateEvent, syncActionItem, syncActionItems, syncMeeting, autoJoin, autoJoinOverride, followUpPref, hostTold };
