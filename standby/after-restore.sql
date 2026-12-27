-- What a restored backup needs before the standby may answer from it: a login
-- for PostgREST that can only ever be the public, and nothing it could not do
-- on the live database. The dump brings every grant and policy with it.

\set ON_ERROR_STOP on

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator; end if;
  if exists (select 1 from pg_auth_members where member = 'authenticator'::regrole and roleid <> 'anon'::regrole) then
    raise exception 'authenticator may be more than the public here';
  end if;
end $$;
alter role authenticator login noinherit nosuperuser nocreatedb nocreaterole password :'password';
grant anon to authenticator;

-- Row rules ask who is signed in; here the answer is always nobody.
grant usage on schema auth, extensions to anon, authenticated, service_role;
revoke all on all tables in schema auth from public, anon, authenticated;

-- Live allows 3 s. A small computer with a cold cache may need longer.
alter role anon set statement_timeout = '10s';
alter role authenticator set lock_timeout = '8s';

create schema if not exists standby;
create table standby.filled (backup_date date not null, filled_at timestamptz not null default now(), readings bigint);
