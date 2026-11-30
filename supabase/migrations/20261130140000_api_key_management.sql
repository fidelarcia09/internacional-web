-- API key storage and service-role-only management RPC.
create schema if not exists private;

create table if not exists private.api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'Clave principal'
    check (char_length(btrim(name)) between 1 and 60),
  key_prefix text not null unique
    check (char_length(key_prefix) between 8 and 32),
  key_hash text not null unique
    check (char_length(key_hash) = 64),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  constraint api_keys_expiry_after_creation
    check (expires_at is null or expires_at > created_at)
);

comment on table private.api_keys is
  'Almacén privado de credenciales API de Gamers Gold. Solo el backend de confianza puede acceder; nunca guardar claves en texto plano.';
comment on column private.api_keys.key_prefix is
  'Prefijo visible para identificar la clave; no permite autenticar por sí solo.';
comment on column private.api_keys.key_hash is
  'SHA-256 hexadecimal de la clave completa. La clave original solo se muestra al generarla y no se almacena.';

alter table private.api_keys enable row level security;
revoke all on table private.api_keys from public, anon, authenticated;
grant select, insert, update, delete on table private.api_keys to service_role;

create or replace function public.manage_api_key(
  p_action text,
  p_user_id uuid,
  p_name text default null,
  p_key_prefix text default null,
  p_key_hash text default null,
  p_key_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row record;
  v_result jsonb;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;

  if p_action = 'list' then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', k.id,
          'name', k.name,
          'key_prefix', k.key_prefix,
          'created_at', k.created_at,
          'last_used_at', k.last_used_at,
          'expires_at', k.expires_at,
          'revoked_at', k.revoked_at
        ) order by k.created_at desc
      ),
      '[]'::jsonb
    )
    into v_result
    from private.api_keys as k
    where k.user_id = p_user_id;

    return v_result;

  elsif p_action = 'create' then
    if p_name is null or char_length(btrim(p_name)) not between 1 and 60
       or p_key_prefix is null or char_length(p_key_prefix) not between 8 and 32
       or p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$' then
      raise exception 'invalid_key_data' using errcode = '22023';
    end if;

    if (select count(*) from private.api_keys as k
        where k.user_id = p_user_id and k.revoked_at is null
          and (k.expires_at is null or k.expires_at > now())) >= 5 then
      raise exception 'active_key_limit_reached' using errcode = '23514';
    end if;

    insert into private.api_keys (user_id, name, key_prefix, key_hash)
    values (p_user_id, btrim(p_name), p_key_prefix, p_key_hash)
    returning id, name, key_prefix, created_at, last_used_at, expires_at, revoked_at
    into v_row;

    return jsonb_build_object(
      'id', v_row.id,
      'name', v_row.name,
      'key_prefix', v_row.key_prefix,
      'created_at', v_row.created_at,
      'last_used_at', v_row.last_used_at,
      'expires_at', v_row.expires_at,
      'revoked_at', v_row.revoked_at
    );

  elsif p_action = 'revoke' then
    if p_key_id is null then
      raise exception 'key_id_required' using errcode = '22023';
    end if;

    update private.api_keys as k
       set revoked_at = now()
     where k.id = p_key_id
       and k.user_id = p_user_id
       and k.revoked_at is null
    returning k.id, k.name, k.key_prefix, k.created_at, k.last_used_at, k.expires_at, k.revoked_at
    into v_row;

    if not found then
      raise exception 'key_not_found_or_revoked' using errcode = 'P0002';
    end if;

    return jsonb_build_object(
      'id', v_row.id,
      'name', v_row.name,
      'key_prefix', v_row.key_prefix,
      'created_at', v_row.created_at,
      'last_used_at', v_row.last_used_at,
      'expires_at', v_row.expires_at,
      'revoked_at', v_row.revoked_at
    );
  else
    raise exception 'invalid_action' using errcode = '22023';
  end if;
end;
$function$;

revoke all on function public.manage_api_key(text, uuid, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.manage_api_key(text, uuid, text, text, text, uuid) to service_role;
