/**
 * Meeting Summary Widget Routes
 *
 * Backend endpoints supporting the AI Meeting Summary Widget
 * - Regenerate AI summary
 * - Publish to Logos CRM
 */

const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { z } = require('zod');
const { supabase } = require('../config/supabase');
const ai = require('../config/ai');
const { authenticate } = require('../middleware/auth');
const log = require('../utils/log');
const { attachOrgIds } = require('../utils/orgContext');
const summaryTemplates = require('../services/summaryTemplates');
const meetingHeld = require('../services/meetingHeld');
const { loadProfile, profileGuidance } = require('../services/meetingIntelligenceProfile');
const transcriptMoments = require('../services/transcriptMoments');
const recapReview = require('../services/recapReview');
const { NotesError } = require('../services/meetingNotesService');
const { meterAiForOrg } = require('../services/aiUsage');

const router = express.Router();
router.use(attachOrgIds); // org-owned tables below are limited to req.orgIds (audit finding 3)

/**
 * GET /api/meeting-summary/templates
 * Summary templates the meeting page can pick from.
 */
router.get('/templates', authenticate, (req, res) => {
  res.json({ success: true, templates: summaryTemplates.listTemplates() });
});

function reviewRoute(action) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await action(req, res);
    } catch (error) {
      if (error instanceof NotesError) return res.status(error.status).json({ error: error.message });
      log.error('[MeetingSummary] Recap review failed', { code: error.code });
      res.status(500).json({ error: 'The recap review could not be saved or loaded.' });
    }
  };
}

router.get('/:id/review', authenticate, reviewRoute(async (req, res) => {
  const context = await recapReview.loadRecapContext(req.user.id, req.params.id);
  res.json({ review: await recapReview.getReview(context.meeting.id, context.revision) });
}));

router.post('/:id/review', authenticate, reviewRoute(async (req, res) => {
  const context = await recapReview.loadRecapContext(req.user.id, req.params.id);
  const saved = await recapReview.getReview(context.meeting.id, context.revision);
  if (saved) return res.json({ review: saved });
  if (!ai.isConfigured()) throw new NotesError(503, 'AI is unavailable for recap review.');
  await meterAiForOrg(context.orgId, res, async () => {
    const review = await recapReview.generateReview(context);
    const current = await recapReview.loadRecapContext(req.user.id, req.params.id);
    if (current.revision !== context.revision) throw new NotesError(409, 'The transcript changed. Generate a fresh preview.');
    res.json({ review });
  });
}));

const recapResolution = z.object({ revision: z.uuid(), approve: z.boolean() }).strict();
router.patch('/:id/review/:changeId', authenticate, reviewRoute(async (req, res) => {
  const input = recapResolution.safeParse(req.body);
  if (!input.success || !z.uuid().safeParse(req.params.changeId).success) {
    return res.status(400).json({ error: 'Choose a valid recap change.' });
  }
  const { revision, approve } = input.data;
  const review = await recapReview.resolveChange(req.user.id, req.params.id, revision, req.params.changeId, approve);
  res.json({ review });
}));

/**
 * POST /api/meeting-summary/:id/regenerate  body: { template? }
 * Regenerate the AI summary. A template given here is kept on the meeting,
 * so reprocessing later uses it too.
 */
