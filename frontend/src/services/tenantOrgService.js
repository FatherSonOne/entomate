import { supabase } from './supabaseClient'
import { workspaceInvitesApi } from './api'
import { TENANT_PLAN_AI_LIMITS } from '../constants/plans'

// ============================================
// Tenant Organization Service
// CRUD for multi-tenant organizations, members, and AI usage tracking
// ============================================

// --- Helpers ---

function mapDbToOrg(row) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    plan: row.plan,
    aiMonthlyLimit: row.ai_monthly_limit,
    aiCustomApiKeyActive: row.ai_custom_api_key_active || false,
    stripeCustomerId: row.stripe_customer_id || null,
    stripeSubscriptionId: row.stripe_subscription_id || null,
    settings: row.settings || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapDbToMember(row) {
  return {
    id: row.id,
    orgId: row.org_id,
    userId: row.user_id,
    role: row.role,
    invitedBy: row.invited_by || null,
    joinedAt: row.joined_at,
    userName: row.user_name,
    userEmail: row.user_email,
    userAvatarUrl: row.user_avatar_url,
  }
}

function mapDbToInvite(row) {
  return {
    id: row.id,
    orgId: row.org_id,
    email: row.email,
    role: row.role,
    token: row.token,
    invitedBy: row.invited_by,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  }
}

function mapDbToAiUsage(row) {
  return {
    id: row.id,
    orgId: row.org_id,
    month: row.month,
    requestCount: row.request_count,
    tokensInput: row.tokens_input,
    tokensOutput: row.tokens_output,
    estimatedCost: row.estimated_cost,
  }
}

function getCurrentMonth() {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  return `${year}-${month}`
}

// --- Organization ---

async function getCurrentOrg() {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const { data, error } = await supabase
    .from('org_members')
    .select('org_id, tenant_organizations!inner(*)')
    .eq('user_id', user.id)
    .is('tenant_organizations.deleted_at', null)
    .limit(1)
    .maybeSingle()

  if (error) {
    // If the join fails (e.g. RLS), try a simpler query
    console.warn('getCurrentOrg: join query failed, trying fallback', error.message)
    const { data: memberData } = await supabase
      .from('org_members')
      .select('org_id')
      .eq('user_id', user.id)
      .limit(1)
      .maybeSingle()

    if (!memberData) return null

    const { data: orgData } = await supabase
      .from('tenant_organizations')
      .select('*')
      .eq('id', memberData.org_id)
      .is('deleted_at', null)
      .maybeSingle()

    if (!orgData) return null
    return mapDbToOrg(orgData)
  }

  if (!data || !data.tenant_organizations) return null

  return mapDbToOrg(data.tenant_organizations)
}

async function updateOrg(orgId, updates) {
  const dbUpdates = {}
  if (updates.name !== undefined) dbUpdates.name = updates.name
  if (updates.slug !== undefined) dbUpdates.slug = updates.slug
  if (updates.settings !== undefined) dbUpdates.settings = updates.settings

  const { data, error } = await supabase
    .from('tenant_organizations')
    .update(dbUpdates)
    .eq('id', orgId)
    .select()
    .single()

  if (error) throw error
  return mapDbToOrg(data)
}

// --- Members ---

async function getOrgMembers(orgId) {
  const { data, error } = await supabase
    .from('org_members')
    .select('*')
    .eq('org_id', orgId)
    .order('joined_at', { ascending: true })

  if (error) throw error
  return (data || []).map(mapDbToMember)
}

// --- AI Usage ---

async function getAiUsage(orgId, month) {
  const targetMonth = month || getCurrentMonth()

  const { data, error } = await supabase
    .from('org_ai_usage_monthly')
    .select('*')
    .eq('org_id', orgId)
    .eq('month', targetMonth)
    .maybeSingle()

  if (error) throw error
  if (!data) return null
  return mapDbToAiUsage(data)
}

// AI usage is counted on the backend only (EAI-07): the browser cannot be
// trusted to report its own usage, and increment_ai_usage is service-role only.

async function checkAiQuota(orgId) {
  const { data: orgData, error: orgError } = await supabase
    .from('tenant_organizations')
    .select('plan, ai_monthly_limit')
    .eq('id', orgId)
    .single()

  if (orgError) throw orgError

  const limit = orgData.ai_monthly_limit || TENANT_PLAN_AI_LIMITS[orgData.plan] || 100

  const usage = await getAiUsage(orgId)
  const used = usage?.requestCount || 0

  return { allowed: used < limit, used, limit }
}

// --- Organization Creation ---

function generateSlug(name) {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  const rand = Math.random().toString(36).substring(2, 6)
  return `${base}-${rand}`
}

async function createOrgViaRpc(name, slug, plan = 'free') {
  const { error } = await supabase.rpc('create_org_for_user', {
    p_name: name,
    p_slug: slug,
    p_plan: plan,
  })

  if (error) throw error

  const org = await getCurrentOrg()
  if (!org) throw new Error('Organization created but could not be fetched')
  return org
}

// --- Member Management ---

/** Creates the invite, then emails it. `emailed` is false when the email did not go out. */
async function inviteMember(orgId, email, role) {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not authenticated')

  const address = email.toLowerCase().trim()

  // An invite that ran out still counts as waiting until it is closed.
  await supabase.from('org_invites').update({ status: 'expired' })
    .eq('org_id', orgId).eq('email', address).eq('status', 'pending').lt('expires_at', new Date().toISOString())

  const { data, error } = await supabase
    .from('org_invites')
    .insert({
      org_id: orgId,
      email: address,
      role,
      invited_by: user.id,
    })
    .select()
    .single()

  if (error?.code === '23505') throw new Error('They already have an invite waiting. Cancel it first to send a new one.')
  if (error) throw error

  const invite = mapDbToInvite(data)
  const emailed = await workspaceInvitesApi.email(invite.id).then((r) => Boolean(r?.sent), () => false)
  return { ...invite, emailed }
}

