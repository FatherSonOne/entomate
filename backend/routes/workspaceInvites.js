/**
 * Workspace invites, mounted at /api/workspace-invites.
 *
 * The invite row itself is written by the browser (RLS: owners and admins
 * only); this sends its email, and says so when it could not.
 */

const express = require('express');
const { authenticate, authorizeOrgRole } = require('../middleware/auth');
const { userLimiter } = require('../middleware/rateLimiter');
const { supabaseAdmin } = require('../config/supabase');
const mailer = require('../services/mailer');
const log = require('../utils/log');

const router = express.Router();
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function orgFromInvite(req) {
  if (!UUID.test(req.params.id)) return null;
  const { data, error } = await supabaseAdmin
    .from('org_invites')
    .select('id, org_id, email, token, status, expires_at, tenant_organizations(name)')
    .eq('id', req.params.id)
    .maybeSingle();
  if (error) throw error;
  req.invite = data;
  return data?.org_id || null;
}

/** POST /api/workspace-invites/:id/email → { sent: boolean } */
router.post('/:id/email', authenticate, userLimiter, authorizeOrgRole(['owner', 'admin'], orgFromInvite), async (req, res) => {
  const { invite } = req;
  if (invite.status !== 'pending' || new Date(invite.expires_at) < new Date()) {
    return res.status(409).json({ error: 'This invite is no longer waiting.' });
  }
  const e = mailer.escapeHtml;
  const workspace = invite.tenant_organizations?.name || 'a workspace';
  const inviter = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || req.user.email || 'Someone';
  const link = `${mailer.appUrl()}/auth/callback?invite=${encodeURIComponent(invite.token)}`;
  try {
    const result = await mailer.send({
      to: invite.email,
      replyTo: req.user.email,
      subject: `${inviter} invited you to ${workspace} on Entomate`,
      html: `<div style="font:15px/1.6 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#161615;max-width:560px">
<p style="margin:0 0 12px">${e(inviter)} invited you to join <b>${e(workspace)}</b> on Entomate, where the team keeps its meeting minutes and action items.</p>
<p style="margin:20px 0"><a href="${e(link)}" style="display:inline-block;background:#C80045;color:#fff;padding:11px 20px;text-decoration:none;font-weight:600">Accept the invite</a></p>
<p style="margin:0;font-size:13px;color:#6B6B65">Sign in with ${e(invite.email)}. The invite lasts 7 days. If you did not expect it, you can ignore this email.</p></div>`,
      text: `${inviter} invited you to join ${workspace} on Entomate.\n\nAccept the invite: ${link}\n\nSign in with ${invite.email}. The invite lasts 7 days. If you did not expect it, you can ignore this email.`,
    });
    return res.json({ sent: !result.skipped });
  } catch (err) {
    log.warn('Workspace invite email failed', { inviteId: invite.id, error: err.message });
    return res.json({ sent: false });
  }
});

module.exports = router;
