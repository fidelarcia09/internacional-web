-- GGP automatic TOPUP missions.
-- This migration is deliberately isolated from the USDT/GGT purchase pipeline:
-- it adds no trigger to rechargegames_orders or usdt_orders and never writes to USDT wallets.

ALTER TABLE public.ggp_missions
  ADD COLUMN IF NOT EXISTS automation_key text,
  ADD COLUMN IF NOT EXISTS published_at timestamptz;

ALTER TABLE public.ggp_missions
  ADD CONSTRAINT ggp_missions_automation_key_check
  CHECK (automation_key IS NULL OR automation_key IN ('five_topups','three_games','twenty_topups'));

CREATE UNIQUE INDEX ggp_missions_one_published_automation_key_idx
  ON public.ggp_missions (automation_key)
  WHERE status = 'published' AND automation_key IS NOT NULL;

CREATE OR REPLACE FUNCTION private.ggp_set_mission_published_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'published' AND NEW.published_at IS NULL THEN
    NEW.published_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ggp_set_mission_published_at ON public.ggp_missions;
CREATE TRIGGER ggp_set_mission_published_at
BEFORE INSERT OR UPDATE OF status ON public.ggp_missions
FOR EACH ROW
EXECUTE FUNCTION private.ggp_set_mission_published_at();

REVOKE ALL ON FUNCTION private.ggp_set_mission_published_at() FROM PUBLIC, anon, authenticated;

-- Start the automation clock at rollout for missions that were already published.
UPDATE public.ggp_missions
SET published_at = now()
WHERE status = 'published' AND published_at IS NULL;

-- Existing missions stay untouched. These three approved missions are created as drafts;
-- an administrator must publish them from the existing GGP admin panel.
INSERT INTO public.ggp_missions
  (title, description, instructions, points_reward, status, automation_key)
SELECT v.title, v.description, v.instructions, v.points_reward, 'draft', v.automation_key
FROM (VALUES
  ('Completa 5 recargas verificadas',
   'Completa cinco recargas reales de juegos durante la temporada.',
   'La validación es automática. Solo cuentan recargas TOPUP reales, pagadas y entregadas.',
   50::bigint, 'five_topups'::text),
  ('Recarga en 3 juegos diferentes',
   'Completa recargas en tres juegos distintos.',
   'La validación es automática. Solo cuentan juegos distintos con recargas TOPUP reales y entregadas.',
   75::bigint, 'three_games'::text),
  ('Completa 20 recargas verificadas',
   'Completa veinte recargas reales de juegos durante la temporada.',
   'La validación es automática. Solo cuentan recargas TOPUP reales, pagadas y entregadas.',
   150::bigint, 'twenty_topups'::text)
) AS v(title, description, instructions, points_reward, automation_key)
WHERE NOT EXISTS (
  SELECT 1 FROM public.ggp_missions m WHERE m.automation_key = v.automation_key
);

CREATE OR REPLACE FUNCTION private.ggp_process_completed_topup_missions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_mission record;
  v_user record;
  v_topups bigint;
  v_games bigint;
  v_progress bigint;
  v_target bigint;
  v_claim_id uuid;
  v_balance bigint;
  v_awarded integer := 0;
