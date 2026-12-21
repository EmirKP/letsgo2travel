-- A scheduled send consumes its 15-minute preview. Only device ids and the
-- original grant timestamps survive. The delivery ledger is shared with manual sends.
begin;

create table public.push_update_schedules (
  id uuid primary key,
  actor text not null,
  admin_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('ios','android')),
  version text not null,
  send_at timestamptz not null,
  state text not null default 'queued' check (state in ('queued','running','done','cancelled','failed','expired')),
  started_at timestamptz
);
create unique index push_update_one_schedule on public.push_update_schedules(platform,version)
  where state in ('queued','running');
create index push_update_schedule_time on public.push_update_schedules(send_at);
create table public.push_update_schedule_targets (
  schedule_id uuid not null references public.push_update_schedules(id) on delete cascade,
  device_id uuid not null references public.push_devices(id) on delete cascade,
  consent_at timestamptz not null,
  primary key (schedule_id,device_id)
);
create index push_update_schedule_device on public.push_update_schedule_targets(device_id);
alter table public.push_update_schedules enable row level security;
alter table public.push_update_schedule_targets enable row level security;
revoke all on public.push_update_schedules, public.push_update_schedule_targets from public, anon, authenticated;
grant select, insert, delete on public.push_update_schedules, public.push_update_schedule_targets to service_role;
grant update (state,started_at) on public.push_update_schedules to service_role;

create function public.schedule_app_update(p_preview_id uuid, p_actor text, p_admin_id uuid,
  p_platform text, p_version text, p_send_at timestamptz)
returns uuid language plpgsql set search_path = '' as $$
begin
  perform 1 from public.push_update_previews p
    where p.id=p_preview_id and p.actor=p_actor and p.platform=p_platform and p.version=p_version
      and p.created_at > clock_timestamp() - interval '15 minutes' for update;
  if not found or p_send_at is null or p_send_at <= clock_timestamp()
    or p_send_at > clock_timestamp() + interval '7 days'
    or not exists (select 1 from public.profiles where id=p_admin_id and role='super_admin') then
    raise exception 'invalid_schedule';
  end if;
  insert into public.push_update_schedules(id,actor,admin_id,platform,version,send_at)
    values(p_preview_id,p_actor,p_admin_id,p_platform,p_version,p_send_at);
  insert into public.push_update_schedule_targets(schedule_id,device_id,consent_at)
    select preview_id,device_id,consent_at from public.pending_app_updates where preview_id=p_preview_id;
  if not found then raise exception 'empty_schedule'; end if;
  delete from public.push_update_previews where id=p_preview_id;
  return p_preview_id;
end;
$$;

-- Cancelling also blocks all subsequent batches of a running campaign.
create function public.cancel_app_update(p_id uuid, p_platform text, p_version text)
returns boolean language plpgsql set search_path = '' as $$
begin
  update public.push_update_schedules set state='cancelled'
    where id=p_id and platform=p_platform and version=p_version and state in ('queued','running');
  if not found then return false; end if;
  delete from public.push_update_schedule_targets where schedule_id=p_id;
  return true;
end;
$$;

-- Never resume abandoned work automatically. A new manual preview still
-- excludes every attempted installation, including unknown transport outcomes.
create function public.due_app_update()
returns table(id uuid,platform text,version text) language plpgsql set search_path = '' as $$
begin
  update public.push_update_schedules s set state='expired'
    where (s.state='queued' and s.send_at <= clock_timestamp() - interval '1 hour')
       or (s.state='running' and s.started_at <= clock_timestamp() - interval '2 minutes');
  delete from public.push_update_schedule_targets t using public.push_update_schedules s
    where s.id=t.schedule_id and s.state not in ('queued','running');
  delete from public.push_update_schedules s where s.send_at < clock_timestamp() - interval '1 day';
  return query select s.id,s.platform,s.version from public.push_update_schedules s
    where s.state='queued' and s.send_at <= clock_timestamp()
    order by s.started_at nulls first,s.send_at,s.id limit 1;
end;
$$;

-- Only this transition permits a batch. The cron lookup alone grants nothing.
create function public.claim_scheduled_app_update(p_id uuid,p_platform text,p_version text)
returns table(device_id uuid,device_token text,language text) language plpgsql set search_path = '' as $$
declare
  job public.push_update_schedules;
  batch uuid;
begin
  select * into job from public.push_update_schedules s
    where s.id=p_id and s.platform=p_platform and s.version=p_version and s.state='queued'
      and s.send_at <= clock_timestamp() and s.send_at > clock_timestamp() - interval '1 hour'
    for update skip locked;
  if not found then raise exception 'no_due_schedule'; end if;
  if not exists(select 1 from public.profiles where id=job.admin_id and role='super_admin') then
    perform public.cancel_app_update(job.id,job.platform,job.version);
    return;
  end if;
  update public.push_update_schedules set state='running', started_at=clock_timestamp() where id=job.id;
  -- Reuse the exact manual claim for the final locked consent/version checks,
  -- unique receipt and language. This short-lived preview is never exposed.
  insert into public.push_update_previews(actor,platform,version)
    values(job.actor,job.platform,job.version) returning id into batch;
  insert into public.push_update_targets(preview_id,device_id,consent_at)
    select batch,d.id,t.consent_at from public.push_update_schedule_targets t
    join public.push_devices d on d.id=t.device_id and d.update_consent_at=t.consent_at
    where t.schedule_id=job.id and d.enabled and d.update_consent_version=1 and d.platform=job.platform
      and string_to_array(d.app_version,'.')::int[] < string_to_array(job.version,'.')::int[]
      and not exists (select 1 from public.push_update_deliveries r
                      where r.device_id=d.id and r.version=job.version)
    order by d.id limit 10 for update of d;
  return query select * from public.claim_app_update(batch,job.actor,job.platform,job.version);
  delete from public.push_update_previews where id=batch;
end;
$$;

create function public.finish_scheduled_app_update(p_id uuid,p_state text)
returns void language plpgsql set search_path = '' as $$
begin
  if p_state is null or p_state not in ('queued','done','failed','unavailable') then raise exception 'invalid_state'; end if;
  -- A late provider response must not overturn a cancellation or expiration.
  if p_state='unavailable' then
    update public.push_update_schedules set state='failed' where id=p_id and state='queued';
  else
    update public.push_update_schedules set state=p_state where id=p_id and state='running';
  end if;
  if found and p_state <> 'queued' then
    delete from public.push_update_schedule_targets where schedule_id=p_id;
  end if;
end;
$$;

revoke all on function public.schedule_app_update(uuid,text,uuid,text,text,timestamptz),
  public.cancel_app_update(uuid,text,text), public.due_app_update(),
  public.claim_scheduled_app_update(uuid,text,text), public.finish_scheduled_app_update(uuid,text)
  from public,anon,authenticated;
grant execute on function public.schedule_app_update(uuid,text,uuid,text,text,timestamptz),
  public.cancel_app_update(uuid,text,text), public.due_app_update(),
  public.claim_scheduled_app_update(uuid,text,text), public.finish_scheduled_app_update(uuid,text)
  to service_role;
commit;
