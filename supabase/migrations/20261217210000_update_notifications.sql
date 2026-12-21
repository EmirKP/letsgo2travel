-- A phone permission or price alert is never consent to release announcements.
begin;

alter table public.push_devices
  add column app_version text check (app_version ~ '^(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){2}$'),
  add column app_language text check (app_language in ('tr','en','sq','ro')),
  add column update_consent_version smallint,
  add column update_consent_at timestamptz,
  add constraint push_update_consent_pair check (
    (update_consent_at is null and update_consent_version is null) or
    (update_consent_at is not null and update_consent_version is not null and update_consent_version = 1
      and enabled and app_version is not null and app_language is not null)
  );

-- A normal registration can refresh metadata but cannot grant consent. A fresh
-- consent gets a database timestamp, including when re-enabled after revocation.
create function public.reset_push_update_consent() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' or not new.enabled or not old.enabled
     or new.user_id is distinct from old.user_id or new.device_token is distinct from old.device_token
     or new.platform is distinct from old.platform or new.app_version is null or new.app_language is null
     or new.update_consent_version is null then
    new.update_consent_at := null;
    new.update_consent_version := null;
  elsif new.update_consent_version is distinct from old.update_consent_version then
    new.update_consent_at := clock_timestamp();
  else
    new.update_consent_at := old.update_consent_at;
  end if;
  return new;
end;
$$;
create trigger reset_push_update_consent before insert or update on public.push_devices
for each row execute function public.reset_push_update_consent();

create index push_devices_updates_idx on public.push_devices(platform, id)
  where enabled and update_consent_version = 1;

-- Temporary previews are bound to a specific admin, store, version and set of consents.
-- No copies of device tokens or user details in previews, logs or delivery receipts.
create table public.push_update_previews (
  id uuid primary key default gen_random_uuid(),
  actor text not null check (length(actor) between 1 and 128),
  platform text not null check (platform in ('ios','android')),
  version text not null check (version ~ '^(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){2}$'),
  created_at timestamptz not null default clock_timestamp()
);
create table public.push_update_targets (
  preview_id uuid not null references public.push_update_previews(id) on delete cascade,
  device_id uuid not null references public.push_devices(id) on delete cascade,
  consent_at timestamptz not null,
  primary key (preview_id, device_id)
);
create index push_update_targets_device_idx on public.push_update_targets(device_id);

-- At most one attempt per installation and release. After an ambiguous transport
-- failure we deliberately do not replay a notification that may have arrived.
create table public.push_update_deliveries (
  device_id uuid not null references public.push_devices(id) on delete cascade,
  platform text not null check (platform in ('ios','android')),
  version text not null,
  actor text not null,
  consent_at timestamptz not null,
  claimed_at timestamptz not null default clock_timestamp(),
  status text not null default 'pending' check (status in ('pending','accepted','failed')),
  primary key (device_id, version)
);
create index push_update_delivery_status_idx on public.push_update_deliveries(platform, version, status);

alter table public.push_update_previews enable row level security;
alter table public.push_update_targets enable row level security;
alter table public.push_update_deliveries enable row level security;
revoke all on public.push_update_previews, public.push_update_targets, public.push_update_deliveries
  from public, anon, authenticated;
grant select, insert, delete on public.push_update_previews, public.push_update_targets to service_role;
-- PostgreSQL requires an update privilege for the preview's FOR SHARE lock.
grant update (id) on public.push_update_previews to service_role;
grant select, insert, update on public.push_update_deliveries to service_role;

create function public.preview_app_update(p_actor text, p_platform text, p_version text)
returns uuid language plpgsql set search_path = '' as $$
declare
  preview uuid;
begin
  delete from public.push_update_previews where created_at < now() - interval '15 minutes';
  insert into public.push_update_previews(actor, platform, version)
    values (p_actor, p_platform, p_version) returning id into preview;
  insert into public.push_update_targets(preview_id, device_id, consent_at)
    select preview, d.id, d.update_consent_at from public.push_devices d
    where d.enabled and d.platform = p_platform and d.update_consent_version = 1
      and string_to_array(d.app_version, '.')::int[] < string_to_array(p_version, '.')::int[]
      and not exists (select 1 from public.push_update_deliveries r
                      where r.device_id = d.id and r.version = p_version);
  return preview;