BEGIN
  FOR v_mission IN
    SELECT m.id, m.title, m.points_reward, m.automation_key,
           greatest(coalesce(m.published_at, m.created_at), coalesce(m.starts_at, m.published_at, m.created_at)) AS active_since
    FROM public.ggp_missions m
    WHERE m.status = 'published'
      AND m.automation_key IS NOT NULL
      AND (m.starts_at IS NULL OR m.starts_at <= now())
      AND (m.ends_at IS NULL OR m.ends_at > now())
  LOOP
    v_target := CASE v_mission.automation_key
      WHEN 'five_topups' THEN 5
      WHEN 'three_games' THEN 3
      WHEN 'twenty_topups' THEN 20
      ELSE NULL
    END;
    IF v_target IS NULL THEN CONTINUE; END IF;

    FOR v_user IN
      SELECT DISTINCT r.user_id
      FROM public.rechargegames_orders r
      WHERE r.status = 'delivered'
        AND r.product_type = 'TOPUP'
        AND r.test IS FALSE
        AND r.user_id IS NOT NULL
        AND coalesce(r.delivered_at, r.updated_at, r.created_at) >= v_mission.active_since
    LOOP
      SELECT count(*)::bigint,
             (count(DISTINCT lower(btrim(r.game))) FILTER (WHERE nullif(btrim(r.game), '') IS NOT NULL))::bigint
      INTO v_topups, v_games
      FROM public.rechargegames_orders r
      JOIN public.usdt_orders u ON u.id = r.usdt_order_id
      WHERE r.user_id = v_user.user_id
        AND r.status = 'delivered'
        AND r.product_type = 'TOPUP'
        AND r.test IS FALSE
        AND u.status = 'completed'
        AND coalesce(r.delivered_at, r.updated_at, r.created_at) >= v_mission.active_since;

      v_progress := CASE v_mission.automation_key
        WHEN 'three_games' THEN v_games
        ELSE v_topups
      END;

      IF v_progress < v_target THEN CONTINUE; END IF;

      v_claim_id := NULL;
      INSERT INTO public.ggp_mission_claims
        (mission_id, user_id, user_note, admin_note, status, reviewed_at, points_reward)
      VALUES
        (v_mission.id, v_user.user_id, '',
         'Acreditada automáticamente tras verificar recargas entregadas.',
         'approved', now(), v_mission.points_reward)
      ON CONFLICT (mission_id, user_id) DO NOTHING
      RETURNING id INTO v_claim_id;

      -- The unique mission/user claim is the idempotency guard. Credit only on first insert.
      IF v_claim_id IS NOT NULL THEN
        INSERT INTO public.ggp_wallets (user_id, points)
        VALUES (v_user.user_id, 0)
        ON CONFLICT (user_id) DO NOTHING;

        UPDATE public.ggp_wallets
        SET points = points + v_mission.points_reward,
            updated_at = now()
        WHERE user_id = v_user.user_id
        RETURNING points INTO v_balance;

        INSERT INTO public.ggp_ledger
          (user_id, delta, balance_after, reason, reference_type, reference_id)
        VALUES
          (v_user.user_id, v_mission.points_reward, v_balance,
           'Misión completada: ' || v_mission.title,
           'mission_auto', v_claim_id);

        v_awarded := v_awarded + 1;
      END IF;
    END LOOP;
  END LOOP;

  RETURN v_awarded;
END;
$$;

REVOKE ALL ON FUNCTION private.ggp_process_completed_topup_missions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.ggp_process_completed_topup_missions() TO postgres;

