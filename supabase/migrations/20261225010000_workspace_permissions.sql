-- ========================================
-- Migration: only owners and admins manage a workspace, and invites can be accepted.
-- Date: 2026-12-25
--
-- Before: any member, viewers included, could change roles, remove people, edit the
-- workspace and create invites (the policies checked membership, not role), and an
-- invited person could not join at all (only existing members could add a member).
-- Now: owners and admins manage; only an owner may touch an owner or make one; anyone
-- may leave; joining goes through accept_org_invite(); the last owner cannot go.
-- ========================================

CREATE OR REPLACE FUNCTION public.has_org_role(p_org_id uuid, p_roles text[])
 RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.org_members
    WHERE org_id = p_org_id AND user_id = auth.uid() AND role = ANY (p_roles)
  );
$$;
REVOKE EXECUTE ON FUNCTION public.has_org_role(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_org_role(uuid, text[]) TO authenticated, service_role;

-- Members. No INSERT policy on purpose: create_org_for_user() and accept_org_invite() add people.
DROP POLICY IF EXISTS org_members_insert ON public.org_members;
DROP POLICY IF EXISTS org_members_update ON public.org_members;
DROP POLICY IF EXISTS org_members_delete ON public.org_members;

CREATE POLICY org_members_update ON public.org_members
  FOR UPDATE TO authenticated
  USING (public.has_org_role(org_id, ARRAY['owner']) OR (role <> 'owner' AND public.has_org_role(org_id, ARRAY['admin'])))
  WITH CHECK (public.has_org_role(org_id, ARRAY['owner']) OR (role <> 'owner' AND public.has_org_role(org_id, ARRAY['admin'])));

CREATE POLICY org_members_delete ON public.org_members
  FOR DELETE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.has_org_role(org_id, ARRAY['owner'])
    OR (role <> 'owner' AND public.has_org_role(org_id, ARRAY['admin']))
  );

-- A signed-in person can never leave a workspace without an owner, or move a membership.
-- The service role and deletes that follow the workspace or the account are not limited.
CREATE OR REPLACE FUNCTION public.org_members_guard()
 RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.org_id <> OLD.org_id OR NEW.user_id <> OLD.user_id) THEN
    RAISE EXCEPTION 'A membership cannot be moved to another workspace or person.';
  END IF;
  IF OLD.role = 'owner' AND (TG_OP = 'DELETE' OR NEW.role <> 'owner') THEN
    -- Locks the workspace, so two owners leaving at once cannot both succeed.
    PERFORM 1 FROM public.tenant_organizations WHERE id = OLD.org_id AND deleted_at IS NULL FOR UPDATE;
    IF FOUND AND NOT EXISTS (
      SELECT 1 FROM public.org_members WHERE org_id = OLD.org_id AND role = 'owner' AND id <> OLD.id
    ) THEN
      RAISE EXCEPTION 'A workspace needs an owner. Make someone else an owner first.';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.org_members_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS org_members_guard ON public.org_members;
CREATE TRIGGER org_members_guard
  BEFORE UPDATE OR DELETE ON public.org_members
  FOR EACH ROW EXECUTE FUNCTION public.org_members_guard();

-- The workspace itself. New ones come from create_org_for_user().
DROP POLICY IF EXISTS tenant_orgs_insert ON public.tenant_organizations;
DROP POLICY IF EXISTS tenant_orgs_update ON public.tenant_organizations;
DROP POLICY IF EXISTS tenant_org_update ON public.tenant_organizations;
CREATE POLICY tenant_org_update ON public.tenant_organizations
  FOR UPDATE TO authenticated
  USING (public.has_org_role(id, ARRAY['owner', 'admin']))
  WITH CHECK (public.has_org_role(id, ARRAY['owner', 'admin']));

-- Invites
DROP POLICY IF EXISTS org_invites_insert ON public.org_invites;
DROP POLICY IF EXISTS org_invites_update ON public.org_invites;
DROP POLICY IF EXISTS org_invites_delete ON public.org_invites;
DROP POLICY IF EXISTS org_invites_select ON public.org_invites;
CREATE POLICY org_invites_select ON public.org_invites
  FOR SELECT TO authenticated
  USING (
    public.has_org_role(org_id, ARRAY['owner', 'admin'])
    OR lower(email) = lower((SELECT auth.jwt() ->> 'email'))
  );
CREATE POLICY org_invites_insert ON public.org_invites
  FOR INSERT TO authenticated
  WITH CHECK (public.has_org_role(org_id, ARRAY['owner', 'admin']) AND invited_by = (SELECT auth.uid()));
CREATE POLICY org_invites_update ON public.org_invites
  FOR UPDATE TO authenticated
  USING (public.has_org_role(org_id, ARRAY['owner', 'admin']))
  WITH CHECK (public.has_org_role(org_id, ARRAY['owner', 'admin']));
CREATE POLICY org_invites_delete ON public.org_invites
  FOR DELETE TO authenticated
  USING (public.has_org_role(org_id, ARRAY['owner', 'admin']));

-- One waiting invite per person. (The old rule also allowed only one revoked and one
-- accepted invite ever, so inviting someone back a second time failed.)
ALTER TABLE public.org_invites DROP CONSTRAINT IF EXISTS org_invites_org_id_email_status_key;
CREATE UNIQUE INDEX IF NOT EXISTS org_invites_one_pending
  ON public.org_invites (org_id, lower(email)) WHERE status = 'pending';

CREATE OR REPLACE FUNCTION public.accept_org_invite(p_token text)
 RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $$
DECLARE
  v_user auth.users%ROWTYPE;
  v_invite public.org_invites%ROWTYPE;
BEGIN
  SELECT * INTO v_user FROM auth.users WHERE id = auth.uid();
  IF v_user.id IS NULL THEN
    RAISE EXCEPTION 'Sign in to accept this invite.';
  END IF;

  SELECT * INTO v_invite FROM public.org_invites
  WHERE token = p_token AND status = 'pending' FOR UPDATE;
  IF v_invite.id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.tenant_organizations WHERE id = v_invite.org_id AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'This invite is no longer valid. Ask for a new one.';
  END IF;
  IF v_invite.expires_at < now() THEN
    RAISE EXCEPTION 'This invite has expired. Ask for a new one.';
  END IF;
  IF v_user.email_confirmed_at IS NULL OR lower(v_user.email) <> lower(v_invite.email) THEN
    RAISE EXCEPTION 'This invite was sent to a different email address.';
  END IF;

  INSERT INTO public.org_members (org_id, user_id, role, invited_by, user_name, user_email)
  VALUES (
    v_invite.org_id, v_user.id, v_invite.role, v_invite.invited_by,
    COALESCE(v_user.raw_user_meta_data ->> 'full_name', v_user.raw_user_meta_data ->> 'name', v_user.email),
    v_user.email
  )
  ON CONFLICT (org_id, user_id) DO NOTHING;

  UPDATE public.org_invites SET status = 'accepted' WHERE id = v_invite.id;
  RETURN v_invite.org_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.accept_org_invite(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_org_invite(text) TO authenticated;

-- This view ran with its creator's rights, so it showed counts across every workspace.
ALTER VIEW public.vector_collections_overview SET (security_invoker = true);
