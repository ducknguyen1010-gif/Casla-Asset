begin;

create table if not exists public.access_policy (
  id smallint primary key check (id = 1),
  revision bigint not null check (revision >= 0),
  policy jsonb not null check (
    (jsonb_typeof(policy->'groups') = 'object' and jsonb_typeof(policy->'users') = 'object'
      and jsonb_typeof(policy->'since') = 'number') is true
  )
);
alter table public.access_policy enable row level security;
revoke all on public.access_policy from public, anon, authenticated;
grant select, update on public.access_policy to service_role;

-- Bootstrap once. An invalid legacy snapshot must abort the migration.
insert into public.access_policy(id, revision, policy)
select 1, coalesce(a.id, 0),
  case when a.id is not null then a.detail->'policy'
  else jsonb_build_object(
    'since', floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
    'users', '{}'::jsonb,
    'groups', '{
      "staff":["view","count"],
      "specialist":["view","count","create","update","print"],
      "manager":["view","create","update","archive","print","export","count"],
      "legacy":["view","create","update","archive","print","export","count"]
    }'::jsonb)
  end
from (select 1) seed
left join (select id, detail from public.audit_log where action = 'access.update' order by id desc limit 1) a on true
where not exists (select 1 from public.access_policy where id = 1)
on conflict (id) do nothing;

create or replace function public.save_access_policy(
  expected_revision bigint, next_policy jsonb, actor uuid, event_detail jsonb
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.access_policy set policy = next_policy, revision = revision + 1
    where id = 1 and revision = expected_revision;
  if not found then return false; end if;
  insert into public.audit_log(actor_user_id, action, target_type, target_id, detail, created_at)
  values (actor, 'access.update', 'permissions', expected_revision::text,
    event_detail - 'policy', floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
  return true;
end;
$$;
revoke all on function public.save_access_policy(bigint,jsonb,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.save_access_policy(bigint,jsonb,uuid,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
select revision, (select count(*) from jsonb_object_keys(policy->'users')) as assigned_users from public.access_policy where id = 1;
