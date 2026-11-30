-- Persistent token-bucket limiter and private API-key authentication.
-- Capacity: 60 tokens; refill: 1 token/second (60 requests/minute sustained).
create table if not exists private.api_key_rate_limits (
  key_id uuid primary key references private.api_keys(id) on delete cascade,
  tokens numeric(10,6) not null default 60 check (tokens >= 0 and tokens <= 60),
  updated_at timestamptz not null default now()
);
alter table private.api_key_rate_limits enable row level security;
revoke all on table private.api_key_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on table private.api_key_rate_limits to service_role;
comment on table private.api_key_rate_limits is
  'Estado privado del limitador token-bucket por clave API. Capacidad 60, recarga 1 solicitud por segundo.';

create or replace function public.authenticate_api_key(p_key_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_key record;
  v_tokens numeric(10,6);
  v_updated_at timestamptz;
  v_now timestamptz := clock_timestamp();
  v_available numeric(10,6);
  v_allowed boolean;
  v_retry_after integer;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_api_key');
  end if;

  select k.id, k.user_id, k.key_prefix
    into v_key
    from private.api_keys as k
   where k.key_hash = p_key_hash
     and k.revoked_at is null
     and (k.expires_at is null or k.expires_at > v_now)
     and exists (
       select 1 from public.user_roles as ur
        where ur.user_id = k.user_id and ur.role_id = 'api'
     )
   limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_api_key');
  end if;

  insert into private.api_key_rate_limits (key_id, tokens, updated_at)
  values (v_key.id, 60, v_now)
  on conflict (key_id) do nothing;

  select rl.tokens, rl.updated_at
    into v_tokens, v_updated_at
    from private.api_key_rate_limits as rl
   where rl.key_id = v_key.id
   for update;

  v_now := clock_timestamp();
  v_available := least(
    60::numeric,
    v_tokens + greatest(0::numeric, extract(epoch from (v_now - v_updated_at))::numeric)
  );

  v_allowed := v_available >= 1;
  if v_allowed then
    v_tokens := v_available - 1;
  else
    v_tokens := v_available;
  end if;

  update private.api_key_rate_limits
     set tokens = v_tokens,
         updated_at = v_now
   where key_id = v_key.id;

  if v_allowed then
    update private.api_keys
       set last_used_at = v_now
     where id = v_key.id;
    return jsonb_build_object(
      'ok', true, 'user_id', v_key.user_id, 'key_id', v_key.id,
      'key_prefix', v_key.key_prefix, 'limit', 60,
      'remaining', floor(v_tokens), 'reset_after', ceil(60 - v_tokens)
    );
  end if;

  v_retry_after := greatest(1, ceil(1 - v_available)::integer);
  return jsonb_build_object(
    'ok', false, 'error', 'rate_limit_exceeded', 'limit', 60,
    'remaining', 0, 'retry_after', v_retry_after,
    'reset_after', ceil(60 - v_available)
  );
end;
$function$;

revoke all on function public.authenticate_api_key(text) from public, anon, authenticated;
grant execute on function public.authenticate_api_key(text) to service_role;
