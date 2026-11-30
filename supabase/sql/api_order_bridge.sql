-- Secure bridge for public API-key purchases.
-- It impersonates the authenticated owner only inside this transaction, then delegates
-- pricing, wallet debit, idempotency and order creation to the existing purchase RPCs.
create or replace function public.api_purchase_rechargegames_order(
  p_user_id uuid,
  p_product_key text,
  p_game text,
  p_player_id text,
  p_server_id text,
  p_delivery_email text,
  p_client_reference text,
  p_expected_amount numeric
)
returns table(
  order_id uuid,
  order_code text,
  amount_usdt numeric,
  balance numeric,
  order_status text,
  discount_percent integer
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (select auth.jwt() ->> 'role') is distinct from 'service_role' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if p_user_id is null or not exists (
    select 1
    from public.user_roles ur
    where ur.user_id = p_user_id
      and ur.role_id = 'api'
  ) then
    raise exception 'api_role_required' using errcode = '42501';
  end if;

  if p_product_key is null or length(btrim(p_product_key)) = 0 then
    raise exception 'invalid_product_key' using errcode = '22023';
  end if;

  -- These transaction-local claims are set only after the service-role check.
  -- The existing purchase RPCs then run their unchanged auth.uid()-based logic.
  perform set_config('request.jwt.claim.sub', p_user_id::text, true);
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', p_user_id::text, 'role', 'authenticated')::text,
    true
  );

  if split_part(btrim(p_product_key), '/', 1) = 'giftcard' then
    return query
      select *
      from public.purchase_rechargegames_giftcard(
        p_product_key,
        p_game,
        p_delivery_email,
        p_client_reference,
        p_expected_amount
      );
  elsif split_part(btrim(p_product_key), '/', 1) = 'topup' then
    return query
      select *
      from public.purchase_rechargegames_order(
        p_product_key,
        p_game,
        p_player_id,
        p_server_id,
        p_client_reference,
        p_expected_amount
      );
  else
    raise exception 'invalid_product_key' using errcode = '22023';
  end if;
end;
$function$;

revoke all on function public.api_purchase_rechargegames_order(uuid,text,text,text,text,text,text,numeric)
  from public, anon, authenticated;
grant execute on function public.api_purchase_rechargegames_order(uuid,text,text,text,text,text,text,numeric)
  to service_role;

comment on function public.api_purchase_rechargegames_order(uuid,text,text,text,text,text,text,numeric)
  is 'Internal service-role-only bridge for API-key purchases; delegates all pricing, balance debit and idempotency to existing RechargeGames purchase RPCs.';