-- Extend the existing read RPC with automatic mission progress. No purchase data is exposed
-- directly to clients; the SECURITY DEFINER function returns only the signed-in user's counts.
CREATE OR REPLACE FUNCTION public.ggp_my_rewards_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_points bigint;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión.'; END IF;

  INSERT INTO public.ggp_wallets(user_id)
  VALUES (v_user)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT points INTO v_points
  FROM public.ggp_wallets
  WHERE user_id = v_user;

  RETURN jsonb_build_object(
    'points', coalesce(v_points, 0),
    'missions', coalesce((
      SELECT jsonb_agg(to_jsonb(m) ORDER BY m.ends_at NULLS LAST, m.created_at DESC)
      FROM public.ggp_missions m
      WHERE m.status = 'published'
        AND (m.starts_at IS NULL OR m.starts_at <= now())
        AND (m.ends_at IS NULL OR m.ends_at > now())
    ), '[]'::jsonb),
    'mission_progress', coalesce((
      SELECT jsonb_object_agg(p.mission_id::text,
        jsonb_build_object('current', p.current_value, 'target', p.target_value))
      FROM (
        SELECT m.id AS mission_id,
          CASE m.automation_key
            WHEN 'three_games' THEN stats.games
            ELSE stats.topups
          END AS current_value,
          CASE m.automation_key
            WHEN 'five_topups' THEN 5
            WHEN 'three_games' THEN 3
            WHEN 'twenty_topups' THEN 20
          END AS target_value
        FROM public.ggp_missions m
        CROSS JOIN LATERAL (
          SELECT count(*)::bigint AS topups,
                 count(DISTINCT lower(btrim(r.game))) FILTER (WHERE nullif(btrim(r.game), '') IS NOT NULL)::bigint AS games
          FROM public.rechargegames_orders r
          JOIN public.usdt_orders u ON u.id = r.usdt_order_id
          WHERE r.user_id = v_user
            AND r.status = 'delivered'
            AND r.product_type = 'TOPUP'
            AND r.test IS FALSE
            AND u.status = 'completed'
            AND coalesce(r.delivered_at, r.updated_at, r.created_at) >=
              greatest(coalesce(m.published_at, m.created_at), coalesce(m.starts_at, m.published_at, m.created_at))
        ) stats
        WHERE m.status = 'published'
          AND m.automation_key IS NOT NULL
          AND (m.starts_at IS NULL OR m.starts_at <= now())
          AND (m.ends_at IS NULL OR m.ends_at > now())
      ) p
    ), '{}'::jsonb),
    'claims', coalesce((
      SELECT jsonb_agg(to_jsonb(c) ORDER BY c.created_at DESC)
      FROM public.ggp_mission_claims c
      WHERE c.user_id = v_user
    ), '[]'::jsonb),
    'rewards', coalesce((
      SELECT jsonb_agg(to_jsonb(r) ORDER BY r.points_cost, r.created_at DESC)
      FROM public.ggp_rewards r
      WHERE r.active AND (r.stock IS NULL OR r.stock > 0)
    ), '[]'::jsonb),
    'redemptions', coalesce((
      SELECT jsonb_agg(to_jsonb(d) || jsonb_build_object('reward_title', r.title) ORDER BY d.created_at DESC)
      FROM public.ggp_redemptions d
      JOIN public.ggp_rewards r ON r.id = d.reward_id
      WHERE d.user_id = v_user
    ), '[]'::jsonb),
    'ledger', coalesce((
      SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at DESC)
      FROM (
        SELECT * FROM public.ggp_ledger
        WHERE user_id = v_user
        ORDER BY created_at DESC
        LIMIT 30
      ) l
    ), '[]'::jsonb)
  );
END;
$function$;