async function getOrgInvites(orgId) {
  const { data, error } = await supabase
    .from('org_invites')
    .select('*')
    .eq('org_id', orgId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data || []).map(mapDbToInvite)
}

async function revokeInvite(inviteId) {
  const { error } = await supabase
    .from('org_invites')
    .update({ status: 'revoked' })
    .eq('id', inviteId)
  if (error) throw error
}

/** Joins the workspace. The database checks the invite, its date and who it was sent to. */
async function acceptInvite(token) {
  const { data, error } = await supabase.rpc('accept_org_invite', { p_token: token })
  if (error) throw error
  return data
}

async function updateMemberRole(memberId, newRole) {
  const { data: currentMember, error: fetchError } = await supabase
    .from('org_members')
    .select('id, org_id, role')
    .eq('id', memberId)
    .single()

  if (fetchError) throw fetchError

  if (currentMember.role === 'owner' && newRole !== 'owner') {
    const { count, error: countError } = await supabase
      .from('org_members')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', currentMember.org_id)
      .eq('role', 'owner')

    if (countError) throw countError
    if ((count ?? 0) <= 1) {
      throw new Error('Cannot demote the last owner. Promote another member to owner first.')
    }
  }

  const { data, error } = await supabase
    .from('org_members')
    .update({ role: newRole })
    .eq('id', memberId)
    .select()
    .single()

  if (error) throw error
  return mapDbToMember(data)
}

async function removeMember(memberId) {
  const { data: member, error: fetchError } = await supabase
    .from('org_members')
    .select('id, org_id, role')
    .eq('id', memberId)
    .single()

  if (fetchError) throw fetchError

  if (member.role === 'owner') {
    const { count, error: countError } = await supabase
      .from('org_members')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', member.org_id)
      .eq('role', 'owner')

    if (countError) throw countError
    if ((count ?? 0) <= 1) {
      throw new Error('Cannot remove the last owner. Transfer ownership first.')
    }
  }

  const { error } = await supabase.from('org_members').delete().eq('id', memberId)
  if (error) throw error
}

// --- Usage History ---

async function getAiUsageHistory(orgId, months = 6) {
  const { data, error } = await supabase
    .from('org_ai_usage_monthly')
    .select('*')
    .eq('org_id', orgId)
    .order('month', { ascending: false })
    .limit(months)

  if (error) throw error
  return (data || []).map(mapDbToAiUsage)
}

async function updateOrgPlan(orgId, newPlan) {
  const planLimitDefaults = {
    free: 100,
    starter: 500,
    pro: 2000,
    business: 10000,
    ecosystem: 10000,
  }

  const { data, error } = await supabase
    .from('tenant_organizations')
    .update({
      plan: newPlan,
      ai_monthly_limit: planLimitDefaults[newPlan] || 100,
    })
    .eq('id', orgId)
    .select()
    .single()

  if (error) throw error
  return mapDbToOrg(data)
}

async function setDevModeQuota(orgId, enabled, currentPlan) {
  const planDefaults = {
    free: 100, starter: 500, pro: 2000, business: 10000, ecosystem: 10000,
  }
  const limit = enabled ? 99999 : (planDefaults[currentPlan] || 100)

  const { error } = await supabase
    .from('tenant_organizations')
    .update({ ai_monthly_limit: limit })
    .eq('id', orgId)

  if (error) throw error
}

async function getPendingInviteForUser() {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email) return null

  const { data, error } = await supabase
    .from('org_invites')
    .select('*')
    .eq('email', user.email.toLowerCase())
    .eq('status', 'pending')
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error || !data) return null
  return mapDbToInvite(data)
}

// --- Organization Deletion ---

async function softDeleteOrg(orgId) {
  const { error } = await supabase.rpc('soft_delete_org', { p_org_id: orgId })
  if (error) throw error
}

async function hardDeleteOrg(orgId) {
  const { error } = await supabase.rpc('hard_delete_org', { p_org_id: orgId })
  if (error) throw error
}

async function restoreOrg(orgId) {
  const { error } = await supabase.rpc('restore_org', { p_org_id: orgId })
  if (error) throw error
}

async function getDeletedOrg() {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const { data, error } = await supabase
    .from('tenant_organizations')
    .select('*')
    .not('deleted_at', 'is', null)
    .limit(1)
    .maybeSingle()

  if (error) return null
  if (!data) return null

  return {
    ...mapDbToOrg(data),
    deletedAt: data.deleted_at,
    deletedBy: data.deleted_by,
  }
}

// --- Exported service object ---

export const tenantOrgService = {
  getCurrentOrg,
  updateOrg,
  getOrgMembers,
  getAiUsage,
  checkAiQuota,
  createOrgViaRpc,
  generateSlug,
  inviteMember,
  getOrgInvites,
  revokeInvite,
  acceptInvite,
  updateMemberRole,
  removeMember,
  getAiUsageHistory,
  updateOrgPlan,
  setDevModeQuota,
  getPendingInviteForUser,
  softDeleteOrg,
  hardDeleteOrg,
  restoreOrg,
  getDeletedOrg,
}
