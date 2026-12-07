-- 1) A reviewer can attach a reference image to an approve / reject decision; the creator can see it.
--    It lives in its own table: a second foreign key from shot_versions to assets would make the app's
--    `shot_versions(assets(...))` queries ambiguous. (Primary key is version_id only, for the same reason.)
create table version_references (
  version_id uuid primary key references shot_versions(id) on delete cascade,
  asset_id uuid not null references assets(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index on version_references (asset_id);
alter table version_references enable row level security;
create policy admin_all on version_references for all
  using (auth_role() = 'admin') with check (auth_role() = 'admin');
create policy refs_approver_select on version_references for select using (auth_role() = 'approver');
create policy refs_creator_select on version_references for select
  using (auth_role() = 'creator' and exists (select 1 from shot_versions v where v.id = version_id and creator_owns_shot(v.shot_id)));

create or replace function can_see_asset(p_asset uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case auth_role()
    when 'admin'    then true
    when 'approver' then true
    when 'creator'  then exists (select 1 from shot_versions v
                                  where v.asset_id = p_asset and creator_owns_shot(v.shot_id))
                      or exists (select 1 from version_references r join shot_versions v on v.id = r.version_id
                                  where r.asset_id = p_asset and creator_owns_shot(v.shot_id))
    when 'pdp_uploader' then exists (select 1 from shot_versions v
                                  where v.asset_id = p_asset and output_sees_shot(v.shot_id))
    when 'performance'  then exists (select 1 from shot_versions v
                                  where v.asset_id = p_asset and output_sees_shot(v.shot_id))
    else false end
$$;

-- Decision and attachment in one transaction, so the creator never sees one without the other.
create or replace function decide_with_reference(
  p_version_id uuid, p_approve boolean, p_key text, p_file_name text, p_mime text, p_size bigint,
  p_destinations destination_enum[] default null, p_campaign text default null,
  p_reason reject_reason_enum default null, p_comment text default null
) returns void language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  perform require_role('approver');
  if p_key is null or not starts_with(p_key, 'feedback/' || auth.uid()::text || '/') then
    raise exception 'invalid reference image';
  end if;
  if p_approve then
    perform approve_shot(p_version_id, p_destinations, p_campaign);
  else
    perform review_shot(p_version_id, false, p_reason, p_comment);
  end if;
  insert into assets (provider, bucket, object_key, file_name, mime, size_bytes)
  values ('r2',
          coalesce((select x.bucket from shot_versions v join assets x on x.id = v.asset_id where v.id = p_version_id), 'creative-assets'),
          p_key, p_file_name, p_mime, p_size) returning id into a;
  insert into version_references (version_id, asset_id) values (p_version_id, a);
end $$;
grant execute on function decide_with_reference to authenticated;

-- 2) A creator can delete an upload of theirs that has not been reviewed yet. Returns the storage key so the
--    delete-upload function can remove the file (null if another record still uses it).
create or replace function delete_my_upload(p_version_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v shot_versions; s shots; k text;
begin
  perform require_role('creator');
  select * into v from shot_versions where id = p_version_id;
  if not found then raise exception 'that image is already deleted'; end if;
  select * into s from shots where id = v.shot_id for update;
  select * into v from shot_versions where id = p_version_id for update;
  if not found then raise exception 'that image is already deleted'; end if;
  if auth_role() <> 'admin' and s.creator_id is distinct from auth.uid() then
    raise exception 'this is not your shot';
  end if;
  if v.review_status <> 'pending' then
    raise exception 'the reviewer has already decided on this image, so it can''t be deleted';
  end if;

  -- keep any note written with the upload, just untie it from the deleted image
  update shot_comments set version_id = null, tag = null where version_id = v.id;
  delete from shot_versions where id = v.id;
  delete from assets where id = v.asset_id returning object_key into k;

  if s.status in ('submitted', 'in_review')
     and not exists (select 1 from shot_versions where shot_id = s.id and review_status = 'pending') then
    update shots set status = 'in_production' where id = s.id;
    perform log_transition('shot', s.id, s.status::text, 'in_production', auth.uid(), 'creator deleted v' || v.version_no);
  end if;
  -- current_version is left alone on purpose: version numbers (and file keys) are never reused

  if exists (select 1 from assets where object_key = k) then return null; end if;
  return k;
end $$;
grant execute on function delete_my_upload to authenticated;

-- reference images count towards a batch's storage too
create or replace view v_batch_storage with (security_invoker = true) as
select k.batch_id,
       coalesce(sum(a.size_bytes), 0)::bigint as bytes,
       count(a.id)::int as images
from skus k
join shots s on s.sku_id = k.id
join shot_versions v on v.shot_id = s.id
join (
  select id as version_id, asset_id from shot_versions
  union all
  select version_id, asset_id from version_references
) f on f.version_id = v.id
join assets a on a.id = f.asset_id
group by k.batch_id;