-- Automatic missions cannot be manually self-submitted; the background verifier awards them.
CREATE OR REPLACE FUNCTION public.ggp_submit_mission(p_mission_id uuid, p_user_note text DEFAULT ''::text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_mission public.ggp_missions%rowtype;
  v_claim uuid;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión.'; END IF;

  SELECT * INTO v_mission
  FROM public.ggp_missions m
  WHERE m.id = p_mission_id
    AND m.status = 'published'
    AND (m.starts_at IS NULL OR m.starts_at <= now())
    AND (m.ends_at IS NULL OR m.ends_at > now());

  IF NOT FOUND THEN RAISE EXCEPTION 'Esta misión ya no está disponible.'; END IF;
  IF v_mission.automation_key IS NOT NULL THEN
    RAISE EXCEPTION 'Esta misión se valida automáticamente con tus recargas entregadas.';
  END IF;

  INSERT INTO public.ggp_mission_claims(mission_id, user_id, user_note, points_reward)
  VALUES (p_mission_id, v_user, left(coalesce(p_user_note, ''), 1200), v_mission.points_reward)
  RETURNING id INTO v_claim;

  RETURN v_claim;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION 'Ya enviaste una solicitud para esta misión.';
END;
$function$;

-- A separate minute worker processes reward progress after the provider and USDT order
-- pipelines have already completed. It is not called from either purchase/webhook function.
DO $$
DECLARE
  v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id
  FROM cron.job
  WHERE jobname = 'ggp-process-completed-topup-missions';

  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;

  PERFORM cron.schedule(
    'ggp-process-completed-topup-missions',
    '* * * * *',
    'SELECT private.ggp_process_completed_topup_missions();'
  );
END;
$$;


-- GGT Pass: rewards are credited only after verified, paid and delivered TOPUP orders.
-- A season has four conservative cumulative milestones (maximum 1.85 GGT per user).
CREATE TABLE IF NOT EXISTS public.ggp_pass_seasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','closed')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz NOT NULL,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS ggp_pass_one_published_season_idx
  ON public.ggp_pass_seasons ((status))
  WHERE status = 'published';

CREATE TABLE IF NOT EXISTS public.ggp_pass_milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES public.ggp_pass_seasons(id) ON DELETE CASCADE,
  sort_order integer NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  required_topups integer NOT NULL CHECK (required_topups > 0),
  required_volume_usdt numeric(12,2) NOT NULL CHECK (required_volume_usdt > 0),
  reward_ggt numeric(12,2) NOT NULL CHECK (reward_ggt > 0 AND reward_ggt <= 1),
  UNIQUE (season_id, sort_order)
);

