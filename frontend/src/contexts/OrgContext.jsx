import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useAuth } from './AuthContext'
import { tenantOrgService } from '../services/tenantOrgService'

// ============================================
// OrgContext — provides the current tenant organization to all components
// ============================================

const OrgContext = createContext(undefined)

export const useOrg = () => {
  const context = useContext(OrgContext)
  if (context === undefined) {
    throw new Error('useOrg must be used within an OrgProvider')
  }
  return context
}

export const useOrgSafe = () => {
  return useContext(OrgContext) ?? null
}

export const OrgProvider = ({ children }) => {
  const { user, loading: authLoading } = useAuth()
  const userId = user?.id

  const [org, setOrg] = useState(null)
  const [orgMembers, setOrgMembers] = useState([])
  const [myRole, setMyRole] = useState(null)
  const [pendingInvite, setPendingInvite] = useState(null)
  const [deletedOrg, setDeletedOrg] = useState(null)
  const [loading, setLoading] = useState(true)
  const [resolvedUserId, setResolvedUserId] = useState(null)
  const request = useRef(0)

  const fetchOrg = useCallback(async () => {
    const version = ++request.current
    if (!userId) {
      setOrg(null)
      setOrgMembers([])
      setMyRole(null)
      setPendingInvite(null)
      setDeletedOrg(null)
      setResolvedUserId(null)
      setLoading(false)
      return
    }

    setLoading(true)
    try {
      const fetchedOrg = await tenantOrgService.getCurrentOrg()
      if (version !== request.current) return

      if (!fetchedOrg) {
        // No active org — check for soft-deleted org first
        const deleted = await tenantOrgService.getDeletedOrg().catch(() => null)
        if (version !== request.current) return
        if (deleted) {
          setOrg(null)
          setDeletedOrg(deleted)
          setOrgMembers([])
          setMyRole(null)
          setPendingInvite(null)
          return
        }

        // No deleted org — check for pending team invite
        const teamInvite = await tenantOrgService.getPendingInviteForUser().catch(() => null)
        if (version !== request.current) return
        setOrg(null)
        setDeletedOrg(null)
        setOrgMembers([])
        setMyRole(null)
        setPendingInvite(teamInvite)
        return
      }

      const members = await tenantOrgService.getOrgMembers(fetchedOrg.id)
      if (version !== request.current) return
      setDeletedOrg(null)
      setOrg(fetchedOrg)
      setPendingInvite(null)
      setOrgMembers(members)

      // Determine current user's role
      const myMembership = members.find(m => m.userId === userId)
      setMyRole(myMembership?.role ?? null)
    } catch (error) {
      if (version !== request.current) return
      console.error('OrgContext: Failed to fetch org data', error)
      setOrg(null)
      setOrgMembers([])
      setMyRole(null)
      setPendingInvite(null)
      setDeletedOrg(null)
    } finally {
      if (version === request.current) {
        setResolvedUserId(userId)
        setLoading(false)
      }
    }
  }, [userId])

  useEffect(() => {
    if (authLoading) return
    fetchOrg()
  }, [authLoading, fetchOrg])

  const refreshOrg = useCallback(async () => {
    await fetchOrg()
  }, [fetchOrg])

  const createOrg = useCallback(async (name, plan) => {
    const slug = tenantOrgService.generateSlug(name)
    await tenantOrgService.createOrgViaRpc(name, slug, plan || 'free')
    await fetchOrg()
  }, [fetchOrg])

  const softDeleteOrg = useCallback(async (orgId) => {
    await tenantOrgService.softDeleteOrg(orgId)
    await fetchOrg()
  }, [fetchOrg])

  const hardDeleteOrg = useCallback(async (orgId) => {
    await tenantOrgService.hardDeleteOrg(orgId)
    setDeletedOrg(null)
    await fetchOrg()
  }, [fetchOrg])

  const restoreOrg = useCallback(async (orgId) => {
    await tenantOrgService.restoreOrg(orgId)
    setDeletedOrg(null)
    await fetchOrg()
  }, [fetchOrg])

  const value = useMemo(() => ({
    org,
    orgMembers,
    myRole,
    loading,
    resolvedUserId,
    pendingInvite,
    deletedOrg,
    refreshOrg,
    createOrg,
    softDeleteOrg,
    hardDeleteOrg,
    restoreOrg,
  }), [org, orgMembers, myRole, loading, resolvedUserId, pendingInvite, deletedOrg, refreshOrg, createOrg, softDeleteOrg, hardDeleteOrg, restoreOrg])

  return (
    <OrgContext.Provider value={value}>
      {children}
    </OrgContext.Provider>
  )
}
