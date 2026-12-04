-- Door clock logs (public/door, format "door-log" v1): exported from the jump-pilot's phone and uploaded per event.
-- Only an aid for the judge (Campeonato Argentino 5.7): nothing here scores or penalizes; the exit penalty stays a
-- judge decision (jumps.exit_pen). Same access as the jump files: staff reads, only the server writes.
create table public.door_logs (
  id                bigint generated always as identity primary key,
  event_id          text not null references public.events (id) on delete restrict,
  raw               text not null,                                   -- the JSON exactly as uploaded
  sha256            text not null check (sha256 ~ '^[0-9a-f]{64}$'), -- of raw (UTF-8)
  file_name         text not null default '',
  uploaded_by       uuid references auth.users (id) on delete set null,
  uploaded_by_name  text not null default '',
  uploaded_at       timestamptz not null default now(),
  unique (event_id, sha256)
);

alter table public.door_logs enable row level security;
create policy "staff reads door logs" on public.door_logs for select using ((select public.is_staff()));

-- Stores an uploaded log (the server already checked the role, the format and the hash) and writes the audit log.
create function public.add_door_log(p_event text, p_raw text, p_sha256 text, p_name text, p_text text, p_actor uuid, p_who text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare new_id bigint;
begin
  perform 1 from public.events where id = p_event for update;
  if not found then raise exception 'La jornada no existe (puede que la hayan borrado).'; end if;
  if exists (select 1 from public.door_logs where event_id = p_event and sha256 = p_sha256) then
    raise exception 'Este registro del reloj ya está cargado en la jornada.';
  end if;
  insert into public.door_logs (event_id, raw, sha256, file_name, uploaded_by, uploaded_by_name)
    values (p_event, p_raw, p_sha256, coalesce(p_name, ''), p_actor, coalesce(p_who, ''))
    returning id into new_id;
  insert into public.audit_log (event_id, actor, who, text, data)
    values (p_event, p_actor, coalesce(p_who, ''), p_text, jsonb_build_object('doorLog', new_id, 'sha256', p_sha256, 'file', p_name));
  return new_id;
end $$;

revoke execute on function public.add_door_log(text, text, text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.add_door_log(text, text, text, text, text, uuid, text) to service_role;