end;
$$;

-- Both remaining totals and actual claims use the same live eligibility checks.
create view public.pending_app_updates with (security_invoker = true) as
select p.id as preview_id, d.id as device_id, t.consent_at
  from public.push_update_previews p
  join public.push_update_targets t on t.preview_id = p.id
  join public.push_devices d on d.id = t.device_id and d.update_consent_at = t.consent_at
  where p.created_at > now() - interval '15 minutes'
    and d.enabled and d.platform = p.platform and d.update_consent_version = 1
    and string_to_array(d.app_version, '.')::int[] < string_to_array(p.version, '.')::int[]
    and not exists (select 1 from public.push_update_deliveries r
                    where r.device_id = d.id and r.version = p.version);
revoke all on public.pending_app_updates from public, anon, authenticated;
grant select on public.pending_app_updates to service_role;

create function public.app_update_counts(p_preview_id uuid)
returns table(accepted bigint, failed bigint, pending bigint, remaining bigint)
language sql stable set search_path = '' as $$
  select count(*) filter (where r.status = 'accepted'), count(*) filter (where r.status = 'failed'),
         count(*) filter (where r.status = 'pending'),
         (select count(*) from public.pending_app_updates a where a.preview_id = p_preview_id)
  from public.push_update_previews p
  left join public.push_update_deliveries r on r.version = p.version and r.platform = p.platform
  where p.id = p_preview_id
  group by p.id;
$$;

create function public.claim_app_update(p_preview_id uuid, p_actor text, p_platform text, p_version text)
returns table(device_id uuid, device_token text, language text)
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.push_update_previews p
    where p.id = p_preview_id and p.actor = p_actor and p.platform = p_platform and p.version = p_version
      and p.created_at > clock_timestamp() - interval '15 minutes' for share;
  if not found then
    raise exception 'invalid_preview' using errcode = 'P0001';
  end if;

  return query
    with targets as materialized (
      select d.id, d.device_token, d.app_language, d.update_consent_at
      from public.pending_app_updates a join public.push_devices d on d.id = a.device_id
      where a.preview_id = p_preview_id and d.enabled and d.update_consent_at = a.consent_at
        and d.platform = p_platform and d.update_consent_version = 1
        and string_to_array(d.app_version, '.')::int[] < string_to_array(p_version, '.')::int[]
      order by d.id limit 10 for update of d skip locked
    ), reserved as (
      insert into public.push_update_deliveries(device_id, platform, version, actor, consent_at)
        select t.id, p_platform, p_version, p_actor, t.update_consent_at from targets t
        on conflict do nothing returning push_update_deliveries.device_id
    )
    select t.id, t.device_token, t.app_language from targets t join reserved r on r.device_id = t.id;
end;
$$;

-- Only an explicit unregistered-token response may retire a device. A late
-- failure from a previous owner must not disable a newly registered account.
create function public.finish_app_update(p_version text, p_accepted uuid[], p_failed uuid[], p_expired uuid[])
returns void language sql set search_path = '' as $$
  with finished as (
    update public.push_update_deliveries r
       set status = case when r.device_id = any(p_accepted) then 'accepted' else 'failed' end
     where r.version = p_version and r.status = 'pending'
       and (r.device_id = any(p_accepted) or r.device_id = any(p_failed))
     returning r.device_id, r.status, r.consent_at, r.claimed_at
  )
  update public.push_devices d set enabled = false, updated_at = clock_timestamp()
    from finished f where f.device_id = d.id and f.status = 'failed' and d.id = any(p_expired)
      and d.update_consent_at = f.consent_at and d.updated_at <= f.claimed_at;
$$;

revoke all on function public.finish_app_update(text,uuid[],uuid[],uuid[]),
  public.reset_push_update_consent(), public.preview_app_update(text,text,text),
  public.app_update_counts(uuid), public.claim_app_update(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.finish_app_update(text,uuid[],uuid[],uuid[]),
  public.preview_app_update(text,text,text), public.app_update_counts(uuid),
  public.claim_app_update(uuid,text,text,text) to service_role;

commit;