CREATE TABLE IF NOT EXISTS public.ggp_pass_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id uuid NOT NULL REFERENCES public.ggp_pass_seasons(id) ON DELETE RESTRICT,
  milestone_id uuid NOT NULL REFERENCES public.ggp_pass_milestones(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  topups_count integer NOT NULL,
  volume_usdt numeric(12,2) NOT NULL,
  reward_ggt numeric(12,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (milestone_id, user_id)
);

ALTER TABLE public.ggp_pass_seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ggp_pass_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ggp_pass_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ggp_pass_seasons, public.ggp_pass_milestones, public.ggp_pass_claims FROM PUBLIC, anon, authenticated;

-- Seed the first season. Later seasons are opened only by an administrator.
INSERT INTO public.ggp_pass_seasons (title,status,starts_at,ends_at)
SELECT 'Pase GGT · Temporada 1','published',now(),now()+interval '90 days'
WHERE NOT EXISTS (SELECT 1 FROM public.ggp_pass_seasons WHERE status='published');

INSERT INTO public.ggp_pass_milestones
  (season_id,sort_order,title,description,required_topups,required_volume_usdt,reward_ggt)
SELECT s.id,v.sort_order,v.title,v.description,v.required_topups,v.required_volume_usdt,v.reward_ggt
FROM public.ggp_pass_seasons s
CROSS JOIN (VALUES
  (1,'Recluta de la tienda','10 recargas completadas y 50 USDT acumulados',10,50.00,0.10),
  (2,'Jugador constante','25 recargas completadas y 150 USDT acumulados',25,150.00,0.25),
  (3,'Veterano','50 recargas completadas y 300 USDT acumulados',50,300.00,0.50),
  (4,'Leyenda Gamers Gold','100 recargas completadas y 600 USDT acumulados',100,600.00,1.00)
) AS v(sort_order,title,description,required_topups,required_volume_usdt,reward_ggt)
WHERE s.status='published'
  AND NOT EXISTS (SELECT 1 FROM public.ggp_pass_milestones m WHERE m.season_id=s.id);

CREATE OR REPLACE FUNCTION public.ggp_my_pass_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public','pg_temp'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_season public.ggp_pass_seasons%rowtype;
  v_count bigint := 0;
  v_volume numeric(12,2) := 0;
  v_claimed numeric(12,2) := 0;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión.'; END IF;

  SELECT * INTO v_season
  FROM public.ggp_pass_seasons
  WHERE status='published' AND starts_at<=now() AND ends_at>now()
  ORDER BY starts_at DESC LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('season',NULL,'topups',0,'volume',0,'earned',0,'milestones','[]'::jsonb,'locked',true);
  END IF;

  SELECT count(*)::bigint,coalesce(sum(u.amount_usdt),0)::numeric(12,2)
  INTO v_count,v_volume
  FROM public.rechargegames_orders r
  JOIN public.usdt_orders u ON u.id=r.usdt_order_id
  WHERE r.user_id=v_user AND r.status='delivered' AND r.product_type='TOPUP'
    AND r.test IS FALSE AND u.status='completed'
    AND coalesce(r.delivered_at,r.updated_at,r.created_at)>=v_season.starts_at
    AND coalesce(r.delivered_at,r.updated_at,r.created_at)<v_season.ends_at;

  SELECT coalesce(sum(c.reward_ggt),0)::numeric(12,2)
  INTO v_claimed
  FROM public.ggp_pass_claims c
  WHERE c.user_id=v_user AND c.season_id=v_season.id;

  RETURN jsonb_build_object(
    'season',jsonb_build_object('id',v_season.id,'title',v_season.title,'status',v_season.status,'starts_at',v_season.starts_at,'ends_at',v_season.ends_at),
    'topups',v_count,'volume',v_volume,'earned',v_claimed,
    'locked',(
      SELECT count(*)=count(c.id)
      FROM public.ggp_pass_milestones m
      LEFT JOIN public.ggp_pass_claims c ON c.milestone_id=m.id AND c.user_id=v_user
      WHERE m.season_id=v_season.id
    ),
    'milestones',coalesce((
      SELECT jsonb_agg(
        to_jsonb(m)||jsonb_build_object(
          'current_topups',v_count,
          'current_volume',v_volume,
          'claimed',c.id IS NOT NULL,
          'claim_date',c.created_at
        ) ORDER BY m.sort_order
      )
      FROM public.ggp_pass_milestones m
      LEFT JOIN public.ggp_pass_claims c ON c.milestone_id=m.id AND c.user_id=v_user
      WHERE m.season_id=v_season.id
    ),'[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ggp_my_pass_data() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ggp_my_pass_data() TO authenticated;

CREATE OR REPLACE FUNCTION private.ggp_process_pass_rewards()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_season record;
  v_milestone record;
  v_user record;
  v_count integer;
  v_volume numeric(12,2);
  v_claim uuid;
  v_before numeric(18,2);
  v_after numeric(18,2);
  v_code text;
  v_awarded integer := 0;
BEGIN
  FOR v_season IN
    SELECT * FROM public.ggp_pass_seasons
    WHERE status='published' AND starts_at<=now() AND ends_at>now()
  LOOP
    FOR v_user IN
      SELECT r.user_id
      FROM public.rechargegames_orders r
      JOIN public.usdt_orders u ON u.id=r.usdt_order_id
      WHERE r.status='delivered' AND r.product_type='TOPUP'
        AND r.test IS FALSE AND u.status='completed'
        AND r.user_id IS NOT NULL
        AND coalesce(r.delivered_at,r.updated_at,r.created_at)>=v_season.starts_at
        AND coalesce(r.delivered_at,r.updated_at,r.created_at)<v_season.ends_at
      GROUP BY r.user_id
    LOOP
      SELECT count(*)::integer,coalesce(sum(u.amount_usdt),0)::numeric(12,2)
      INTO v_count,v_volume
      FROM public.rechargegames_orders r
      JOIN public.usdt_orders u ON u.id=r.usdt_order_id
      WHERE r.user_id=v_user.user_id AND r.status='delivered'
        AND r.product_type='TOPUP' AND r.test IS FALSE AND u.status='completed'
        AND coalesce(r.delivered_at,r.updated_at,r.created_at)>=v_season.starts_at
        AND coalesce(r.delivered_at,r.updated_at,r.created_at)<v_season.ends_at;

      FOR v_milestone IN
        SELECT * FROM public.ggp_pass_milestones
        WHERE season_id=v_season.id
          AND v_count>=required_topups AND v_volume>=required_volume_usdt
        ORDER BY sort_order
      LOOP
        INSERT INTO public.ggp_pass_claims
          (season_id,milestone_id,user_id,topups_count,volume_usdt,reward_ggt)
        VALUES
          (v_season.id,v_milestone.id,v_user.user_id,v_count,v_volume,v_milestone.reward_ggt)
        ON CONFLICT (milestone_id,user_id) DO NOTHING
        RETURNING id INTO v_claim;

        IF v_claim IS NOT NULL THEN
          INSERT INTO public.usdt_wallets(user_id,balance)
          VALUES(v_user.user_id,0)
          ON CONFLICT(user_id) DO NOTHING;

          SELECT balance INTO v_before
          FROM public.usdt_wallets WHERE user_id=v_user.user_id FOR UPDATE;
          v_after:=v_before+v_milestone.reward_ggt;

          UPDATE public.usdt_wallets
          SET balance=v_after,updated_at=now()
          WHERE user_id=v_user.user_id;

          v_code:='PASS-'||to_char(clock_timestamp(),'YYYYMMDDHH24MISSMS')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));
          INSERT INTO public.usdt_transactions
            (transaction_code,user_id,kind,amount_usdt,balance_before,balance_after,description)
          VALUES
            (v_code,v_user.user_id,'adjustment',v_milestone.reward_ggt,v_before,v_after,
             left('Recompensa Pase GGT: '||v_milestone.title,200));

          v_awarded:=v_awarded+1;
          v_claim:=NULL;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN v_awarded;
END;
$$;

REVOKE ALL ON FUNCTION private.ggp_process_pass_rewards() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.ggp_process_pass_rewards() TO postgres;

CREATE OR REPLACE FUNCTION public.ggp_create_pass_season(p_title text DEFAULT 'Pase GGT · Nueva temporada')
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public','pg_temp'
AS $$
DECLARE
  v_season uuid;
BEGIN
  IF NOT public.ggp_is_admin() THEN RAISE EXCEPTION 'No tienes permisos de administración.'; END IF;
  IF length(btrim(coalesce(p_title,'')))<5 OR length(btrim(p_title))>80 THEN
    RAISE EXCEPTION 'El nombre de temporada debe tener entre 5 y 80 caracteres.';
  END IF;

  UPDATE public.ggp_pass_seasons SET status='closed'
  WHERE status='published';

  INSERT INTO public.ggp_pass_seasons(title,status,starts_at,ends_at,created_by)
  VALUES(btrim(p_title),'published',now(),now()+interval '90 days',auth.uid())
  RETURNING id INTO v_season;

  INSERT INTO public.ggp_pass_milestones
    (season_id,sort_order,title,description,required_topups,required_volume_usdt,reward_ggt)
  VALUES
    (v_season,1,'Recluta de la tienda','10 recargas completadas y 50 USDT acumulados',10,50.00,0.10),
    (v_season,2,'Jugador constante','25 recargas completadas y 150 USDT acumulados',25,150.00,0.25),
    (v_season,3,'Veterano','50 recargas completadas y 300 USDT acumulados',50,300.00,0.50),
    (v_season,4,'Leyenda Gamers Gold','100 recargas completadas y 600 USDT acumulados',100,600.00,1.00);
  RETURN v_season;
END;
$$;

REVOKE ALL ON FUNCTION public.ggp_create_pass_season(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.ggp_create_pass_season(text) TO authenticated;

DO $$
DECLARE v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id FROM cron.job WHERE jobname='ggp-process-pass-rewards';
  IF v_job_id IS NOT NULL THEN PERFORM cron.unschedule(v_job_id); END IF;
  PERFORM cron.schedule('ggp-process-pass-rewards','* * * * *','SELECT private.ggp_process_pass_rewards();');
END;
$$;