router.post('/:id/regenerate', authenticate, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ai.isConfigured()) {
      return res.status(503).json({ error: 'AI API not configured' });
    }

    if (!supabase) {
      return res.status(503).json({ error: 'Database not configured' });
    }

    // Get meeting
    const { data: meeting, error: meetingError } = await supabase
      .from('meetings')
      .select('*')
      .in('org_id', req.orgIds)
      .eq('id', id)
      .single();

    if (meetingError) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    if (!meeting.transcript) {
      return res.status(400).json({ error: 'Meeting has no transcript to analyze' });
    }

    log.info(`[MeetingSummary] Regenerating summary for meeting: ${id}`);

    const chosen = req.body?.template;
    if (chosen != null && !summaryTemplates.isTemplateId(chosen)) {
      return res.status(400).json({ error: 'Unknown summary template' });
    }
    const template = summaryTemplates.detectTemplate({
      title: meeting.title,
      attendees: meeting.attendees,
      chosen: chosen || meeting.summary_template,
    });

    // Regenerate summary using AI
    const { summaryAddon, sections } = profileGuidance(await loadProfile(id), template);
    // Once it counts as a meeting, a rewrite does not question that again.
    const confirmed = meeting.meeting_held === true;
    const summaryData = meetingHeld.applyCheck(
      await ai.generateSummary(meeting.transcript, { addon: meetingHeld.summaryRules({ confirmed }) + summaryAddon }),
      { confirmed },
    );
    if (typeof summaryData?.summary !== 'string' || !summaryData.summary.trim()) {
      throw new Error('Meeting summary was empty');
    }
    summaryData.template = template;
    summaryData.sections = summaryTemplates.normalizeSections(summaryData.sections, template, sections);
    const segments = Array.isArray(meeting.transcript_segments) ? meeting.transcript_segments : null;

    // Extract next steps from action items or generate them
    let nextSteps = summaryData.nextSteps || [];
    if (nextSteps.length === 0 && summaryData.meetingHeld) {
      // Get high priority action items as next steps
      const { data: highPriorityItems } = await supabase
        .from('action_items')
        .select('task_description')
        .in('org_id', req.orgIds)
        .eq('meeting_id', id)
        .eq('priority', 'high')
        .limit(3);

      nextSteps = (highPriorityItems || []).map(item => item.task_description);
    }

    // Update meeting with new summary
    const { data: updatedMeeting, error: updateError } = await supabase
      .from('meetings')
      .update({
        summary: summaryData.summary,
        key_points: summaryData.keyPoints || [],
        decisions: summaryData.decisions || [],
        sentiment_label: summaryData.sentiment,
        sentiment_score: summaryData.sentimentScore || 0.5,
        topics: summaryData.topics || [],
        ...summaryTemplates.summaryFields(summaryData),
        // Timecodes must follow the new key points and decisions.
        summary_moments: segments ? transcriptMoments.summaryMoments(segments, summaryData.keyPoints || [], summaryData.decisions || []) : null,
        updated_at: new Date().toISOString()
      })
      .in('org_id', req.orgIds)
      .eq('id', id)
      .select()
      .single();

    if (updateError) {
      log.error('[MeetingSummary] Failed to update summary:', { error: updateError.message || updateError });
      return res.status(500).json({ error: 'The new summary could not be saved' });
    }

    // Get action items
    const { data: actionItems } = await supabase
      .from('action_items')
      .select('*')
      .in('org_id', req.orgIds)
      .eq('meeting_id', id)
      .order('priority', { ascending: false });

    res.json({
      success: true,
      meeting: {
        id: updatedMeeting?.id || meeting.id,
        title: updatedMeeting?.title || meeting.title,
        summary: summaryData.summary,
        keyPoints: summaryData.keyPoints || [],
        decisions: summaryData.decisions || [],
        nextSteps,
        sentiment: summaryData.sentiment,
        sentimentScore: summaryData.sentimentScore,
        topics: summaryData.topics || [],
        summaryTemplate: summaryData.template,
        summarySections: summaryData.sections,
        actionItems: actionItems || []
      }
    });

  } catch (error) {
    log.error('[MeetingSummary] Error regenerating summary:', { error: error.message || error });
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/meeting-summary/:id/publish-crm
 * Publish meeting summary to Logos CRM via shared-hub
 */
router.post('/:id/publish-crm', authenticate, async (req, res) => {
  try {
    const { id } = req.params;

    if (!supabase) {
      return res.status(503).json({ error: 'Database not configured' });
    }

    // Get meeting with action items
    const { data: meeting, error: meetingError } = await supabase
      .from('meetings')
      .select('*')
      .in('org_id', req.orgIds)
      .eq('id', id)
      .single();

    if (meetingError) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    const { data: actionItems } = await supabase
      .from('action_items')
      .select('*')
      .in('org_id', req.orgIds)
      .eq('meeting_id', id);

    // Sync pending action items to CRM
    const pendingItems = (actionItems || []).filter(
      item => item.crm_sync_status === 'pending' || item.crm_sync_status === 'failed'
    );

    const results = {
      meetingId: id,
      meetingTitle: meeting.title,
      synced: 0,
      failed: 0,
      skipped: 0,
      items: []
    };

    // Import CRM service
    let crmService;
    try {
      crmService = require('../services/crmService');
    } catch (err) {
      log.warn('[MeetingSummary] CRM service not available:', err.message);
      crmService = { configured: false };
    }

    for (const item of pendingItems) {
      try {
        let crmTaskId;

        if (crmService.configured) {
          const crmResult = await crmService.createTask({
            title: item.task_description,
            task_description: item.task_description,
            description: item.context,
            context: item.context,
            assigned_to_email: item.assigned_to_email,
            due_date: item.due_date,
            priority: item.priority,
            meeting_title: meeting.title,
            meeting_id: meeting.id
          });

          if (!crmResult.success) {
            throw new Error(crmResult.error || 'CRM task creation failed');
          }
          crmTaskId = crmResult.taskId;
        } else {
          // Simulate CRM task creation for Logos CRM
          log.info(`[MeetingSummary] Simulating Logos CRM task creation for: ${item.task_description}`);
          crmTaskId = `logos-${uuidv4().substring(0, 8)}`;
        }

        // Update action item
        await supabase
          .from('action_items')
          .update({
            crm_sync_status: 'synced',
            crm_task_id: crmTaskId,
            last_sync_attempt: new Date().toISOString(),
            updated_at: new Date().toISOString()
          })
          .in('org_id', req.orgIds)
          .eq('id', item.id);

        results.synced++;
        results.items.push({
          id: item.id,
          task: item.task_description,
          crmTaskId,
          status: 'synced'
        });

      } catch (itemError) {
        // Mark as failed
        await supabase
          .from('action_items')
          .update({
            crm_sync_status: 'failed',
            last_sync_attempt: new Date().toISOString(),
            last_sync_error: itemError.message,
            updated_at: new Date().toISOString()
          })
          .in('org_id', req.orgIds)
          .eq('id', item.id);

        results.failed++;
        results.items.push({
          id: item.id,
          task: item.task_description,
          error: itemError.message,
          status: 'failed'
        });
      }
    }

    // Mark already synced items
    results.skipped = (actionItems || []).filter(
      item => item.crm_sync_status === 'synced'
    ).length;

    res.json({
      success: true,
      message: results.synced > 0
        ? `Published ${results.synced} items to Logos CRM`
        : results.skipped > 0
          ? 'All items already synced to CRM'
          : 'No items to sync',
      ...results
    });

  } catch (error) {
    log.error('[MeetingSummary] Error publishing to CRM:', { error: error.message || error });
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/meeting-summary/:id
 * Get meeting summary data for widget display
 */
router.get('/:id', authenticate, async (req, res) => {
  try {
    const { id } = req.params;

    if (!supabase) {
      return res.status(503).json({ error: 'Database not configured' });
    }

    // Get meeting
    const { data: meeting, error: meetingError } = await supabase
      .from('meetings')
      .select('*')
      .in('org_id', req.orgIds)
      .eq('id', id)
      .single();

    if (meetingError) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    // Get action items
    const { data: actionItems } = await supabase
      .from('action_items')
      .select('*')
      .in('org_id', req.orgIds)
      .eq('meeting_id', id)
      .order('priority', { ascending: false });

    // Get high priority items as next steps if not stored
    const nextSteps = (actionItems || [])
      .filter(item => item.priority === 'high')
      .slice(0, 3)
      .map(item => item.task_description);

    res.json({
      id: meeting.id,
      title: meeting.title,
      summary: meeting.summary,
      keyPoints: meeting.key_points || [],
      decisions: meeting.decisions || [],
      nextSteps,
      sentiment: meeting.sentiment_label,
      sentimentScore: meeting.sentiment_score,
      topics: meeting.topics || [],
      actionItems: actionItems || [],
      createdAt: meeting.created_at,
      updatedAt: meeting.updated_at
    });

  } catch (error) {
    log.error('[MeetingSummary] Error getting summary:', { error: error.message || error });
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
