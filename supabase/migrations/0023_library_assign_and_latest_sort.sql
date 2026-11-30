-- 1) When each shot last received an image, so the Library can list newest uploads first.
alter table shots add column if not exists last_upload_at timestamptz;

update shots s set last_upload_at = v.latest
  from (select shot_id, max(uploaded_at) as latest from shot_versions group by shot_id) v
 where v.shot_id = s.id;

create index if not exists shots_last_upload_idx on shots (last_upload_at desc);

create or replace function shots_touch_last_upload() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update shots set last_upload_at = greatest(coalesce(last_upload_at, new.uploaded_at), new.uploaded_at)
   where id = new.shot_id;
  return new;
end $$;

drop trigger if exists shot_versions_touch_shot on shot_versions;
create trigger shot_versions_touch_shot after insert on shot_versions
  for each row execute function shots_touch_last_upload();

-- 2) Admin only: send an approved (or already completed) shot to one more destination.
--    PDP goes out at once; Performance waits on the Routing page, as it does after review.
create or replace function admin_add_routing(p_shot_id uuid, p_destination destination_enum, p_campaign text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s shots; rid uuid; pdp boolean := p_destination = 'pdp';
begin
  perform require_role('admin');
  select * into s from shots where id = p_shot_id for update;
  if not found or s.status not in ('approved', 'done') then raise exception 'only an approved shot can be assigned'; end if;
  if p_destination = 'performance' and coalesce(trim(p_campaign), '') = '' then
    raise exception 'campaign name is required for performance';
  end if;

  insert into routings (shot_id, destination, campaign_name, routed_by, released, released_by, released_at)
  values (p_shot_id, p_destination, case when not pdp then trim(p_campaign) end, auth.uid(),
          pdp, case when pdp then auth.uid() end, case when pdp then now() end)
  on conflict (shot_id, destination) do nothing
  returning id into rid;
  if rid is null then raise exception 'this shot is already assigned there'; end if;
  perform log_transition('routing', rid, null, case when pdp then 'pending' else 'planned' end, auth.uid(), p_destination::text);

  -- a finished shot has open work again until the new destination marks it done
  if s.status = 'done' then
    update shots set status = 'approved' where id = s.id;
    perform log_transition('shot', s.id, 'done', 'approved', auth.uid(), 'added ' || p_destination::text);
  end if;
end $$;

grant execute on function admin_add_routing to authenticated;
