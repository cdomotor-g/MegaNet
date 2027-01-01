-- 0143_team_address_privacy.sql — what a team owner sees of a member's addresses.
--
-- Forward-only, idempotent, no begin/commit — see db/README.md.
--
-- What it does: anyone but an administrator who adds a person to a team or to the
-- ALERT2 plan gets one answer when there is no approved account at the address;
-- an owner's roster shows the address they typed to add each person (kept in the
-- new team_member.added_address) and not the sign-in address or second
-- addresses, which stay with administrators. Members added before this show by
-- name only to an owner.
--
-- team_member_save(), team_roster() and a2plan_member_save() are 0100's as they
-- stood, with those changes. create or replace keeps their grants.

alter table meganet.team_member add column if not exists added_address text;

comment on column meganet.team_member.added_address is
  'The address the person was added by, as typed (0143). What a team owner sees in the roster; the sign-in address and second addresses are for administrators.';

create or replace function meganet.team_member_save(p_team_id uuid, p_email text, p_owner boolean default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin boolean := meganet.is_admin();
  v_owner boolean;
  v_id    uuid;
  v_was   boolean;
  v_stand text;
  v_mail  text := pg_catalog.btrim(coalesce(p_email, ''));
begin
  if not meganet.is_member() then
    raise exception 'sign in with an approved account to change a team'
      using errcode = '42501';
  end if;
  if not exists (select 1 from meganet.team t where t.id = p_team_id) then
    raise exception 'no such team' using errcode = 'P0002';
  end if;
  v_owner := p_team_id = any (meganet.my_teams(true));
  if not v_admin and not v_owner then
    raise exception 'only the team''s owners, or an administrator, change who is on it'
      using errcode = '42501';
  end if;
  if not v_admin and coalesce(p_owner, false) then
    raise exception 'only an administrator names a team''s owners' using errcode = '42501';
  end if;
  if v_mail = '' then
    raise exception 'whose address?' using errcode = '22023';
  end if;
  v_id := meganet.account_by_address(v_mail);
  -- Somebody who is not an administrator gets one answer for "no account" and
  -- "not approved" (0143).
  if not v_admin then
    if v_id is not null then v_stand := meganet.account_standing(v_id); end if;
    if v_id is null or v_stand is null or v_stand not in ('approved', 'automatic') then
      raise exception 'no approved account at % — they sign up once, an administrator approves it, then you add them', v_mail
        using errcode = 'P0002';
    end if;
  end if;
  v_id := meganet.account_by_address(v_mail);
  if v_id is null then
    raise exception 'nobody has a Flood-Net account as % — they sign up once, then you add them', v_mail
      using errcode = 'P0002';
  end if;
  v_stand := meganet.account_standing(v_id);
  if v_stand is null or v_stand not in ('approved', 'automatic') then
    raise exception '%''s account is not approved (%), so the team''s tasks would not open for them — an administrator approves it on the Admin tab first',
      v_mail, coalesce(v_stand, 'no account') using errcode = '22023';
  end if;

  select m.is_owner into v_was from meganet.team_member m where m.team_id = p_team_id and m.user_id = v_id;
  if found then
    if p_owner is not null and p_owner <> v_was then
      if not v_admin then
        raise exception 'only an administrator names a team''s owners' using errcode = '42501';
      end if;
      update meganet.team_member m set is_owner = p_owner where m.team_id = p_team_id and m.user_id = v_id;
    end if;
  else
    insert into meganet.team_member (team_id, user_id, is_owner, added_by, added_address)
    values (p_team_id, v_id, coalesce(p_owner, false), auth.uid(), v_mail);
  end if;
  return meganet.teams_read();
end;
$$;

create or replace function meganet.team_roster(p_team uuid, p_addresses boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id',       m.user_id,
           'who',      meganet.person_name(m.user_id),
           'email',    case when p_addresses then
                         case when meganet.is_admin() then coalesce(u.email, au.email) else m.added_address end end,
           'also',     case when p_addresses and meganet.is_admin() then
                         (select coalesce(pg_catalog.jsonb_agg(a.email order by a.added_at, a.email), '[]'::jsonb)
                            from meganet.account_address a where a.user_id = m.user_id) end,
           'owner',    m.is_owner,
           'you',      m.user_id = auth.uid(),
           'added_at', m.added_at,
           'added_by', meganet.person_name(m.added_by))
         order by m.is_owner desc, pg_catalog.lower(meganet.person_name(m.user_id))), '[]'::jsonb)
    from meganet.team_member m
    left join meganet.app_user u on u.id = m.user_id
    left join auth.users au on au.id = m.user_id
   where m.team_id = p_team;
$$;

create or replace function meganet.a2plan_member_save(p_email text, p_nominates boolean default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id    uuid;
  v_was   boolean;
  v_stand text;
begin
  if not meganet.is_a2plan_nominator() then
    raise exception 'only somebody the owner lets nominate may change who sees the plan' using errcode = '42501';
  end if;
  if p_email is null or pg_catalog.btrim(p_email) = '' then
    raise exception 'whose address?' using errcode = '22023';
  end if;
  v_id := meganet.account_by_address(p_email);
  -- One answer for "no account" and "not approved" unless an administrator asks (0143).
  if not meganet.is_admin() then
    if v_id is not null then v_stand := meganet.account_standing(v_id); end if;
    if v_id is null or v_stand is null or v_stand not in ('approved', 'automatic') then
      raise exception 'no approved account at % — they sign up once, an administrator approves it, then you add them', pg_catalog.btrim(p_email)
        using errcode = 'P0002';
    end if;
  end if;
  v_id := meganet.account_by_address(p_email);
  if v_id is null then
    raise exception 'nobody has an account as % — they sign up once, then you add them', pg_catalog.btrim(p_email)
      using errcode = 'P0002';
  end if;
  v_stand := meganet.account_standing(v_id);
  if v_stand is null or v_stand not in ('approved', 'automatic') then
    raise exception '%''s account is not approved (%), so the plan would not open for them — an administrator approves it on the Admin tab first',
      pg_catalog.btrim(p_email), coalesce(v_stand, 'no account') using errcode = '22023';
  end if;

  select m.nominates into v_was from meganet.a2plan_member m where m.user_id = v_id;
  if found then
    if p_nominates is not null and p_nominates <> v_was then
      if not p_nominates and not exists (select 1 from meganet.a2plan_member m
                                          where m.nominates and m.user_id <> v_id) then
        raise exception 'that is the only person who may nominate — let somebody else first' using errcode = '42501';
      end if;
      update meganet.a2plan_member set nominates = p_nominates where user_id = v_id;
    end if;
  else
    insert into meganet.a2plan_member (user_id, nominates, added_by)
    values (v_id, coalesce(p_nominates, false), auth.uid());
  end if;
  return meganet.a2plan_people();
end;
$$;

insert into meganet.app_meta (key, value) values ('schema_version', '143')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
