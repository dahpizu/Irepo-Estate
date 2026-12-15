BEGIN;

-- =========================================================
-- 1. CAMPAIGNS
-- =========================================================

CREATE TABLE public.census_campaigns (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (length(btrim(name)) > 0),
    description text,
    status text NOT NULL DEFAULT 'created'
        CHECK (status IN ('created', 'active', 'paused', 'closed')),
    created_by uuid NOT NULL REFERENCES public.profiles(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    paused_at timestamptz,
    closed_at timestamptz
);

CREATE INDEX census_campaigns_status_idx
    ON public.census_campaigns(status);


-- =========================================================
-- 2. ZONES INCLUDED IN EACH CAMPAIGN
-- =========================================================

CREATE TABLE public.census_campaign_zones (
    campaign_id uuid NOT NULL
        REFERENCES public.census_campaigns(id) ON DELETE RESTRICT,
    zone_id uuid NOT NULL
        REFERENCES public.zones(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (campaign_id, zone_id)
);


-- =========================================================
-- 3. OFFICER ASSIGNMENTS
-- Assignments are retained when revoked or a campaign closes.
-- =========================================================

CREATE TABLE public.census_campaign_officers (
    campaign_id uuid NOT NULL,
    officer_id uuid NOT NULL REFERENCES public.profiles(id)
        ON DELETE RESTRICT,
    zone_id uuid NOT NULL REFERENCES public.zones(id)
        ON DELETE RESTRICT,
    assigned_by uuid NOT NULL REFERENCES public.profiles(id),
    assigned_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    revoked_by uuid REFERENCES public.profiles(id),
    PRIMARY KEY (campaign_id, officer_id),
    FOREIGN KEY (campaign_id, zone_id)
        REFERENCES public.census_campaign_zones(campaign_id, zone_id)
        ON DELETE RESTRICT
);

CREATE INDEX census_campaign_officers_zone_idx
    ON public.census_campaign_officers(zone_id, campaign_id);

CREATE INDEX census_campaign_officers_officer_idx
    ON public.census_campaign_officers(officer_id);


-- =========================================================
-- CAMPAIGN AUDIT HISTORY
-- =========================================================

CREATE TABLE public.census_campaign_history (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id uuid NOT NULL
        REFERENCES public.census_campaigns(id) ON DELETE RESTRICT,
    zone_id uuid REFERENCES public.zones(id) ON DELETE RESTRICT,
    officer_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    action text NOT NULL CHECK (
        action IN (
            'created',
            'status_changed',
            'officer_assigned',
            'officer_assignment_revoked'
        )
    ),
    changed_by uuid NOT NULL REFERENCES public.profiles(id),
    note text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX census_campaign_history_campaign_idx
    ON public.census_campaign_history(campaign_id, created_at);

CREATE INDEX census_campaign_history_zone_idx
    ON public.census_campaign_history(zone_id, created_at);


-- =========================================================
-- 4. ROW-LEVEL SECURITY
-- Read access is granted separately from management actions.
-- Writes are performed through the controlled RPCs below.
-- =========================================================

ALTER TABLE public.census_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.census_campaign_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.census_campaign_officers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.census_campaign_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY census_campaign_history_read_authorized
ON public.census_campaign_history
FOR SELECT TO authenticated
USING (
    private.my_role() = 'central_admin'
    OR (
        zone_id IS NOT NULL
        AND private.can_read_zone(zone_id)
    )
    OR officer_id = (SELECT auth.uid())
    OR EXISTS (
        SELECT 1
        FROM public.census_campaign_zones cz
        WHERE cz.campaign_id = census_campaign_history.campaign_id
          AND private.can_read_zone(cz.zone_id)
    )
);

GRANT SELECT ON public.census_campaign_history TO authenticated;

CREATE POLICY census_campaigns_read_authorized
ON public.census_campaigns
FOR SELECT TO authenticated
USING (
    private.my_role() = 'central_admin'
    OR EXISTS (
        SELECT 1
        FROM public.census_campaign_zones cz
        WHERE cz.campaign_id = census_campaigns.id
          AND private.can_read_zone(cz.zone_id)
    )
    OR EXISTS (
        SELECT 1
        FROM public.census_campaign_officers co
        WHERE co.campaign_id = census_campaigns.id
          AND co.officer_id = (SELECT auth.uid())
    )
);

CREATE POLICY census_campaign_zones_read_authorized
ON public.census_campaign_zones
FOR SELECT TO authenticated
USING (
    private.can_read_zone(zone_id)
    OR EXISTS (
        SELECT 1
        FROM public.census_campaign_officers co
        WHERE co.campaign_id = census_campaign_zones.campaign_id
          AND co.zone_id = census_campaign_zones.zone_id
          AND co.officer_id = (SELECT auth.uid())
    )
);

CREATE POLICY census_campaign_officers_read_authorized
ON public.census_campaign_officers
FOR SELECT TO authenticated
USING (
    officer_id = (SELECT auth.uid())
    OR private.can_manage_zone(zone_id)
);

GRANT SELECT ON public.census_campaigns TO authenticated;
GRANT SELECT ON public.census_campaign_zones TO authenticated;
GRANT SELECT ON public.census_campaign_officers TO authenticated;


-- =========================================================
-- 5. CENTRAL ADMIN CREATES A CAMPAIGN
-- A new estate-wide campaign includes the four existing zones.
-- =========================================================

CREATE OR REPLACE FUNCTION public.create_census_campaign(
    p_name text,
    p_description text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_campaign_id uuid;
    v_role text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in';
    END IF;

    SELECT p.role
    INTO v_role
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.active = true;

    IF v_role IS DISTINCT FROM 'central_admin' THEN
        RAISE EXCEPTION 'Only the Central Admin can create campaigns';
    END IF;

    IF p_name IS NULL OR length(btrim(p_name)) = 0 THEN
        RAISE EXCEPTION 'Campaign name is required';
    END IF;

    IF (
        SELECT count(*)
        FROM public.zones
        WHERE code IN ('A', 'B', 'C', 'D')
    ) <> 4 THEN
        RAISE EXCEPTION 'Expected the four estate zones A, B, C and D';
    END IF;

    INSERT INTO public.census_campaigns (
        name, description, created_by
    )
    VALUES (
        btrim(p_name), NULLIF(btrim(p_description), ''), v_user_id
    )
    RETURNING id INTO v_campaign_id;

    INSERT INTO public.census_campaign_zones (campaign_id, zone_id)
    SELECT v_campaign_id, z.id
    FROM public.zones z
    WHERE z.code IN ('A', 'B', 'C', 'D');

    INSERT INTO public.census_campaign_history (
        campaign_id, action, changed_by, note
    )
    VALUES (
        v_campaign_id, 'created', v_user_id, 'Campaign created'
    );

    RETURN v_campaign_id;
END;
$function$;


-- =========================================================
-- 6. CENTRAL ADMIN STARTS, PAUSES OR CLOSES A CAMPAIGN
-- Closing a campaign expires access without deleting records.
-- =========================================================

CREATE OR REPLACE FUNCTION public.set_census_campaign_status(
    p_campaign_id uuid,
    p_new_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text;
    v_old_status text;
    v_new_status text := lower(btrim(p_new_status));
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in';
    END IF;

    SELECT p.role
    INTO v_role
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.active = true;

    IF v_role IS DISTINCT FROM 'central_admin' THEN
        RAISE EXCEPTION 'Only the Central Admin can change campaign status';
    END IF;

    IF v_new_status IS NULL OR v_new_status NOT IN ('active', 'paused', 'closed') THEN
        RAISE EXCEPTION 'Status must be active, paused or closed';
    END IF;

    SELECT c.status
    INTO v_old_status
    FROM public.census_campaigns c
    WHERE c.id = p_campaign_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Campaign not found';
    END IF;

    IF v_old_status = 'closed' THEN
        RAISE EXCEPTION 'A closed campaign cannot be reopened';
    END IF;

    IF v_new_status = 'active'
       AND v_old_status NOT IN ('created', 'paused') THEN
        RAISE EXCEPTION 'Only a new or paused campaign can be started';
    END IF;

    IF v_new_status = 'paused'
       AND v_old_status <> 'active' THEN
        RAISE EXCEPTION 'Only an active campaign can be paused';
    END IF;

    UPDATE public.census_campaigns
    SET status = v_new_status,
        updated_at = now(),
        started_at = CASE
            WHEN v_new_status = 'active'
            THEN COALESCE(started_at, now())
            ELSE started_at
        END,
        paused_at = CASE
            WHEN v_new_status = 'paused' THEN now()
            ELSE paused_at
        END,
        closed_at = CASE
            WHEN v_new_status = 'closed' THEN now()
            ELSE closed_at
        END
    WHERE id = p_campaign_id;

    INSERT INTO public.census_campaign_history (
        campaign_id, action, changed_by, note
    )
    VALUES (
        p_campaign_id, 'status_changed', v_user_id,
        v_old_status || ' -> ' || v_new_status
    );
END;
$function$;


-- =========================================================
-- 7. ASSIGN A CENSUS OFFICER TO A CAMPAIGN
-- Central Admin can assign across zones.
-- Zone Admin can assign only within their own zone.
-- =========================================================

CREATE OR REPLACE FUNCTION public.assign_census_officer(
    p_campaign_id uuid,
    p_officer_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text;
    v_officer_zone uuid;
    v_officer_role text;
    v_officer_active boolean;
    v_campaign_status text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in';
    END IF;

    SELECT p.role
    INTO v_role
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.active = true;

    IF v_role IS NULL
       OR v_role NOT IN ('central_admin', 'zone_admin') THEN
        RAISE EXCEPTION 'You cannot assign census officers';
    END IF;

    SELECT p.zone_id, p.role, p.active
    INTO v_officer_zone, v_officer_role, v_officer_active
    FROM public.profiles p
    WHERE p.id = p_officer_id;

    IF NOT FOUND
       OR v_officer_role IS DISTINCT FROM 'census_officer'
       OR v_officer_active IS DISTINCT FROM true
       OR v_officer_zone IS NULL THEN
        RAISE EXCEPTION 'An active census officer profile is required';
    END IF;

    IF v_role = 'zone_admin'
       AND NOT private.can_manage_zone(v_officer_zone) THEN
        RAISE EXCEPTION 'Zone Admins can assign officers only in their own zone';
    END IF;

    SELECT c.status
    INTO v_campaign_status
    FROM public.census_campaigns c
    WHERE c.id = p_campaign_id
    FOR UPDATE;

    IF NOT FOUND OR v_campaign_status = 'closed' THEN
        RAISE EXCEPTION 'Campaign not found or already closed';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.census_campaign_zones cz
        WHERE cz.campaign_id = p_campaign_id
          AND cz.zone_id = v_officer_zone
    ) THEN
        RAISE EXCEPTION 'Officer zone is not included in this campaign';
    END IF;

    INSERT INTO public.census_campaign_officers (
        campaign_id, officer_id, zone_id, assigned_by,
        assigned_at, revoked_at, revoked_by
    )
    VALUES (
        p_campaign_id, p_officer_id, v_officer_zone, v_user_id,
        now(), NULL, NULL
    )
    ON CONFLICT (campaign_id, officer_id)
    DO UPDATE SET
        zone_id = EXCLUDED.zone_id,
        assigned_by = EXCLUDED.assigned_by,
        assigned_at = now(),
        revoked_at = NULL,
        revoked_by = NULL;

    INSERT INTO public.census_campaign_history (
        campaign_id, zone_id, officer_id, action, changed_by, note
    )
    VALUES (
        p_campaign_id, v_officer_zone, p_officer_id,
        'officer_assigned', v_user_id, 'Officer assigned to campaign'
    );
END;
$function$;


-- =========================================================
-- 8. REVOKE A CENSUS OFFICER'S CAMPAIGN ASSIGNMENT
-- Assignment history is retained.
-- =========================================================

CREATE OR REPLACE FUNCTION public.revoke_census_officer_assignment(
    p_campaign_id uuid,
    p_officer_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text;
    v_zone_id uuid;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in';
    END IF;

    SELECT p.role
    INTO v_role
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.active = true;

    SELECT co.zone_id
    INTO v_zone_id
    FROM public.census_campaign_officers co
    WHERE co.campaign_id = p_campaign_id
      AND co.officer_id = p_officer_id
      AND co.revoked_at IS NULL;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active officer assignment not found';
    END IF;

    IF v_role IS NULL
       OR (
           v_role <> 'central_admin'
           AND NOT (
               v_role = 'zone_admin'
               AND private.can_manage_zone(v_zone_id)
           )
       ) THEN
        RAISE EXCEPTION 'You cannot revoke this assignment';
    END IF;

    UPDATE public.census_campaign_officers
    SET revoked_at = now(),
        revoked_by = v_user_id
    WHERE campaign_id = p_campaign_id
      AND officer_id = p_officer_id
      AND revoked_at IS NULL;

    INSERT INTO public.census_campaign_history (
        campaign_id, zone_id, officer_id, action, changed_by, note
    )
    VALUES (
        p_campaign_id, v_zone_id, p_officer_id,
        'officer_assignment_revoked', v_user_id,
        'Officer campaign assignment revoked'
    );
END;
$function$;


-- =========================================================
-- 9. DATABASE-SIDE ACTIVE CAMPAIGN CHECK
-- A census officer must have an active, unrevoked assignment
-- in the requested zone and an active campaign.
-- Admin access continues through existing role permissions.
-- =========================================================

CREATE OR REPLACE FUNCTION private.has_active_census_assignment(
    p_zone_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
    SELECT COALESCE(
        EXISTS (
            SELECT 1
            FROM public.profiles p
            JOIN public.census_campaign_officers co
              ON co.officer_id = p.id
             AND co.zone_id = p.zone_id
            JOIN public.census_campaigns c
              ON c.id = co.campaign_id
            WHERE p.id = (SELECT auth.uid())
              AND p.active = true
              AND p.role = 'census_officer'
              AND p.zone_id = p_zone_id
              AND co.revoked_at IS NULL
              AND c.status = 'active'
        ),
        false
    );
$function$;


-- Update the existing permission function without changing
-- its signature or the building-code trigger.
CREATE OR REPLACE FUNCTION private.can_census_zone(
    p_zone_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
    SELECT COALESCE(
        private.can_manage_zone(p_zone_id)
        OR private.has_active_census_assignment(p_zone_id),
        false
    );
$function$;


-- =========================================================
-- 10. CORRECT TWO-STAGE BUILDING APPROVAL
-- Zone approval advances to pending_central.
-- Only central approval makes a building fully approved.
-- =========================================================

CREATE OR REPLACE FUNCTION public.review_building_submission(
    p_submission_id uuid,
    p_decision text,
    p_notes text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text;
    v_zone_id uuid;
    v_submission public.census_submissions%ROWTYPE;
    v_building public.buildings%ROWTYPE;
    v_stage text;
    v_decision text := lower(btrim(p_decision));
    v_rows integer;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'You must be signed in to review a building';
    END IF;

    IF v_decision IS NULL OR v_decision NOT IN ('approve', 'reject') THEN
        RAISE EXCEPTION 'Decision must be approve or reject';
    END IF;

    SELECT p.role, p.zone_id
    INTO v_role, v_zone_id
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'No active staff profile found';
    END IF;

    SELECT cs.*
    INTO v_submission
    FROM public.census_submissions cs
    WHERE cs.id = p_submission_id
      AND cs.target_type = 'building'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Building submission not found';
    END IF;

    SELECT b.*
    INTO v_building
    FROM public.buildings b
    WHERE b.id = v_submission.target_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Submitted building not found';
    END IF;

    IF v_building.zone_id IS DISTINCT FROM v_submission.zone_id THEN
        RAISE EXCEPTION 'Building zone does not match its census submission';
    END IF;

    IF v_role = 'central_admin' THEN
        NULL;
    ELSIF v_role = 'zone_admin'
       AND v_zone_id IS NOT DISTINCT FROM v_submission.zone_id THEN
        NULL;
    ELSE
        RAISE EXCEPTION 'You are not authorized to review this building';
    END IF;

    IF v_submission.status NOT IN ('pending_zone', 'pending_central') THEN
        RAISE EXCEPTION 'This submission is no longer awaiting review';
    END IF;

    v_stage := CASE
        WHEN v_submission.status = 'pending_zone' THEN 'zone'
        ELSE 'central'
    END;

    IF v_stage = 'zone' AND v_role <> 'zone_admin' THEN
        RAISE EXCEPTION 'Zone Admin approval is required first';
    END IF;

    IF v_stage = 'central' AND v_role <> 'central_admin' THEN
        RAISE EXCEPTION 'Central Admin approval is required at this stage';
    END IF;

    UPDATE public.approvals a
    SET decision = CASE
            WHEN v_decision = 'approve' THEN 'approved'
            ELSE 'rejected'
        END,
        reviewed_by = v_user_id,
        notes = p_notes,
        reviewed_at = now()
    WHERE a.submission_id = v_submission.id
      AND a.stage = v_stage
      AND a.decision = 'pending';

    GET DIAGNOSTICS v_rows = ROW_COUNT;

    IF v_rows <> 1 THEN
        RAISE EXCEPTION 'Pending approval record not found for this stage';
    END IF;

    IF v_decision = 'reject' THEN
        UPDATE public.census_submissions
        SET status = 'rejected', updated_at = now()
        WHERE id = v_submission.id;

        UPDATE public.buildings
        SET status = 'rejected'
        WHERE id = v_building.id;

    ELSIF v_stage = 'zone' THEN
        INSERT INTO public.approvals (
            zone_id, submission_id, stage, decision
        )
        VALUES (
            v_submission.zone_id, v_submission.id, 'central', 'pending'
        )
        ON CONFLICT (submission_id, stage) DO NOTHING;

        UPDATE public.census_submissions
        SET status = 'pending_central', updated_at = now()
        WHERE id = v_submission.id;

        UPDATE public.buildings
        SET status = 'pending_central'
        WHERE id = v_building.id;

    ELSE
        UPDATE public.census_submissions
        SET status = 'approved', updated_at = now()
        WHERE id = v_submission.id;

        UPDATE public.buildings
        SET status = 'approved'
        WHERE id = v_building.id;
    END IF;
END;
$function$;


-- =========================================================
-- 11. EXPLICIT RPC PERMISSIONS
-- =========================================================

REVOKE ALL ON FUNCTION public.create_census_campaign(text, text)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_census_campaign_status(uuid, text)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assign_census_officer(uuid, uuid)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_census_officer_assignment(uuid, uuid)
    FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.create_census_campaign(text, text)
    TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_census_campaign_status(uuid, text)
    TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_census_officer(uuid, uuid)
    TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_census_officer_assignment(uuid, uuid)
    TO authenticated;

COMMIT;
