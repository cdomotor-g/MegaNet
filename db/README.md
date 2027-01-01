# db/

The Flood-Net datastore's schema, as plain SQL.

Postgres, hosted on Supabase. Why that and not something else is in
[`docs/datastore-decision.md`](../docs/datastore-decision.md) — read it before
proposing a change, not after.

Everything the database is, is in `migrations/`. There is no ORM, no migration
framework and no `npm`: this repo has no build step and would gain nothing from
one. A migration is a numbered `.sql` file that a human can read, and apply with
`psql`, without installing anything first.

## Applying

The connection string is in the Supabase dashboard under **Project Settings →
Database → Connection string**. It contains the database password, so it lives in
your shell, never in this repo:

```sh
export MEGANET_DB_URL='postgresql://postgres.<ref>:<password>@<host>:5432/postgres'

psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
     -f db/migrations/0001_init.sql
```

`--single-transaction` is the point of that invocation: a migration either lands
whole or not at all. The files themselves carry no `begin`/`commit` so they also
work under tooling that has already opened a transaction of its own.

Applying in order, from nothing, gets you the current schema:

```sh
for f in db/migrations/*.sql; do
  psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction -f "$f" || break
done
```

Every migration is written to be idempotent, so re-running one that has already
landed is a no-op rather than an error. Pasting the file into the dashboard's SQL
editor works too, and is the path of least resistance for a one-off — but the
file in this repo stays the source of truth either way.

**From GitHub, the usual way now.** `.github/workflows/db-migrate.yml` applies
whatever is pending — every file numbered above `meganet.app_meta`'s
`schema_version`, in order, each in one transaction, stopping at the first that
fails or does not set its own number (`tools/ci/apply-pending-migrations.sh`).
Start it from **Actions → db-migrate → Run workflow** (tick *dry run* to see the
list first), or from an agent session with `gh workflow run db-migrate.yml
--ref main` (the `--ref` keeps gh off GraphQL, which a cloud session's proxy
refuses). It never runs on a push. It needs one repository Actions secret,
**`SUPABASE_DB_URL`**, and fails without it:
Supabase → the project → **Connect** → **Session pooler** → the URI, with the
database password in it. The session pooler, because GitHub's runners have no
IPv6 for the direct connection and the transaction pooler cannot hold a
migration's transaction together.

Why: an agent session's Supabase connector asks a person to confirm any
statement that drops or deletes — it reads the text, so even `drop constraint
if exists` or the word inside a function body — and in a session where nobody
can see that prompt it cancels the statement. Every migration has such text, so
none could go in that way. An agent does not route around that check (by
having the database fetch the file itself, say); it runs this workflow.

## Rules

These are short because they are absolute. Each one exists because the failure it
prevents is expensive and quiet.

**No table without RLS, in the same file.** Every `create table` is followed by
`alter table … enable row level security` and an explicit policy, in the same
migration. The anon key is committed in `app.js` and published to GitHub Pages;
it identifies the project and authorises nothing. A table with RLS off, reachable
with that key, is the whole database on the open internet. *No migration merges
that creates a table without enabling RLS in the same file.*

Note that Supabase's own `public.rls_auto_enable` event trigger — which enables
RLS automatically on new tables — only covers the `public` schema. Ours is
`meganet`. Nothing catches this for us.

**Grants are as narrow as the app needs, and named per table.** RLS decides which
*rows* a role sees; grants decide whether it can see the table at all. There is
deliberately no `alter default privileges` for the `meganet` schema, because a
blanket default hands `anon` the *next* table the moment it is created — exactly
the accident the rule above exists to prevent.

**A function that writes has its EXECUTE revoked from `public`, in the same
file.** Postgres grants EXECUTE on every new function to `PUBLIC` by default,
which is the same shape of quiet, expensive mistake as a table created without
RLS — and there is no event trigger watching for this one either. Any function
that changes data is followed by `revoke all on function … from public` and an
explicit grant to the roles that should have it.

**Forward-only.** Once a migration has been applied anywhere it is never edited,
only followed by the next number. (One exception, wording only: `0137` gave the
workshop base station a plain name and a rough position, and the older files that
spelt out its former name and id were reworded to match, so a database built from
zero has the new ones from the start.) There are no down migrations: undoing something
is a new numbered file that says what it undoes.

**One exception to "everything lives in `meganet`", and it is load-bearing.**
`0005_auth.sql` puts two triggers on `auth.users`, a table Supabase owns. That is
the only way to catch a signup, because `POST /auth/v1/otp` never touches the
Data API and so nothing inside our own schema is downstream of it. Two things
follow, and both bite quietly:

- **A trigger that errors blocks every signup, including from the dashboard.**
  `meganet.auth_user_gate()` raises on purpose for an unlisted address; if it ever
  raises for an *unintended* reason — the `meganet` schema missing, a botched
  half-apply — nobody can be created at all. The recovery is to drop the trigger
  (`drop trigger meganet_auth_user_gate on auth.users;`), fix the cause, and
  re-apply 0005.
- **Supabase upgrades own that table.** A future change to `auth.users` can drop
  or break these triggers without warning. If sign-in silently starts letting
  anyone in, check that both triggers still exist before looking anywhere else:

  ```sql
  select tgname from pg_trigger
   where tgrelid = 'auth.users'::regclass and not tgisinternal;
  ```

**The schema version is part of the migration.** Every migration ends by writing
its own number into `meganet.app_meta`:

```sql
insert into meganet.app_meta (key, value)
values ('schema_version', '2')
on conflict (key) do update set value = excluded.value;
```

and bumps `DB_SCHEMA_VERSION` in `app.js` in the same commit. The app compares the
two on connect and says "database is v1, this app expects v2" rather than
half-working against a shape it does not understand.

**That number is not proof the chain ran, and on 2026-09-11 it was not.** The
production database read `schema_version` 28 against an app expecting 28 — a
clean match, reported as connected — while `0005_auth.sql` had never been
applied to it. Nothing caught it: 0005 is the one file nothing later depends on
(`0007` names `app_user` only in a comment), and `auth.js` swallows a missing
`whoami()` on purpose. So the app ran for a month with no signup gate, meaning
any address could have become a user. Writes were never at risk —
`meganet.is_editor()` is 0004's and was in place — but the layer that stops a
stranger holding a session at all was simply absent.

Two things follow, and the second is a trap:

- **A version match means the highest migration that *wrote its number* ran.**
  It says nothing about the ones before it. To actually check, ask for the
  objects — `\df meganet.*`, or the trigger query above — rather than the number.
- **A skipped migration cannot be applied late as written**, because that final
  statement is an unconditional `do update`: running `0005` today would set
  `schema_version` from 28 back to 5 and make the app report a mismatch against
  a database that is now *more* correct, not less. Every migration in this
  directory ends this way, so this applies to all of them. Apply the file minus
  its last statement, which is what was done for 0005.

  Making late application safe is a one-line change to the pattern, worth doing
  the next time these are touched:

  ```sql
  on conflict (key) do update set value = excluded.value
    where meganet.app_meta.value::int < excluded.value::int;
  ```

**Exposed schemas live here, not in the dashboard.** `meganet` is not exposed to
the Data API by default; `0001_init.sql` adds it by setting `pgrst.db_schemas` on
the `authenticator` role. Doing it that way takes the list out of the dashboard's
hands — **Settings → Data API → Exposed schemas** stops managing it — which is the
trade we want: one more thing that lives in a migration instead of in a text box
somebody has to remember to edit. A future schema gets added the same way. If you
ever drop a schema, remove it from that list *first*, or PostgREST fails to build
its cache at all (`PGRST002`).

## What is in there now

| Object | What it is |
| --- | --- |
| `meganet` | The schema. Everything Flood-Net owns lives here, not in `public`. |
| `meganet.touch_updated_at()` | `BEFORE UPDATE` trigger function stamping `updated_at`. Every table with that column hangs it off this one. |
| `meganet.app_meta` | Key/value facts about the database itself. `schema_version` is the number of the highest migration that *wrote it* — which is not the same as the highest applied, and not proof the ones below it ran; see above. Readable by anyone, writable by no one holding the anon key. |
| `meganet.station` | One row per station, 3,174 of them. `id` is the `stations.json` slug — also the app's `selectedId`, and in URLs. `station_number` is the bureau (BoM/CBM) number, unique among the 3,156 that have one and the identity a station publishes under over MQTT (`0020`). `deleted_at` is the soft delete: null means live. `inspection_config_key` (`0013`, #147) names which of the six inspection sheets the site's telemetry answers to — FK into `meganet.inspection_config`, null until somebody who knows the site says; deliberately not backfilled, because a wrong pre-selected form is worse than being asked. |
| `meganet.sensor` | 8,815 rows. Natural key `(station_id, sensor_id, type)`: one SSR carries several measurements. Indexed on `alert_id`, which is what the search box matches. `type` is free text. Two types came with the unlisted pump loggers (`0138`): **Pumped Volume**, a running count that wraps at 2048 with no unit known, and **Unknown**, an address whose logger is known and whose measurement is not. |
| `meganet.council_sensor` | Brisbane City Council's own list of its telemetry sensors (`0135`), as its open data publishes them ("Telemetry sensors - rainfall and stream heights - metadata", data.brisbane.qld.gov.au): one row a sensor, keyed `(council, sensor_id)`, with its ALERT ID, the Council's location ID, name, type, unit and position, and `station_id`, the register station it is. 98 rows, read 23 Dec 2026. **Public to read** (it is the Council's open data); written only by migrations, and stamped like every public row (`0136`). Not part of the stations document. |
| `meganet.repeater` | Repeater detail for the 88 stations carrying the role. One-to-one with `station`. |
| `meganet.pass_range` | The ALERT ranges a repeater passes or excludes, as rows with an `int4range` and a GiST index — so "which repeaters cover address N" is a lookup, not 88 × 10 ranges walked in JavaScript. |
| `meganet.radio_network`, `meganet.catchment`, `meganet.hub`, `meganet.rm_system` | The reference vocabularies from the top of `stations.json`. `catchment` carries the 77 Queensland drainage basins and, since `0027`, each one's drainage division. `hub` is the Bureau's eight field maintenance regions — the boundaries themselves are `data/bom-hubs.geojson`, not a column here. `rm_system`'s receiver threshold, which every fade margin is measured from, is −110 dBm on the field station systems since `0103` (the owner's call; it was −117.001 dBm, as the Radio Mobile file came). There are three since `0105`: Field Station 1W, 5W and 25W — the 25 W one fills slot 3, which was an empty placeholder ("System 3"). |
| `meganet.doc_meta` | The document's `meta` header. Exactly one row, enforced. |
| `meganet.sls_row`, `meganet.sls_doc` | The Service Level Specifications' six station schedules, as written — Queensland's, and since `0038` the one for New South Wales and the ACT — and which edition of each they came from. |
| `meganet.sls_location` | View: one row per (document, bureau number), a document's six schedules merged and joined to the station. See **What the SLS says**, below. |
| `meganet.bureau_key(text)` | A bureau number with its leading zeros gone. The SLS pads to six digits and `station_number` does not; this is what makes them join. |
| `meganet.station.hub_id`, `meganet.station.catchment_ids` | Which hub maintains a station and which basin it is in — both point-in-polygon against real WGS84 boundaries by `tools/build_geo_layers.py`, not typed and not derived from the affine-fitted basin SVG. See **Where a station is**, below. |
| `meganet.station_json` | View: one row per *live* station — its id, its `ord`, its `updated_at`, and its `stations.json` fragment. Deleted stations are filtered out here, which is what makes the soft delete work everywhere at once. |
| `meganet.stations_json` | View: the whole `stations.json` document, rebuilt — the reference lists plus an aggregate of the view above. `security_invoker`, so RLS on the base tables applies. |
| `meganet.stations_doc()` | The same document as a `stable` function, so `GET /rest/v1/rpc/stations_doc` returns it as the response body rather than wrapped in `{"doc": …}`. This is what the app calls. Since `0069` it returns the kept copy below rather than building the document, except inside a transaction that has changed the stations and not committed. |
| `meganet.stations_doc_cache`, `meganet.stations_doc_change` | **The document, kept** (`0069`): one row holding `stations_json` as of the last committed change, and a row for each transaction that has changed what it reads and not yet committed. Read-all (`stations_doc()` reads them as the caller); written only by the functions below. See **The document is kept**, below. |
| `meganet.stations_doc_refresh()`, `meganet.stations_doc_watch()`, `meganet.stations_doc_reads()` | Build the kept copy now; put its trigger on every table the document reads (found in `pg_depend`, not listed) and build it; and those tables. Not `anon`'s or `authenticated`'s; `service_role` may refresh. |
| `meganet.load_stations_doc(jsonb)` | The reverse: makes the tables match a document. Idempotent. `EXECUTE` revoked from `public`. |
| `meganet.load_stations_from_url(text)` | Fetches `stations.json` over HTTP and hands it to the above. Defaults to the copy on `main`. Needs the `http` extension; says so plainly if it is missing. |
| `meganet.save_station(jsonb, timestamptz)` | The write path. One station and everything hanging off it, in one transaction. Refuses a stale write. Returns the saved fragment and its new `updated_at`. |
| `meganet.delete_station(text, timestamptz)` | Soft delete: stamps `deleted_at`, keeps every row. |
| `meganet.restore_station(text, timestamptz)` | The soft delete undone (`0056`): editors, the stamp the list was read with or `PT409`, `deleted_at` cleared and the station then saved through `save_station()`, so a restore is refused wherever a save would be — a station number or ALERT2 address another station holds now is named in the sentence. The Admin tab's **Deleted stations**. |
| `meganet.station_change`, `meganet.station_change_log()` | The station history (`0056`): a row per station per statement that changed it — `created`, `edited`, `deleted`, `restored`, or `removed` by a sync — with when, who, and only the fields that moved, `before` and `after`, by column name. Written by three statement-level triggers on `meganet.station`, so every way in is covered, the loaders included, and a write that changes nothing writes nothing. **Editors only** (RLS); not `anon`, and not in the agent API. See **Station history**, below. |
| `meganet.editor_allow` | Who may write — an email, or a domain with its at-sign. No policy and no grant to any role a browser can reach; readable only through the function below. |
| `meganet.is_editor()`, `meganet.email_allowed(text)`, `meganet.actor()` | The gate, the list lookup behind it, and who a write gets attributed to. |
| `meganet.app_user` | One row per account, provisioned by trigger from `auth.users`. Carries a `role` column that nothing reads yet, and since `0062` a `status` — an administrator's decision: `pending`, `approved` or `declined` — with who decided and when, and when the administrators and the person were emailed about it. You can select your own row and nobody else's. |
| `meganet.is_member()` | Whether the caller is an approved account (`0062`): its address confirmed, not declined or banned, and approved by an administrator or by the allowlist (a Bureau address is approved as soon as it is confirmed). Every editor is a member. What the field photos are read through, in RLS and in the Worker's photo route. |
| `meganet.signup_open()`, `meganet.signup_check(text)`, `meganet.admin_set_signup(boolean)` | Who may create an account (`0062`): `app_meta` `signup` is `open` (anybody — the default) or `allowlist` (0005's rule). `signup_check` tells the Create account form, anonymously, whether an address will be approved on its own; the Admin tab sets the switch. |
| `meganet.admin_user_decide(uuid, text, boolean, text)` | An administrator's decision about one account (`0062`): `approve` (with `p_make_editor`, also onto the allowlist as an editor), `decline` (and banned in `auth.users`, so it cannot sign in or refresh, and `editor_email()` stops answering for it at once), or `reset`. Refuses declining yourself or the last administrator. |
| `meganet.send_account_mail()` | Emails the administrators one list of the confirmed accounts waiting, and each person an administrator approved (`0062`), each at `mail_address()` — the second address they chose, else the one they sign in with (`0100`) — through Resend's HTTP API with the Vault secret `resend_api_key` — and does nothing until that secret exists. pg_cron, every five minutes (`meganet-account-mail`). Owner and service key only. See `docs/accounts.md`. |
| `meganet.account_address` | An account's other addresses (`0100`): each confirmed — it arrived as a confirmed account of its own and was folded in by `account_merge()` — and whether Flood-Net's emails go to it (`mail_here`, one an account at most). Never an address anybody signs in with: the gate refuses an account for one. **Private: RLS on, no policy, no browser grant**; read through `whoami()` (`addresses`, `mail_to`), `admin_users()` and a team's roster (`also`, to the people who see addresses). |
| `meganet.account_merge(uuid, uuid, boolean)`, `meganet.admin_address_remove(text)`, `meganet.my_mail_to(text)` | One person, one account (`0100`). `account_merge(keep, retire, mail_here)` — administrators, or the owner from the SQL editor (the Admin tab's **Same person…**): the retired account's teams (owning where it owned), the tasks it made and notes it wrote, the ALERT2 plan's list, its scenarios, fade margins, devices, visits and — where the kept one has none — its views move over; the kept account gets the higher role, approval, and an allowlist entry for its own address where the other's was allowlisted; the retired sign-in is deleted and its confirmed address becomes the kept account's second address (where mail goes, with `mail_here`). Refuses yourself, an unconfirmed or declined account, and — `23503`, nothing changed — any table with a foreign key to `auth.users` that it does not know still pointing at the account. Attribution written as text (`updated_by` and the like) is history and stays as it was. `admin_address_remove` frees a second address (administrators); `my_mail_to` is the person choosing which of their addresses the emails go to (null for the one they sign in with). Internals, granted to nobody: `account_by_address(text)` (the account an address belongs to, sign-in first — what `team_member_save()` and `a2plan_member_save()` now ask), `mail_address(uuid)` (where an account's mail goes — what `send_account_mail()` writes to, and #216's alerts are to; the service key may call it) and `account_addresses(uuid)`. `tools/check_account_merge.sql` holds all of it. |
| `meganet.user_pref`, `meganet.my_prefs()`, `meganet.save_my_views(jsonb)` | One row per account (`0062`): its left-bar views (`nav-views.js`), read back through `my_prefs()` and written through `save_my_views()`, which checks their shape — at most 24 views of 30 groups of 80 tabs, 32 KB in all. Your own row and nobody else's; no browser role writes the table directly. |
| `meganet.admin_users()`, `admin_user_save(uuid, text, text)`, `admin_user_delete(uuid, boolean)`, `admin_allowlist()`, `admin_allow_save(text, text, text)`, `admin_allow_remove(text)` | The Admin tab's user management (`0042`). **Administrators only** (`meganet.is_admin()`); refuse demoting or deleting yourself, removing the last administrator, and removing the only allowlist entry that lets you in. `editor_allow.initial_role` is the role a first sign-in is provisioned with. `whoami()` also answers `is_admin`. `admin_users()`'s `visits_30d` is on how many of the last 30 days the account was used — days, not browsers, since `0099`. |
| `meganet.app_visit`, `meganet.log_visit(uuid, text, text)` | The visit log (`0043`): one row per browser per day — a random browser-held id, hits, tabs, device, signed in or not, and the user id only when signed in. `log_visit` is callable by `anon` and bounded (slug tabs, 40 a row, 5,000 visitors a day, 400 days kept); the table has RLS on and no grant. |
| `meganet.admin_dashboard()` | The Admin tab's dashboard (`0043`): database size and health, every schema's and table's size and rows, storage buckets, sessions, visits, and `pg_stat_statements` calls by role. **Administrators only.** |
| `meganet.admin_ops()` | The Admin tab's *Behind the scenes* (`0109`): the last packet heard and reading stored, receptions in the last 24 rolled-up hours and a day for 30 days, each base station's state with its receivers, what waits on an administrator (token requests, open health findings, failing notification devices), each pg_cron job's runs and last failure in 7 days, and growth measured against `db_size_day`. Reads rollups and indexes only — never `reception` by `received_at`, which has no index. **Administrators only.** |
| `meganet.db_size_day`, `meganet.snapshot_db_size()` | The database's size once a UTC day, and every table of 1 MB or more (`0109`), written by pg_cron `meganet-size-snapshot` at 15:41 UTC; 400 days kept. RLS on, no policy and no grant: read through `admin_ops()`. |
| `meganet.auth_user_gate()` | `BEFORE INSERT` on `auth.users`: refuses an account with no address, an address that is already another account's second address (`0100`), and — while sign-up is allowlist-only (`0062`, `app_meta` `signup`) — an address that is not on `editor_allow`. Open (the default), anybody may become an account; what it may *do* is `is_member()`'s and `is_editor()`'s to say. |
| `meganet.auth_user_sync()` | `AFTER INSERT/UPDATE` on `auth.users`: keeps `app_user` in step. Never writes `role`. |
| `meganet.email_may_sign_in(text)` | Yes/no for one address, callable anonymously so the sign-in panel can refuse before emailing: yes for anybody while sign-up is open (`0062`), else whether the allowlist lets it in. Deliberately an oracle — see `docs/access.md`. |
| `meganet.whoami()` | Identity and write permission as the database sees them — and since `0062` membership, the account's standing (`unconfirmed`, `pending`, `approved`, `automatic`, `declined`), its display name, whether sign-up is open, and to an administrator how many accounts are waiting; since `0076` the ALERT2 plan's list (`a2plan`, `a2plan_nominates`), and since `0095` teams and tasks (`tasks` — the Tasks tab is for them: an administrator, somebody on a team, or the maker of a task — `hands_out`, `team_owner`, `teams`). What the app shows in the header, the sign-in panel and the Data source panel, and what the nav lists restricted tabs by. |
| `meganet.reading` | Every field-station reading. `addr` is the identity and the primary key is the deduplication — see **Telemetry**, below. `ingest_token_id` names the ingest point it came in through, or is null for a backfill or a manual edit. `freq_mhz`, `rssi_dbm`, `level_dbfs` and `snr_db` (`0050`) say on what frequency, and how strongly, the kept copy was heard — null when the adapter did not say. |
| `meganet.reading_raw` | One row per `ingest()` call, holding the payload exactly as submitted. Ages out in 30 days. **The one table `anon` cannot read.** Its statistics come from a 3,000-row sample (`0107`: every column at statistics target 10), so an automatic ANALYZE reads about 23 MB instead of the whole table; a column added later should be set to 10 too. |
| `meganet.reading_hourly`, `meganet.reading_daily` | The rollups, kept forever. Sums rather than means, so a day re-aggregates from its hours exactly — and goes on being right after the readings are gone. `roll_up()` finds each touched hour and day as a range on the primary keys (`0087`). |
| `meganet.reading_ts_idx` | **Readings in time order** (`0087`): `(reading_ts, addr, value_raw)`, the order `health.js` and `tools/health/report.mjs` page a window in, so a page comes from the index instead of a sort written to disk. Added when Supabase warned the project was using up its Disk IO Budget; `0087` says what each change saved. |
| `meganet.reading_received_idx` | **Readings in arrival order** (`0106`): `(received_at, addr, reading_ts, value_raw)`, the order `tools/health/report.mjs` reads what arrived since its base in and `map-latency.js`'s live feed polls in, so a page comes from the index instead of a lossy BRIN scan and a sort. Added after Supabase's second Disk IO Budget warning (2026-11-08), when that read was running past its 3 s limit every fifteen minutes. |
| `meganet.reading_latest` | View (`0057`): one row per address, its newest reading in `meganet.reading` — the latest `reading_ts`, and of two at one instant the later received. Walks the primary key, so it costs the number of addresses rather than of readings. **Public**, like the readings under it: it is what the agent API's `GET /api/v1/readings/latest` reads. `security_invoker`. See **Telemetry**, below. |
| `meganet.ingest_source`, `meganet.protocol`, `meganet.quality`, `meganet.unit` | The four vocabularies a reading is validated against. A new transport or protocol is an `insert` here, not a migration. |
| `meganet.ingest(jsonb)` | The one way in. A batch, validated per row, deduplicated, partially accepted. `EXECUTE` revoked from `public` and never granted to `anon`. |
| `meganet.resolve_station(int, text)` | Which station is this address, when exactly one answer exists? Null otherwise. |
| `meganet.resolve_readings(int)` | The backfill: fill `station_id` on readings whose address has since become unambiguous. |
| `meganet.roll_up(timestamptz)` | Rebuild the rollups for every bucket touched since the watermark. Idempotent. |
| `meganet.retain(int)` | Roll up, then age out — since `0073` only days archived and rolled up at their count (see `archive_day`, below). The one retention job; pg_cron daily, `meganet-retain`. |
| `meganet.as_ts()`, `meganet.as_num()`, `meganet.code_for()` | `ingest()`'s validators, split out so "be liberal in what you accept" is written once and a bad field produces a sentence rather than a cast error. |
| `meganet.as_num_within(jsonb, numeric, numeric)` | Their lenient sibling (`0050`): a number between two bounds, else null, never an error — for a reading's frequency and signal, which the reading stands without. |
| `meganet.ingest_token` | One row per **ingest point** — a base station, a gateway, the MQTT bridge — not per field station: an ingest point writes for every station it can hear (`0012`). Only `token_hash` is stored. RLS on, no policy — reachable with the service key or a direct connection, same trade as `editor_allow`. |
| `meganet.create_ingest_token(text, text, int, int)` | Mints a token for one ingest point and returns it once. Its second argument is `p_host_station_id` — where the ingest point *lives*, not what it may write. `EXECUTE` revoked from `public`, granted only to `service_role`. |
| `meganet.current_ingest_token_id()` | The ingest point this request proved it is, from a transaction-local setting `ingest_http()` publishes. Backs the `ingest_token_id` default on `reading` and `reading_raw`, which is why it is granted widely: it reads one setting belonging to the caller's own request and nothing else. |
| `meganet.ingest_http(jsonb)` | The HTTP endpoint — `POST /rest/v1/rpc/ingest_http`. Checks `X-Ingest-Token`, names the ingest point for the transaction, hands the batch to `ingest()`, then records which stations the batch proves are still transmitting. The only function `anon` is granted here. |
| `meganet.station_status` | What the last thing to speak for each station said about it: an MQTT retained status or LWT from the bridge (#B6), or the arrival of a batch through an ingest point (`0012`). Keyed by the topic segment where MQTT named one, and by station id or address otherwise. |
| `meganet.station_health` | View: `station_status` plus the minutes since each station last spoke and last sent a reading. Applies no staleness threshold — the caller picks, per station. `security_invoker`. |
| `meganet.bridge_health` | One row per running MQTT bridge. Exists so "no readings since Tuesday" can be told apart from "the relay died on Tuesday". |
| `meganet.ingest_point_report`, `meganet.ingest_point_latest` | What each receiver behind an ingest token says about itself (`0045`) — the Serial Monitor's Quansheng, ERT-A2 and RTL-SDR cards posting as base stations: name, kind, device detail, and a location with how it was got (`gps`, `browser`, `manual`, `station`, `heard`, `none`). **Only a `gps` location may be stored as exact** — a constraint, not a convention. A change is a new row; a repeat moves `last_seen_at`. The receiver's readings carry `path = 'serial-monitor/' \|\| point_id`. **Editors only, never `anon`**: a laptop's location can be somebody's house. The view is `security_invoker`. See `docs/ingest-serial-monitor.md`. |
| `meganet.base_station_name` | **Base stations by name, for anybody** (`0115`): one row a receiver — `name` (its ingest token's label on the receiver's newest report: "Test Bench"), `receiver` (as a reading's path names it without the stick and frequency: `serial-monitor/rpi-83071968`), `station_id` (the register station it stands at, where on file) and `last_seen_at`. One base station can be several rows — a Pi that was replaced keeps its readings. **Public**, by the owner's decision of 11 November 2026: a reading's path is public already, and this puts the name beside the code. Deliberately not `security_invoker`; the migration refuses any other column. No position, no hardware detail, no token id — those stay `ingest_point_report`'s, for editors. Read by the agent API (`/base-stations`, `base_station` on readings, `receiver=` by name) and by `SensorValues.loadBases()` for Field Data's *Heard by* and the Message Log. `station_id` is the station the receiver says it stands at, or the one its token stands at where that is not on file (`0137`). |
| `meganet.admin_ingest_tokens()`, `meganet.admin_create_ingest_token(text, text)`, `meganet.admin_revoke_ingest_token(bigint)` | The Admin tab's **Ingest tokens** panel (`0046`): list every token (never its hash) with the receivers behind it, mint one through `create_ingest_token()` (shown once; a label unique among live tokens), revoke one (immediate; nothing un-revokes). **Administrators only** (`admin_require()`); granted to `authenticated`, not `anon`. |
| `meganet.ingest_token_request`, `meganet.request_ingest_token(jsonb)`, `meganet.ingest_token_request_status(jsonb)`, `meganet.withdraw_ingest_token_request(jsonb)`, `meganet.admin_ingest_token_requests()`, `meganet.admin_approve_ingest_token_request(bigint, text, text, bigint)`, `meganet.admin_deny_ingest_token_request(bigint)` | **A base station asking for its token** (`0048`), the device grant of RFC 8628: the device makes its own `mgn_` token, asks with it in `X-Ingest-Token`, and shows an eight-consonant code; an administrator approves it on the Admin tab, and the device's own hash becomes an `ingest_token` — nothing to collect afterwards. The table has RLS on, no policy and no grant; only the hash is kept. The device's three functions are `anon` (30 minutes a request, at most 20 waiting, `PT429` beyond); the three `admin_*` are **administrators only**. Approving can replace a live token of the same label in the same step. See **HTTP ingest → A base station that asks for its token**. |
| `meganet.base_station`, `meganet.base_station_command`, `meganet.base_station_key`, `meganet.base_station_checkin(jsonb)`, `meganet.base_station_keys(jsonb)`, `meganet.admin_base_stations()`, `meganet.admin_base_station(bigint)`, `meganet.admin_base_station_command(bigint, text, jsonb)`, `meganet.admin_base_station_cancel(bigint)`, `meganet.admin_base_station_watch(bigint, boolean)`, `meganet.admin_base_station_keys()`, `meganet.admin_base_station_key_add(text, text)`, `meganet.admin_base_station_key_remove(bigint)` | **The Base Stations tab** (`0049`): a base station checks in about once a minute with its token (`base_station_checkin()`, `anon`, token-checked) — a heartbeat every time, its whole status when it changed — and collects what an administrator asked of it: one of a fixed list of requests (`base_station_verb_check()`), handed over once, expired after ten minutes, at most 20 waiting (`PT429`). `config.set` can never reach the token, where readings go, the station's web password or its own remote settings. The station says whether it manages, only reports or is off, and nothing here can change that. `base_station_key` is the team's SSH **public** keys, served to a station holding a live token (`base_station_keys()`) and installed only if its owner allows it. All three tables have RLS on, no policy and no grant; the eight `admin_*` functions are **administrators only**. See **Base stations checking in**. |
| `meganet.base_station_spectrum`, `meganet.admin_base_station_spectrum(bigint, integer, timestamptz)` | **What a base station's radios hear** (`0068`): a row per SDR stick with each check-in (`spectra` in `base_station_checkin()`'s payload) — the strongest each bin of the stick's spectrum was since the last, a byte a bin in half-dB steps over the row's floor. At most eight a check-in, one a stick in four seconds, a row that does not fit left out without failing the check-in; two days kept. `admin_base_station_spectrum()` folds a window of 1–48 hours into at most 360 slices (each bin the strongest it was) with the station's receptions in the same slices by frequency, for the Base Stations tab's waterfall; `p_since` returns only the slices from then on. RLS on, no policy and no grant; the function is **administrators only**. |
| `meganet.geo_km(double precision ×4)`, `meganet.admin_base_station_channels(bigint, integer)` | **A base station's channels** (`0081`): per frequency and protocol over the last 1–90 days, from the reception rollups (`0071` — the hourly up to 14 days, the daily beyond; a week of a busy station is ~40,000 rollup rows where `reception` has ~350,000), what it heard and decoded, its SNR, the hours or days it was heard in and its receivers; its IDs put down to the register's nearest station holding them (`sensor.alert_id` for ALERT, `station.alert2_station_id` for ALERT2), counted once decoded three times — `near` within 400 km, `far` beyond (another network using the same ID), `unknown` held by no station — with the most decoded, the far and the unknown listed; and every repeater pair and listed frequency in the register with its station's distance from the base station. Frequencies rounded through double precision (a real says 151.538 for 151.5375). For the Base Stations tab's **Channel by channel**, which adds the ACMA's licences from `data/acma-devices.json`. `geo_km()` is great-circle km, strict. **Administrators only**. Checked by `tools/check_base_station_channels.sql`. |
| `meganet.base_station_spectrum_hourly`, `meganet.roll_up_spectrum(integer)`, `meganet.admin_base_station_bands(bigint, integer)`, `meganet.admin_base_station_ingest(integer)` | **Steady signals, and what comes in through each base station** (`0111`). `base_station_spectrum_hourly` keeps each SDR stick's spectrum by the hour, a row per stick and tuning (centre, rate, bins): `low`, the level each bin was at or above in nine of the hour's ten rows (the 10th percentile), and `mid`, their median — a byte a bin in half-dB steps over the rows' floors — with the rows folded in and their mean floor. Ninety days kept; RLS on, no policy and no grant. `roll_up_spectrum()` folds closed hours from the `app_meta` `spectrum_rolled_to` watermark, at most 12 a run (pg_cron `meganet-roll-up-spectrum`, hourly at minute 13); the scheduler's alone. `admin_base_station_bands()` hands an administrator one station's hours over 1–7 days for the Base Stations tab's **Steady signals**, which judges them in the browser (`base-station-bands.js`). `admin_base_station_ingest()` reads the reception rollups (hourly up to 14 days, daily to 90; drive surveys left out) for **What comes in through each**: per ingest token and protocol, messages heard and decoded, stations decoded three times or more, how many the register has and how many no other base station decoded, the same per receiver, and decoded messages a UTC day. Since `0112` it also names each counted station (`ids`: protocol, ID, decoded, the register's station, the legacy sensor's type, only here) so the tab can group them by owner, radio network, region, catchment, council area and kind; gives ALERT2 messages by repeater path (`paths`, each address named where the register has it); and adds to each day what was heard and how many stations were decoded, each protocol apart. Since `0114` it lays out each counted station the register does not hold (`strangers`: decoded and heard, the frequency measured, mean SNR, first and last heard, the first day the daily rollup has it, the same per receiver, and an ALERT2 station's eight busiest repeater paths) and says where the base station is (`site`), so the tab can set the ACMA's licences on a frequency against it. Since `0124` each `ids` element ends with the station's decoded messages on each day of `day_list` (the period's UTC days, oldest first), from the same rows, so a breakdown row opens out into its stations with a bar a day. **Administrators only**. Checked by `tools/check_base_station_steady.sql`. |
| `meganet.base_station_mail`, `meganet.send_base_station_mail(timestamptz)`, `meganet.admin_base_station_mail()`, `meganet.admin_base_station_mail_set(boolean, integer)` | **The administrators told when a base station goes offline, and when it is back** (`0113`). `base_station_mail` is one row per `base-station-quiet` finding an email went out about (`down_told_at`, then `up_told_at`); RLS on, no policy and no grant. `send_base_station_mail()` (pg_cron `meganet-base-station-mail`, every five minutes) emails the administrators once a station has not checked in for `app_meta` `base_station_mail_after_min` minutes (30; 5–1440) and again when it is back, with what the station's own `recovery` record says brought it back — once per finding, at most three a station in 24 hours, nothing while `app_meta` `base_station_mail` is `off` or Vault holds no `resend_api_key`; the scheduler's and the secret key's alone. The two `admin_` functions are the Base Stations tab's switch and wait. **Administrators only**. Checked by `tools/check_base_station_mail.sql`. |
| `meganet.base_station_link`, `meganet.base_station.net`, `meganet.base_station_link_note()`, `meganet.admin_base_station_links(integer)` | **A base station's connection over time** (`0080`): a trigger on `base_station` turns each check-in into a record of the time between — a gap of more than three idle periods (three minutes at least, `base_station_state()`'s own line) is a `dropout`, a `restart` (the heartbeat's uptime shorter than the gap) or an `agent` restart (only the software's); a new public address block, a new address within one (by a fingerprint keyed with the token's hash: IPv4's whole address, IPv6's /64) or a new route (through floodwarning.net's Worker — `CF-Worker`, the Workers range — or straight to Supabase) is an `address` or `route` event. **The full address is never stored**: `base_station.net` and the events keep its block (`168.140.x.x`, `2406:2d40::/32`). Before `0080`, from the readings: an arrival gap of five minutes or more with readings heard inside it is a `dropout` (`detail.held`), with none `quiet`. Never fails a check-in; 400 days kept. RLS on, no policy and no grant; `admin_base_station_links()` (1–365 days, never the fingerprint) is **administrators only** — the Admin tab's **Base station connections**. Checked by `tools/check_base_station_links.sql`. |
| `meganet.health_finding`, `meganet.health_refresh`, `meganet.health_receiver`, `meganet.base_station_state(text, integer, timestamptz, timestamptz)`, `meganet.refresh_base_station_findings(timestamptz)`, `meganet.report_station_findings(jsonb)` | **The network's health with nobody's browser open** (`0059`, #215): one row per finding — `first_seen`, `last_seen` (to within the hour since `0094`: a finding nothing new is known about is rewritten only once it is 45 minutes old), `cleared_at`, at most one open per (source, kind, subject). `source` `stations` is what Station Health's own `health-analysis.js` finds, run every fifteen minutes by `.github/workflows/station-health.yml` and reported through `report_station_findings()` (**the secret key only**; refuses a report older than the last, clears only on a complete one); `base-stations` is `refresh_base_station_findings()` — a base station quiet or offline by `base_station_state()`, a receiver whose decode count has not moved for 6 h (SDR, ERT-A2) or 12 h — on `pg_cron` every five minutes (a run that finds nothing, with nothing open, makes no temporary tables — `0094`), `health_receiver` its memory of each count. **Station findings are public**, like the readings they come from; **base station findings are administrators only** (a policy); `health_refresh` (when each run last happened) is public; `health_receiver` has RLS on, no policy and no grant. `base_station_row()` now carries each station's `state` and open findings. See **Health findings**. |
| `meganet.reading_newest`, `meganet.reading_newest_keep()`, `meganet.reading_newest_redo(text)` | **Each address's newest reading, kept** (`0086`): one row per address, by `0057`'s rule (the latest `reading_ts`, then the later received, then the larger value), kept by the trigger `reading_newest_keep` after every insert, update and delete on `reading` — a newer reading takes the row; a change to, or the deletion of, the reading a row came from works the address out again. `reading_latest` now reads it, the same columns in the same order: it had walked every address on each read, 3.2 s at 6,738 addresses, past anon's 3 s timeout. **Public**, as the readings are; written by the trigger alone. Checked by `tools/check_reading_latest.sql`. |
| `meganet.health_card`, `meganet.health_card_run`, `meganet.report_station_cards(jsonb)` | **Each station as Station Health shows it** (`0085`): one row per window (3, 7, 14 days) and station heard — the card (`tools/health/cards.mjs`: every finding about it with evidence and action, its learned check schedule with what arrived and was missed each day, its battery's night lows and trend), its worst severity and finding counts beside it, and the run that last changed it; `health_card_run` when each window was last worked out. `.github/workflows/station-health.yml` reports them through `report_station_cards()` (**the secret key only**) a batch at a time, each batch naming every station the run heard: a card is rewritten only when it changed (and an unchanged one is not even locked, `0089`), a **complete** run removes the cards of stations it no longer heard, a batch from an older run is refused. **Public** — the agent API's `/stations/{id}/health` and `/health/findings` read them. Checked by `tools/check_health_cards.sql`. |
| `meganet.reception`, `meganet.report_receptions(jsonb)`, `meganet.reception_window(timestamptz, timestamptz, int)` | Every frame a Serial Monitor receiver heard, good or bad, with level and position (`0047`) — the Reception Map's raw material, kept because deduplicated readings throw away the corrupted copies that find a bad repeater. Posted token-checked (≤ 1,000 a batch, each row on its own, a retry stored once); **only a `gps` position stored as exact**; **editors only** to read. See `docs/reception-map.md`. |
| `meganet.reception_public`, `meganet.repeater_carrier_public` | **Public**: every copy a named base station heard, for the agent API's `/stations/{id}/receptions` (`0116`). `reception_public` is `reception` for fixed receivers only (`location_source` station, manual or none, no speed, no survey) over the last 3 days: id, time, base station name, receiver and stick path, protocol, address, value, ok, fault, copy, the ALERT2 source and path, frequency, level, RSSI, SNR, carrier offset, `cfo_split`, format — **never a position, payload, token or the rest of `detail`**. `repeater_carrier_public` is `carrier_receiver_day`'s repeater carriers per named stick and UTC day (repeater, centre Hz, addresses), 4 days. Not `security_invoker`; each checks its own columns and grants. Read `reception_public` by `heard_at`, a few hours at a time (`reception_heard_idx`). |
| `meganet.archive_day`, `meganet.archive_due(text, int)`, `meganet.archive_rows(text, date, int)`, `meganet.archive_record(…)`, `meganet.retain(int)` | The data archive's manifest and the rule it enforces (`0073`, #243). Every UTC day of `reading` (by `reading_ts`), `reading_raw` (`received_at`) and `reception` (`heard_at`) goes to R2 as gzipped NDJSON — every column as stored — through the Worker's `/api/archive/` (`worker/archive.js`), written by `tools/archive/archive-to-r2.mjs` nightly. `archive_record()` refuses a count that is not the day's now (40001), so a late row makes its day archive again as the next version. `archive_due()` counts submission days only when never archived or past their horizon and not yet released (`0088`), so a late submission is archived when its day reaches the horizon. **`retain()` deletes a day only when it is past its horizon, archived at exactly its count, and (readings, receptions) rolled up to it**; it marks the day `released_at` first and finishes it across runs. All but the manifest's read are the service key's. Checked by `tools/check_archive.sql`; `docs/data-archive.md`. |
| `meganet.transmitter_offsets(int)`, `meganet.refresh_transmitter_findings(timestamptz)` | Transmitter frequency (`0075`, #217). Every ALERT2 burst's carrier offset (`reception.cfo_hz`, summed in `reception_daily`) belongs to the **last** transmitter on its path — the source, or the repeater that sent it on. `transmitter_offsets()` takes each receiver's own daily crystal error out (the median, over what it heard that day, of each transmitter's difference from its own mean) and gives each transmitter's daily offset against the fleet median, in Hz and ppm. **Public** — no receiver is named. `refresh_transmitter_findings()`, hourly (`meganet-transmitter-health`, service key only), writes `health_finding` source `transmitters`: *transmitter-off-channel* (the last week ≥ `tx_offset_warn_ppm` from the rest; critical at `tx_offset_crit_ppm`) and *transmitter-drift* (moved ≥ `tx_drift_warn_ppm` against the 30 days before; critical at `tx_drift_crit_ppm`), subject `a2:<address>`, `station_id` from `resolve_a2_station()`. Its titles give the numbers in full (`0082`: until then a transmitter 10 ppm or more off read `+#.# ppm`, `to_char()` filling a one-digit pattern with `#`). Checked by `tools/check_transmitter_drift.sql`. |
| `meganet.carrier_daily`, `meganet.carrier_receiver_day`, `meganet.roll_up_carriers(date, date)`, `meganet.carrier_offsets(int)`, `meganet.transmitter_summary` | Transmitter frequency for **legacy ALERT** too (`0077`, #217). `roll_up_carriers()` (pg_cron hourly, `meganet-roll-up-carriers`; today, UTC — yesterday too before 03:00 UTC and the day before as well at 03:xx (`0087`); `roll_up_carriers(from, to)` for any other days) puts each legacy burst with a `cfo_hz` (RPi ALERT 0.14+) down to its transmitter — the register repeater whose pass range covers it and whose shared carrier it sits on (found per receiver-day: the ±30 Hz window with the most of its addresses, accepted on its own sensors or ≥ 4 addresses and half of those heard), else its own station; an unexplained copy or a burst two repeaters claim is set aside — and ALERT2 to its path's last address, into **`carrier_daily`: a row per receiver, day and transmitter, kept forever** (`mixed` when the day was more than one carrier). `carrier_receiver_day` says what each receiver's day found. Both are **the service key's** (they name receivers). `carrier_offsets()` is `0075`'s model over it, both kinds against one fleet, **public**; `transmitter_offsets()` is now its ALERT2 part. `refresh_transmitter_findings()` judges every transmitter (subject `a2:<address>`, `st:<station>`, `a:<address>`) and writes **`transmitter_summary`** (public: a row a transmitter, its week, its change, its daily ppm) for the Station Health tab. Checked by `tools/check_transmitter_drift.sql`. |
| `meganet.flip_event`, `meganet.flip_summary`, `meganet.carrier_tx(…)`, `meganet.recent_flips(int, int, text)`, `meganet.flip_overview(int)` | **Who corrupts** (`0078`): `roll_up_carriers_day()` now finds corrupted copies first — two legacy bursts on one receiver within 5 s, 1–2 bits apart in their 13-bit address and 11-bit value, decided by rule (not a flip: one station's sensors with two values, or both values fitting one address; else ghost, silent-address (a week), fit, copies; else undecided; a burst bad in one pair and good in another sets its pairs aside) — leaves them out of `carrier_daily`, and writes **`flip_event`, a row per corrupted copy, kept forever, the service key's** (it names receivers): true and corrupted reading, bits, rule, both bursts' SNR and carrier, and `bad_tx` / `good_tx`, the transmitter whose carrier each came on (`carrier_tx()`: the true address's station or a repeater passing it, nearest within 40 Hz; `bad_how` carrier, unmatched, ambiguous, no-carrier). `refresh_transmitter_findings()` writes **`flip_summary`** (public: each transmitter's week — bursts, corrupted copies, clear ones (within 6 dB of the clean copy), clean upstream, address flips, the commonest) and the finding `transmitter-corrupting` (≥ `tx_flip_min` clear in a week, a clear rate ≥ `tx_flip_warn_rate` and 3× the typical; critical at `tx_flip_crit_rate`). `recent_flips()` and `flip_overview()` are public and name no receiver. Checked by `tools/check_flip_fingerprints.sql`. `0089`: a day's pairs found by a time range on `(tok, rx, t)` (the pairing had grown with the square of the day), its split bursts counted in one pass, each carrier asked once. |
| `meganet.relay_daily`, `meganet.relay_gap_daily`, `meganet.relay_summary`, `meganet.refresh_relay_summary(int)` | **What each repeater is heard relaying** (`0092`), for the 🔁 Repeaters tab's *pass ranges as heard* and its measured delay. `roll_up_carriers_day()` keeps, with each UTC day, what its attribution already decided: in **`relay_daily`** a row per repeater, address and kind across every receiver — `relayed` (an address it passes, on its carrier; its own sensors not among them), `off_record` (on its carrier, an address it does not pass: copies, own-looking bursts, and every burst of the address at the receivers that found its carrier) and `elsewhere` (an address it passes, heard where its carrier was found, not on it) — and in **`relay_gap_daily`** every gap from a station's own burst to the repeater's copy of it at one receiver (same address and value, within 5 s), the repeater's turnaround in ms. Both 90 days, the service key's. `roll_up_carriers()` ends with `refresh_relay_summary()`, which writes **`relay_summary`** (**public**, no receiver named): a row a repeater, the last seven days as arrays, the days its carrier was found and its turnaround's median and quartiles. `tools/check_repeater_heard.sql`. |
| `meganet.carrier_snr(int)`, `meganet.carrier_snr_links(int)`, `meganet.receiver_snr_day`, `meganet.admin_base_station_signal(bigint)` | **Transmitter signal** (`0083`): `roll_up_carriers_day()` keeps, beside each receiver-day's carrier offsets in `carrier_daily`, the count, sum and sum of squares of the SNR of the **same bursts** (`snr_n`, `snr_sum`, `snr_sumsq`) — so a burst a repeater relayed is the repeater's strength, a station heard only through its repeater has none, and strays and mixed days are left out as for the offset. `carrier_snr_links()` (service key — it names receivers) gives each receiver's day of each transmitter against that link's own mean, with the **receiver's own shift** that day (the median of its links' moves, three or more) taken out; `carrier_snr()` (**public**) is the same by transmitter and day. `refresh_transmitter_findings()` judges each link's last 7 days against the 30 before and its last 30 against days 61–90, weights the links by bursts, and opens `transmitter-snr-falling` (source `transmitters`) at `app_meta` `tx_snr_drop_warn_db` (3 dB) and `tx_snr_drop_crit_db` (6 dB, when most base stations judging it agree); `transmitter_summary` gains `snr_db`, `snr_sd`, `snr_change_db`, `snr_season_db`, `snr_receivers`, `snr_judged`, `snr_falling`, `snr_days`, `snr_rel`. Each receiver's shift by day is kept in `receiver_snr_day` (service key) for the Base Stations tab, through `admin_base_station_signal()` (administrators only) with the receiver's noise floor from `reception_daily`. `tools/check_station_snr.sql`. |
| `meganet.flip_sources`, `meganet.flip_sources_build(int)`, `meganet.refresh_flip_sources()` | **Bit-Flip Sources** (`0079`): one public row per period (7 and 30 days), rebuilt every hour at :14 by the cron job `meganet-flip-sources` from `flip_event`, `reception_daily` and the pass ranges — the corrupted copies, the network's rate, each candidate repeater's carrier evidence, pass-range share, only-it count, what it carried and its rate, the corrupted addresses (what they became, who sent them, who could have), and the counts by hour and day. Names no receiver. The Bit-Flip Sources tab reads it. Checked by `tools/check_flip_fingerprints.sql`. |
| `meganet.reception_detail(reception)`, `meganet.reception_split_detail_row(reception)`, `meganet.reception_split_backfill(int)` | A reception's `detail` kept as typed columns (`0072`, #242): `snr_db`, `nf_dbfs`, `freq_mhz` (double precision — a real does not hold 151.5375), `cfo_hz`, `sync`, `baud`, `before_s`, `a2_source`, `a2_path`, `hop_limit`, `a2_stamp`, `a2_fixed`, `a2_duplicate`, `a2_late`, `fmt`, `app`, `clock`. A trigger moves each key into its column as a row is written (or its `detail` updated) **only when the value comes back exactly**; anything else stays in `detail`. **Read a reception's detail through `reception_detail(r)`**, which puts the columns back as keys — every reader does (`reception_window`, `survey_receptions`, `survey_summary`, `admin_base_station_spectrum`, `roll_up_receptions`). `survey` and `survey_name` stay in `detail`, where `reception_survey_idx` is. About half a row's size. Checked by `tools/check_reception_detail.sql`. |
| `meganet.reception_hourly`, `meganet.reception_daily`, `meganet.roll_up_receptions(int)` | Receptions rolled up by the hour and the UTC day (`0071`, #241), **kept forever** — the long-term record of the network's health. One row per ingest point and receiver, protocol, transmitting station (ALERT2 `source`, else `alert_id`; null = not identified), repeater path and survey: copies, decoded, failed, duplicates, a count per fault, and min / max / sum / count of SNR, both noise floors, RSSI, level and carrier offset. Sums, not means, as for readings. `roll_up_receptions()` rebuilds the hours new receptions touched, from a queue (`reception_rollup_dirty`) fed by an id watermark, on pg_cron hourly at minute 9 (`meganet-roll-up-receptions`); never an hour past `app_meta` `retain_reception_days` (90). **Editors only**, like `reception`. Checked by `tools/check_reception_rollups.sql`. Each reception's detail is put together once per row (`0089`). |
| `meganet.survey_list()`, `meganet.survey_receptions(text, int)`, `meganet.survey_summary(text, int)` | **Site surveys** (`0051`): receptions an RPi ALERT base station left at a candidate site sent with `{ survey, survey_name }` in their detail (indexed, `reception_survey_idx`). The list; one survey's receptions in `reception_window()`'s shape; and each address it heard beside what `meganet.reading` stored over the same days — transmissions sent while it listened, how many it heard, how many it heard that the network did not. **Editors only**. See `docs/reception-map.md`. |
| `meganet.report_ingest_point(jsonb)` | The door to the above (`0045`), token-checked like `bridge_heartbeat()`: `PT401` without a live token, `22023` naming the field for a bad report. Granted to `anon` because the token, not the role, authorises it. |
| `meganet.ingest_token_id()` | The `X-Ingest-Token` check `0007` does inline, factored out for `0008`'s endpoints. Raises PT401. Not granted to `anon` — directly reachable it would be a guessing oracle. |
| `meganet.mqtt_status(jsonb)`, `meganet.mqtt_seen(text, timestamptz)`, `meganet.bridge_heartbeat(jsonb)` | What the bridge reports that is not a reading: a station's status or LWT, when its reading last arrived, and the bridge's own pulse. Token-checked, like `ingest_http()`. |
| `meganet.rain_instrument_type`, `meganet.condition_rating`, `meganet.asset_owner`, `meganet.wl_instrument_type`, `meganet.comms_method`, `meganet.comms_equipment`, `meganet.power_supply`, `meganet.yes_no`, `meganet.data_quality_rating`, `meganet.council` | The ten pick-lists on the inspection workbook's `Dropdown` sheet, labels transcribed verbatim. What #116's and #117's form dropdowns read from. |
| `meganet.equipment_kind`, `meganet.attachment_role`, `meganet.calibration_kind` | Three more vocabularies the forms need that the `Dropdown` sheet does not carry — read off the Serial Numbers panels, the photo checklists and the calibration grids instead. |
| `meganet.inspection_config`, `meganet.inspection_section`, `meganet.inspection_config_section` | The form, as data: six configurations, fourteen sections, and which configuration prints which. **A section absent from the matrix is a section that form does not have** — a different fact from a section table with no row. |
| `meganet.inspection` | One station visit. The details panel and the remarks; every banner-headed block hangs off it. |
| `meganet.inspection_serial`, `meganet.inspection_data`, `meganet.inspection_data_value`, `meganet.inspection_power`, `meganet.inspection_rain_gauge`, `meganet.inspection_water_level`, `meganet.inspection_gas`, `meganet.inspection_radio`, `meganet.inspection_fade_margin`, `meganet.inspection_calibration`, `meganet.inspection_data_quality`, `meganet.inspection_admin` | The sections. Each carries a trigger refusing a row whose configuration's form does not print that section. |
| `meganet.maintenance_activity`, `meganet.maintenance_asset`, `meganet.maintenance_data_quality` | The Council Site Maintenance Tasks form. `inspection_id` is the printed cross-reference at the foot of every inspection sheet, as a foreign key. The sheet's Landowner block has no columns (dropped in `0063`): Flood-Net holds no landholder contact details. |
| `meganet.attachment` | Photos and pasted screenshots, for an inspection or a maintenance activity — exactly one of the two. The bytes are in Supabase Storage; this is the index. |
| `meganet.attachment_type` | What may be uploaded, and how large, per content type. A vocabulary rather than a check constraint, so a new camera format is an insert. Public: it describes a blank form, not a site. The browser reads it to build the file picker and to refuse a file *before* uploading it. |
| `meganet.attach_file(…)`, `meganet.update_attachment(uuid, jsonb)`, `meganet.detach_file(uuid)` | The attachment write path (0010). Three functions rather than a `grant`, because the object path has to agree with the owner it is filed under, the object name has to be one the app generated rather than one a phone supplied, and `uploaded_by` has to be the caller — none of which is a fact about the row. `update_attachment()` takes a patch so that clearing a caption and leaving it alone are different requests. |
| `meganet.inspection_form` | View: one row per section a configuration prints *today*, in that configuration's order. What a form renderer asks. Filters on `inspection_config_section.printed`, which `0014` added: a section a form has since dropped stays in the matrix so a 1998 row can carry one, and stays off the form. |
| `meganet.inspection_needs_maintenance` | View: visits that departed Missing or Poor, and whether a maintenance activity was ever raised against them. |
| `meganet.inspection_chart_visit`, `meganet.inspection_chart_power`, `meganet.inspection_chart_radio`, `meganet.inspection_chart_gas`, `meganet.inspection_chart_water_level`, `meganet.inspection_chart_data`, `meganet.inspection_chart_fade_margin` | Views (`0023`): the numeric half of a station's visits, plus the date each one happened — and no column anybody wrote. The only objects in the inspection domain `anon` may read besides the vocabularies, and what lets the station card's chart draw without a sign-in. Soft-deleted visits are filtered out here rather than by the caller. The repo's only views that are **not** `security_invoker`, deliberately: reading past the base tables' editors-only policy is the request, not a side effect. |
| `meganet.inspection_doc(uuid)`, `meganet.maintenance_activity_doc(uuid)` | One record and everything under it, as one JSON document. |
| `meganet.save_inspection(jsonb, timestamptz)`, `meganet.save_maintenance_activity(jsonb, timestamptz)` | The write paths. One call is one transaction; children are replaced, not merged; a stale write is refused with `PT409`. |
| `meganet.delete_inspection(uuid, timestamptz)`, `meganet.delete_maintenance_activity(uuid, timestamptz)` | Soft delete, as for stations. |
| `meganet.form_write(text, jsonb)` | Internal: inserts one section row from a JSON object, over a closed table list, skipping generated columns. Granted to nothing a browser can reach. |
| `meganet.inspection_block` | One station block on one worksheet — the unit the historical workbook (#122) is actually built from: a banner, an `ID's` line, a stacked header, then that station's visits. Carries the resolved header it was read under, so a suspicious value can be checked without reopening a 7 MB spreadsheet. 1,093 of them. The sheet's `Property Owner:` line is not kept (`property_owner` dropped in `0063`), and the workbook itself was scrubbed of landholders' names, phone numbers and emails first. |
| `meganet.inspection_block_fact`, `meganet.block_fact_kind` | The `ID's` line, split: rain/river/battery ALERT addresses, orifice level, key number, phone number. Per *block* rather than per station, because a station written up on two sheets in two decades may have been re-surveyed in between — which is also why the orifice level carries an `as_at`. |
| `meganet.measurement_field` | Every field the historical extractor can emit, and the column on 0009's tables that holds the same fact. **The reason the historical load is not a parallel schema**: the correspondence is data, `project_inspection_measurements()` reads it, and the smoke test reads it. An empty `home_table` means the current form has no box for that field — a real answer, and not a reason to drop the value. |
| `meganet.inspection_measurement` | One workbook cell — 151,532 of them — as it was written and as far as it could honestly be read. `raw` is the column of record and is never null; `value` is an interpretation and is null wherever the rules did not license one. A fade margin of `>30` is stored as operator `>`, bound 30, value null. |
| `meganet.measurement_class`, `meganet.measurement_status` | What kind of thing a cell held (nine classes), and the closed list of status words that turn up where a reading should be. `-` is the commonest non-numeric cell in the workbook and is **not** an empty cell: empty means nobody wrote anything, `-` means there was nothing to measure. |
| `meganet.inspection_reject`, `meganet.inspection_reject_reason` | The 153 rows the extractor would not load, with their address and their reason — in the database rather than on somebody's disk, because a rejects file cannot be reconciled against a table. |
| `meganet.project_inspection_measurements(uuid[])` | Fills 0009's section tables from the measurements, driven by `measurement_field`. Idempotent. Projects only values that have a number: a bound or a status word has none and stays complete in `inspection_measurement`. `EXECUTE` revoked from `public`. |
| `meganet.backfill_inspection_station(jsonb)` | Attributes parked historical visits to a station, one crosswalk key at a time. Why the load did not have to wait for #125's last 82 identities, and why deciding one later is an update rather than a reload. |
| `meganet.inspection_history` | View: every visit a station has had, typed or imported, in one shape — with `origin` telling the two apart and `date_precision` saying how much of the date the record actually claims. What #128 renders. |
| `meganet.inspection_measurement_off_form` | View: measurements whose section the configuration's current form no longer prints. Not an error list — it is the history the schema deliberately kept, and its size is a number the smoke test asserts. |
| `meganet.inspection_history_reconciliation` | View, one row: loaded, rejected, blocks, cells, what is still parked. #122's acceptance as a query. |
| `meganet.link_fade_margin` | One row per radio link, holding the fade margin the Stations map colours it by — modelled in the browser (Longley–Rice over sampled terrain), saved here so it is computed once for the network rather than once per person per session. The pair is ordered and unique, `margin_db` is one way — the way the traffic runs, a field station to its repeater and a repeater to its base, since nothing transmits back down (until 2026-10-23 it was the worse of the two directions, which is what `0025`'s column comment still says; the app re-saves an old row's figure from the two beside it) — `margin_ab_db`/`margin_ba_db` are `station_a` → `station_b` and back, and `good_db`/`ok_db` travel on the row so a colour carries the rule it was judged under. `signature` is every input the figure came from: the app paints a row only while that still matches the station list, so a moved pin retires the colour instead of aging it into a lie. Readable by `anon`, like the station document it is a property of. |
| `meganet.save_link_fade(jsonb, numeric, numeric)` | The one writer, editors only. Upserts a chunk of margins with the thresholds they were judged against, and answers how many landed against how many were sent — a pair the station document does not have is skipped rather than raised, so one unknown station cannot lose the other 399 rows in the chunk. |
| `meganet.station_flood_class` | A station's flood classification levels (`0031`), one row per edition dated by `as_at`: first report, minor, crops and grazing, moderate, towns and major, plus the height and type of the crossing the gauge is read against. From Sections 4 and 4 (B) of the Bureau's river height station lists — the 2014 edition kept beside the 2026 one — and whatever an editor adds since. The station's `flood_classes` list. |
| `meganet.station_crossing` | The crossings a station's gauge is read against (`0031`, Section 5): stream, name, height, type. The station's `crossings` list. |
| `meganet.station_gauge_survey` | The survey of a station's gauge (`0031`, Section 6): the height of its zero, the datum and the period it held — several rows for a gauge that has been re-levelled — with its AMTD (km along the middle of the stream from its mouth up to the gauge) and catchment area. The station's `gauge_survey` list. |
| `meganet.crossing_type`, `meganet.gauge_datum` | The two vocabularies those three reference: the Bureau's crossing legend (B Bridge … S Spillway, T Highest Astronomical Tide) and the four datums a gauge zero is measured in (AHD, ASSUM, STATE, UNKNOWN). A new code is an insert. |
| `meganet.station_bureau_listing` | Which of the Bureau's Queensland station indexes list a station (`0032`): Section 1 FloodWarn rainfall, 2 daily rainfall, 3 river height, one row per index per edition, dated by `as_at`. The station's `bureau_listings` list; `section` is a foreign key into `meganet.bureau_index`, the three indexes by the section number the pages print. |
| `meganet.station_flood_effect` | What each height on a station's gauge means on the ground (`0032`, Section 9): the height, the probable flood effect as the Bureau writes it, and the detail it prints in brackets under some of them. One row per height per edition, in the page's order. The station's `flood_effects` list. |
| `meganet.station.awrc_number`, `.stream`, `.urbs_label` | Three fields `0032` adds to the station: the AWRC gauging station number and the stream the gauge is on (Section 3), and the station's node in the Bureau's URBS runoff-routing model. Optional keys in the document, absent when null. |
| `meganet.station_aep_level` | The modelled water level at a station in the 1%, 0.5%, 0.2% and 0.066% AEP floods (`0033`), m AHD, with the ground height and the source sheet's own three scores — one row per sheet (the QLD and NSW AEP level workbooks, supplied 26/09/2026). Indicative, not observed. Its `setting`, `slope` and `manning_n` are the assumptions of the indicative flood velocity the card works out (`flood-velocity.js`); blank uses the defaults. The station's `aep_levels` list. |
| `meganet.a2_source_hold`, `meganet.hold_noisy_relays(jsonb)`, `meganet.a2_relay_sources(text, int, bigint)`, `meganet.hold_a2_source(int, text)`, `meganet.release_a2_source(int)`, `meganet.take_out_held_relays(date)`, `meganet.take_out_held_relays_step()` | **A concentrator that relays noise** (`0126`). An ALERT2 concentrator repacks the legacy ALERT bursts it hears into its own messages; one whose legacy receiver decodes noise sends reports on random addresses, which ALERT2's error checks then carry to us perfectly. `a2_source_hold` lists the sources whose relayed legacy reports are not stored, each with why (**public** to read: a number and a reason; administrators write it through `hold_a2_source()` / `release_a2_source()`). 33300 (Dumbleton Rocks, near Mackay) is the first: 25–26 Nov 2026, 173,077 reports on 5,700 addresses, 55.8 % on the register where random bits give 63 % and real concentrators 95–98 %. `ingest_http()` and `ingest()` call `hold_noisy_relays()` first: a reading with an ALERT address, ALERT2 as its protocol, and only held sources behind it — its own `a2_source`, else the sources the frame's `SDR,ALERT2,<id>,<value>,src=<n>` lines name for it (`a2_relay_sources()`) — moves from `readings` to `held`, so it is neither stored nor counted as the station heard. The answer gains `held`; nothing is refused. Held readings stay in `reading_raw` (under `held`) and in `reception`. `take_out_held_relays(day)` (service key) deletes one UTC day of what a held source already put in — only-held-sources per the frame, `dup_count` 0, a day not released — and rebuilds its rollups and `station_status`. `take_out_held_relays_step()` does the day `app_meta` `a2_takeout_day` names and moves it on (`a2_takeout_total` the running count); pg_cron job `meganet-a2-takeout` runs it every five minutes and takes itself off the schedule past today. One day at a time because the first try, every day in one statement, ran the 1 GB database out of memory (27 Nov 2026; it recovered and rolled back). Each station's newest reading is looked up on its own index, never with an `or` across `station_id` and `addr` (`0128`): that form walked the whole table and spent the disk budget (29 Nov 2026). To take out another held source's readings, set `a2_takeout_day` to the oldest day and schedule the job again. Checked by `tools/check_a2_noisy_sources.sql`. |
| `meganet.resolve_a2_sensor(int, int)` | **Whose ALERT2 reading** (`0121`): the only station holding the address; else, where stations at one site share it, the one whose sensor carries the slot (`sensor.alert2_sensor_id`); else null. `ingest()` and `resolve_readings()` call it; `resolve_a2_station()` stays "the only holder" for the transmitter-level callers. Since `0121` `station.alert2_station_id` is no longer unique: `save_station()` lets a station share an address when it names its slots and none is another holder's. Bromelton Weir (11047) and Cedar Grove Weir (11081) share theirs — headwater on sensors 7 and 8, tailwater on 17, from the levels each sends. |
| `meganet.tdma_channel`, `meganet.tdma_slot`, `meganet.tdma_heard(int)`, `meganet.tdma_slot_save(jsonb)`, `meganet.tdma_site_save(jsonb)`, `meganet.tdma_slot_remove(numeric, numeric, int)` | **The ALERT2 slot table on file** (`0120`). `tdma_channel`: a row a channel — frequency, what it carries, frame and slot length (151.5375 and 152.4625 MHz on 60 s frames, the Mt Glorious Primary and Secondary links on 173.9 and 173.95 MHz on 20 s). `tdma_slot`: a row an occupied half-second slot — channel, start in seconds into the frame, the ALERT2 ID that sends in it, the site as the slot sheet names it, and the register station it is where known; no row is a spare slot. Seeded with the owner's sheet of 12 November 2026 (151 slots), and `station.alert2_station_id` set for the 17 sites that match one station. **Public** to read. `tdma_heard()` is what the base stations decoded of each ALERT2 ID by 12.5 kHz channel over 1–90 days, as the source and on the repeater path, from `reception_daily` — **public**, no receiver named. The three writers are **editors only**: put a site into a run of slots, change a site on every channel, make slots spare. Read by `tdma-slots.js` (the TDMA Planner's first panel and a station card's ALERT2 row). |
| `meganet.telemetry_traffic(int, boolean)`, `meganet.telemetry_links(int)`, `meganet.telemetry_channel(text, real, real)` | **What the base stations hear, for anybody** (`0123`): the reception roll-ups boiled down for the 📻 Telemetry tab. `telemetry_traffic(days, hourly)` — the last 1–400 days by the hour (up to 14 days) or the UTC day, one row a bucket, **base station by name** (`base_station_name`, 0115), channel and protocol: bursts, decoded (`n_ok − n_dup`), copies, bit-flipped shadows, undecoded, broken frames (`frame` + the old `status`), failed checks (`crc` + `rejected`), other, and the sums behind mean signal and noise floor (dBFS). `telemetry_links(days)` — the last 1–90 days from `reception_daily`, one row a base station, protocol, transmitting address and channel, for an address decoded three times or more: decoded, copies, relayed (with a repeater path), signal count, sum, weakest and strongest, days heard, last heard, and the station `resolve_station()` / `resolve_a2_station()` give it. Both answer one JSON object (`cols`, then `rows` as arrays) so PostgREST's row limit never cuts a window short. The channel (`telemetry_channel()`) is the frequency a channel-by-channel stick names in its `point_id`, else the 12.5 kHz channel a tally's lowest and highest frequency share, else null. Only receivers a base-station name is on file for, never a survey; no receiver code, stick, position, payload or value leaves them. A week of hours is ~15,000 rows of `reception_hourly` read on the bucket index; ninety days of days ~40,000 of `reception_daily`. **Public.** |
| `meganet.station_frequency` | A station's RX/TX frequency pairs beyond a repeater's own (`0033`): `rx_mhz`, `tx_mhz`, what the channel is for, its ACMA licence. `meganet.repeater.rx_mhz`/`tx_mhz` stays the primary pair — it is what every path tool reads — and a base station, which has no repeater row, keeps all its pairs here. The station's `frequencies` list. |
| `meganet.flood_peak_extract`, `meganet.flood_peak_gauge`, `meganet.flood_peak` | HDB's peak flood heights (`0037`), as the extract prints them: which extract (one row, with the reader's meta), every gauge it lists — Flood-Net station or not, keyed on the bureau number like the SLS — and every peak under each: the UTC date to the day, month or year, the time, the height on the gauge as it then stood, the HDB site letter, the source and the kind of reading. Public, like the rest of the Bureau's record here. Written only by `load_flood_peaks_doc()`. |
| `meganet.station_flood_peaks(text[])`, `meganet.station_flood_peak` | The rule, as a function of the stations asked about (all when null) and as a view of every station: each peak of a live Flood-Net station with the zero in force on its date, its level in m AHD where that can honestly be had, why not where it cannot (`not_placed`), its July–June season, and `flood_rank` 1–5 for the station's five largest floods. Public. See **HDB's flood peaks**, below. |
| `meganet.station_flood_peak_top` | Those five, kept for `station_json` — the station's `flood_peaks` list — and kept current by `refresh_station_flood_peaks()`: the loader rebuilds them all, and eleven statement-level triggers on the survey, the flood classes, the AEP levels and the station rebuild a station's own when what they are worked out from changes. Public. |
| `meganet.field_photo` | One row per field photo (`0035`): the object and its thumbnail in the `field-photos` bucket, the file (type against `attachment_type`, size, **SHA-256** — one live photo per hash), when it was taken (as the camera's clock read it and as an instant, and from what), **where** (lat/lon, how placed — `exif`, `xmp`, `ocr`, `manual`, `station` — and the GPS's accuracy), altitude and its datum, heading (true or magnetic), pitch and field of view, the station it is filed under and whether by distance, `meta` (the camera, every OCR reading's text, the Dropbox file), where it came from (`upload`, `dropbox`, with the Dropbox file id — one row per file, tombstones included, so a removed photo is never re-imported), and who. Soft-deleted. **Editors only**: no grant to `anon`, and the policy hides tombstones. A null in any of the measured columns means the photo did not say — never nought. |
| `meganet.field_photo_origin`, `meganet.field_photo_placement` | The two vocabularies: where a photo came in, and how its position was known. |
| `meganet.field_photo_sync` | The Dropbox sync's report, one row per source: when it last ran and last ran clean, whose Dropbox, how many photos it saw, imported, could not place, skipped and failed, and the last error. Readable by editors; written by the sync with the secret key. |
| `meganet.field_photo_sync_cursor` | Where the sync got to in the folder — a Dropbox cursor. RLS on, no policy: the secret key only. |
| `meganet.add_field_photo(jsonb)`, `meganet.update_field_photo(uuid, jsonb)`, `meganet.remove_field_photo(uuid)` | The field photo write path (`0035`), three functions for `0010`'s three reasons: the object path has to be `photo/<uuid>.<ext>` agreeing with the type, the thumbnail's has to be its twin, and `uploaded_by` has to be the caller (the secret key may name the sync). `add` refuses a live duplicate hash, a Dropbox file already imported, or (`0091`) a Field Camera photo the phone saved again — new bytes, but the camera's signature, its second and its spot within 5 m of another of its photos, one of the two from a file rather than the camera's own outbox — with `23505` and the existing photo's id as the detail, and files the photo under the nearest station within a kilometre when none is sent; `update` takes a patch, and a move re-files a photo whose station was only ever picked by distance — or that had no place until now; `remove` soft-deletes and hands back the two object paths for the caller to delete. |
| `meganet.field_photo_station_for(numeric, numeric, numeric)` | The nearest live station within a distance (1 km by default) — the rule `add_field_photo()` files by, and the one the tab restates to show it before the upload. |
| `meganet.field_photo_upload` | One row per file per attempt to bring a photo in (`0036`), from every way in — `upload`, `dropbox`, and `gdrive`, which `0036` adds to `field_photo_origin`: when, the batch (one press of Upload, one run of a sync), the file and the zip it came out of, hash and size, the outcome (`meganet.field_photo_outcome`: imported, unplaced, duplicate, skipped, refused, failed) and why, the photo it became or already was, the station, who. **Editors only**. Written only by `meganet.log_field_photo_upload(jsonb)` — up to 500 rows, all or nothing; editors, and the syncs, which as `service_role` may say when and whose — and pruned by `meganet.prune_field_photo_uploads(interval)` (180 days by default, never under 7; the secret key or the owner, and nothing runs it on a schedule). |
| `meganet.station_equipment` | A station's equipment register (`0036`): each unit fitted there — kind (`equipment_kind`), make, model, serial, note — how it was known (`meganet.equipment_source`: photo, inspection, manual, agent), the photo and suggestion it came from, and once replaced, when, by whom and by what (`retired_at`, `replaced_by`). One live unit per serial, kind and station, serials compared by `meganet.equipment_serial_key()` (letters and digits, upper-cased). **Editors only** — serial numbers have only ever been in the editors-only inspection records. Written only by `meganet.decide_equipment_suggestion()`. |
| `meganet.equipment_suggestion` | A proposed change to a register (`0036`) — read off a photo's labels by the OCR, typed by a person, or proposed by an agent — with its evidence, confidence and proposer, and the decision: `pending`, `approved`, `rejected` or `superseded`, by whom, the note, and the corrections the administrator made (`decision_patch`). One pending suggestion per photo, kind and unit (serial, or model when there is none). **Editors only**. |
| `meganet.propose_equipment(jsonb)`, `meganet.decide_equipment_suggestion(uuid, text, text, jsonb)` | The seam and the decision (`0036`). `propose` — editors (as themselves, or as `ocr`) and `service_role` (as `agent:<name>`, the door an agent uses) — refuses a unit already pending from the same photo, already live on the register, or rejected before from the same photo, with `23505` and the colliding id as the detail. `decide` is **administrators only**: reject changes nothing else; approve takes corrections (`equipment_key`, `make`, `model`, `serial_no`, `note`, `replaces`), updates the same unit or writes a new one and retires the unit it replaced, refuses to guess between two of a kind, and supersedes the other pending suggestions for that unit. |
| `meganet.lpu_type`, `meganet.lpu_match_key(text)` | The kinds of logger (LPU) a station can have (`0090`): make, model, label, and the family that says which version fields it has — `ert_a2` (firmware, bootloader, radio firmware), `campbell` (OS version, program) or `other` (firmware, program). Seeded with ELPRO's ERT-A2 and ten Campbell loggers. One row per match key — upper case, the make's name out, letters and digits only — so `CR 300` cannot be added beside `CR300`. **Public**, like every vocabulary; grows only through `save_station_lpu()`. |
| `meganet.station_lpu`, `meganet.station_lpu_change` | A station's logger (`0090`): its type, serial number, the five version fields and a note, with where each value came from (`provenance`: a person, or a photo — which, how sure, and whether a person has since checked it); and every change to it, by a person or from a photo. The row is **members'** (0062) to read; the history is **editors'**. Written only by the two functions below. |
| `meganet.save_station_lpu(jsonb, timestamptz)` | The door for people (`0090`): editors, the stamp they read or `PT409`. Absent keys are left alone; `checked` marks a photo's values right; `new_lpu_type` adds a type with the station that first has it — only with `confirm_new: true`, which the station editor sends once it has shown the near ones, and never one already on the list (`23505`, its key as the detail). |
| `meganet.photo_reading`, `meganet.record_photo_reading(jsonb)`, `meganet.record_photo_readings(jsonb)`, `meganet.photos_to_read(text, integer, integer)` | The photo reader (`0090`, `docs/photo-reader.md`): one reading per photo, reader and version — what it shows, what was sent, what became of it — **editors only**; recorded one at a time or up to 200 at once, and the photos still to read. The service key or a direct connection only. A reading fills a station's logger details only where nobody has, never over a person's value (a photo's unchecked value gives way to a later photo's), and sends the other equipment to `propose_equipment()` as the reader; a key number is refused. |
| `meganet.equipment_compatible(…)`, `meganet.approve_equipment_suggestions(jsonb)`, `meganet.repair_same_unit_retirements()` | Approving by the hundred (`0093`). Two descriptions of a unit that do not contradict each other — make (as a prefix), model and serial each blank on one side or the same — are one unit, so `decide_equipment_suggestion()` takes a sighting with less in it to be the unit it is a sighting of rather than its replacement, and never takes an `other` to replace another. `approve_equipment_suggestions()` approves what is waiting — all, one station's, one proposer's, those at least so sure, or the ids given, 500 a call — each through `decide_equipment_suggestion()` as the same unit or alongside, **never retiring anything**, leaving one that could be either of two units waiting with why. **Administrators only.** The repair, run once by `0093` and the service key's after, undoes the retirements that were one unit recorded twice on the same visit. |
| `meganet.station.proposed`, `.station_type`, `.proposed_year`, `meganet.station_type` | A **proposed** station (`0039`): where one is meant to go, not yet established — `proposed` true, what kind of station it is to be (`station_type`, one of `meganet.station_type`'s four: an automatic or manual water level station, an automatic or manual rain gauge) and the year it is proposed for. A proposal needs its type, its year and a position, and no station number. Optional keys in the document: `proposed` only where it is true. Anybody who may edit may propose; adding a station outright and establishing one are an administrator's. See **Proposed stations**, below. |
| `meganet.station.tower_height` | A river-gauge tower's **platform height** (`0040`): 3.0 or 4.5 m, the standard drawing's two, each on a 2100 × 2100 footing. Null is not recorded, and the Digital Twin draws the 3.0 m default. An optional key in the document, absent where null. Recorded by an editor, in the station editor or the twin's Scene panel. `tools/check_tower_height.sql` proves it. |
| `meganet.station.flood_peaks_from` | The station this one **takes its flood history from** (`0041`): for a station with no gauge of its own in the HDB extract — a proposal beside an existing gauge — `station_flood_peaks()` gives it that station's gauge's peaks, placed through *that* station's zero and checked against its levels, and rebuilds it whenever that station's inputs change. A gauge of its own always wins. In the document: `flood_peaks_from`, and `flood_peaks_gauge` (the bureau number its floods came from) only where they are not its own. Set by an editor in the station editor. `tools/check_flood_peaks_from.sql` proves it. |
| `meganet.station.facing_deg` | The **way a station faces** (`0044`): the bearing its front — the side its enclosure door, or a tower's ladder, is on — faces, in degrees clockwise from true north, 0 up to but not 360 (360 is saved as 0). Null is not recorded, and the Digital Twin draws it facing south, as it always has. An optional key in the document, absent where null. Recorded by an editor, in the station editor or with the twin's ↻ Orientation tool. `tools/check_station_facing.sql` proves it. |
| `meganet.station.antenna_height_m`, `.decommissioned`, `.decommissioned_year` | A station's **own antenna height** above the ground (`0125`), in metres to a tenth, more than 0 and at most 150 — the tower or mast included. Null is not recorded, and the radio maths take the radio system's height (raised to the mast minimum at a repeater or base); where recorded it is the figure outright. Not the tower's platform height (`0040`). And **decommissioned**: a station taken out of service, with its readings, photos, inspections and history kept — it stays in the document, the list and the map (greyed), and is left out of the not-heard checks and the radio routes; `decommissioned_year` where known. Not both proposed and decommissioned. Optional keys in the document, absent where null or false. Recorded by an editor in the station editor. `tools/check_station_antenna_decommissioned.sql` proves it. |
| `meganet.photo_upload_token`, `meganet.photo_upload_receipt`, `meganet.admin_photo_upload_tokens()`, `meganet.admin_create_photo_upload_token(text, integer, timestamptz)`, `meganet.admin_revoke_photo_upload_token(bigint)`, `meganet.photo_upload_check(text)`, `…_accept(bigint, jsonb)`, `…_stored(uuid)`, `…_abandon(uuid)`, `…_status(bigint, uuid)`, `…_waiting(integer)`, `…_settle(uuid, jsonb)` | **Field photos sent in over the photo upload API** (`0127`, `worker/upload.js`). A key per contractor or app (`fnp_…`, kept only as its SHA-256, a daily allowance of 1–5000 photos in any 24 hours, an optional end date), minted, listed and revoked by **administrators** on the Admin tab; and a receipt per photo, unique per (key, SHA-256) so a resend is the same receipt: `receiving` while the Worker stores the bytes in R2's inbox, `waiting` for the sync (`PHOTO_SOURCE=api`), then `imported`, `unplaced`, `duplicate` or `refused`. The sender's hints (station, caption, position, time) are checked on arrival. The Worker's and the sync's functions are **`service_role` only**; neither table is granted to `anon` or `authenticated`, and neither is public. Adds the origin `api`, the placement `sender`, and `sender` to `field_photo.taken_source`. Checked by `tools/check_photo_upload.sql`. |
| `meganet.maint_token`, `meganet.maint_token_station`, `meganet.maint_record`, `meganet.maint_api_log`, `meganet.admin_maint_tokens()`, `meganet.admin_create_maint_token(text, text[], boolean, integer, timestamptz)`, `meganet.admin_set_maint_token(bigint, text[], boolean, integer)`, `meganet.admin_revoke_maint_token(bigint)`, `meganet.admin_maint_log(bigint, integer)`, `meganet.maint_check(text)`, `meganet.maint_stations(bigint)`, `meganet.maint_inspections(bigint, text, date, integer)`, `meganet.maint_inspection(bigint, uuid)`, `meganet.maint_maintenance(bigint, text, date, integer)`, `meganet.maint_maintenance_doc(bigint, uuid)`, `meganet.maint_photos(bigint, text, integer)`, `meganet.maint_save_inspection(bigint, jsonb, uuid, timestamptz)`, `meganet.maint_save_maintenance(bigint, jsonb, uuid, timestamptz)` | **The maintainer API** (`0129`, `worker/maint.js`). A key per contractor (`fnm_…`, kept only as its SHA-256) for the **stations it names** (`maint_token_station`), minted, changed, revoked and its log read by **administrators** on the Admin tab. The Worker's functions are **`service_role` only** and each is handed the key's id: a record of any other station answers null; a write needs the key's `can_write`, one of its stations, room in its daily allowance (1–1000 records in any 24 hours), and — to change a record — that this key created it (`maint_record`); it is saved through `save_inspection()` / `save_maintenance_activity()` as origin `form`, attributed `maint:<label>`. Reads leave out the council's contact name, email and phone, and a write keeps whatever they were. Every call is a row in `maint_api_log`, refusals included (a refused write answers `{refused, message}` rather than raising, so its row is kept). No table is granted to `anon` or `authenticated`, and none is public. Checked by `tools/check_maint_api.sql`. |
| `meganet.public_actor(text)`, `meganet.public_row_stamp()`, `meganet.lpu_note_stamp()`, trigger `public_row_stamp` on every public table with `updated_by` | **Who-edited stamps on public rows use the account id** (`0130`). `updated_by` on anything a browser reads holds the editing account's id (or `an editor` when no account has the address any more): a BEFORE trigger sets it whichever function wrote it, and the rows already there were rewritten with the tables' own triggers held off, so no "last changed" date moved. `station_change` (members only) still names the person. `lpu_type.note` no longer says who added a type. `a2_source_hold` is read by column: the number, the reason and when. `public_actor()` is not callable from a browser. Checked by `tools/check_public_row_stamp.sql`. |
| `meganet.receiver_key(text)`, `meganet.receiver_owner_guard()`, trigger `receiver_owner_guard` on `ingest_point_report` and `reception` | **A receiver belongs to one live ingest token** (`0131`). A receiver code (a `point_id` without its `-sdrN-freq` suffix) that one live token reports cannot be reported by another: the second one's report or reception is refused (`42501`, *receiver … belongs to another ingest token*). A replaced Pi gets its new token only after an administrator revokes the old one. `base_station_name` takes the name from the live token's current label, and leaves out revoked tokens. Checked by `tools/check_one_token_per_receiver.sql`. |
| `meganet.is_admin()` | May this request decide (`0036`)? Anon never; `service_role` always; `authenticated` when it is an editor **and** its `meganet.app_user` row says `role = 'admin'` — the first reader of that column. The owner grants it with `update meganet.app_user set role = 'admin' where lower(email) = lower('…')` (docs/field-photos.md, *Administrators*). |
| `meganet.level_equipment`, `meganet.level_equipment_save(jsonb)` | The levels and staffs survey crews use (`0060`): kind, make, model, serial number, service date, picked from a list on the Level Survey and Two-Peg Test tabs rather than typed again. Any editor keeps one; a unit entered on two phones before either had a signal is one unit — the second is answered with the first (`duplicate_of`). `retired` takes it off the list. **Editors only**. |
| `meganet.two_peg_test`, `meganet.two_peg_test_save(jsonb)` | Two-peg tests of a level's line of sight (`0060`): the four readings as columns, and `error_m` and `passed` **worked out here** (generated columns) from them and the test's tolerance, whatever the phone said. The rest of the phone's document in `doc`. Editors file them; a test is its filer's or an administrator's to change; practice tests are refused. **Editors only**. |
| `meganet.level_survey`, `meganet.level_survey_save(jsonb)` | Level surveys filed from the field (`0060`): the whole document the Level Survey tab kept (`doc` — site, crew, kit, datum and control, every row of the rise-and-fall run, the water check), with the columns a list is drawn from. `sum_bs` and `sum_fs` are summed here from `doc`'s rows, and a survey that says it closed must carry the misclose they give (ΣBS − ΣFS) or it is refused; `outcome` is `pass`, `fail` or `open`. `status`: `submitted`, `applied` (an administrator adopted something from it — it no longer changes, `55000`), `returned` (sent back for completion; sending it again puts it back). Editors file; a survey is its filer's or an administrator's to change. **Editors only**. See **Level surveys**, below. |
| `meganet.level_evidence`, `meganet.level_evidence_add(jsonb)` | The pictures behind a survey or a two-peg test (`0060`): the crop of a level's display a reading was taken from (with what the OCR read and the value accepted), a label read for a serial number, a photo of a point. Bytes in the private `level-surveys` bucket at `<survey\|two-peg>/<owner id>/<id>.<webp\|jpg\|png>` and nowhere else; recorded once its owner is filed, by its owner's crew. **Editors only**. |
| `meganet.station_level_point`, `meganet.station_level_offset` | What a station holds once an administrator adopts it from a survey (`0060`): its benchmarks (one primary), sensor reference (CTR), cease to flow, gauge boards and other surveyed points — each with its level in the survey's datum, on the gauge (`rl_lgh`) and in AHD where known, current until a later adoption supersedes it (the old row stays) — and each change made to the logger's offset. Written only by `meganet.level_survey_apply()`. **Editors only**. |
| `meganet.level_survey_apply(uuid, jsonb, text)`, `meganet.level_survey_return(uuid, text)`, `meganet.level_survey_decision` | The administrator's decision (`0060`). `apply` takes the changes ticked — a gauge zero (a new `station_gauge_survey` row from the survey's date, the open one closed the day before, never behind a later one; the station's stamp moves so an open editor reloads), points, offset corrections — in one transaction; `return` sends a survey back with why. **Administrators only** (`42501`, detail `administrator`). Every decision, with each change's before and after, is a row of `level_survey_decision`: station history (`0056`) logs the station's own columns, and gauge zero is not one. |
| `meganet.level_num(jsonb)` | A reading as a phone sent it — a JSON number, or a string holding one — as numeric, else null (`0060`). Internal. |
| `meganet.station_feature_kind` | What a station's site feature can be (`0061`): the orifice outlet, inspection pit, benchmark, gauge board, crest gauge and *other point* as `Point`, the orifice run, cable run, access track (`0067`) and *other line* as `LineString`, whether it has to be named (the two *other*s), its order and a sentence. A new kind is an insert. Public, like every vocabulary. |
| `meganet.station_feature` | Where a station's ancillary features are (`0061`): station, kind, name, note, `geom` — GeoJSON, longitude first, WGS84, seven places, nothing but `type` and `coordinates` (a check over `station_feature_geom_problem()`) — `placed` (`map`, `gps`, `typed`, `mixed`) and the GPS's `accuracy_m`, who added and last changed it, and a soft delete. The kind and the shape are tied by a foreign key over a generated `geom_type`, so a benchmark cannot be a line however it is written; two live features of one kind at a station do not share a name. **Editors only** (RLS hides tombstones); nothing for `anon`. See **Site features**, below. |
| `meganet.benchmark_extract`, `meganet.bureau_benchmark`, `meganet.station_benchmark` | The Bureau's benchmarks (`0101`): HDB's *Benchmark Details* report for its Queensland river height stations as printed — which report (one row, with the reader's meta), and every benchmark, keyed on the bureau number like the flood peaks: the station's name and basin as HDB has them, the mark's level and datum, what it is and where, and the comments. The view puts each on its live station with the gauge zero in force and `on_gauge_m`, the level less that zero where both are AHD or both State. **Editors only** — a benchmark's description is not for the open internet — and the report lives in the private repository. Written only by `load_benchmarks_doc()`. See **The Bureau's benchmarks**, below. |
| `meganet.station_benchmark_public`, `meganet.benchmark_mark(text)` | The same benchmarks **in numbers, for anybody** (`0102`): each live station's marks in the order printed — the mark's number where its description gives one (`benchmark_mark()`: PSM, SSM, PM, SD, CGC or a numbered BM), its level and datum, the gauge zero in force and `on_gauge_m` where the datums agree, and the day the report was printed. No description, no comment, not HDB's spelling of the station's name. **Public** — deliberately not `security_invoker`, as `0023`'s chart views are not, its twelve columns fixed and checked when `0102` applies; read by the agent API's `GET /api/v1/stations/{id}/benchmarks`. |
| `meganet.station_benchmark_entry`, `meganet.station_benchmark_entered`, `meganet.station_benchmark_entry_save(jsonb)`, `meganet.station_benchmark_entry_remove(uuid)` | Benchmarks **an editor enters** for a station (`0110`), beside the Bureau's: level, datum (the report's four, `GH` for a level on the gauge itself, or `OTHER` named in `datum_other`), what the mark is and where, comments, the day surveyed, where the figure came from, and who entered and last changed it. A table of its own, keyed on the station's id, so `load_benchmarks_doc()` cannot touch a row of it. The view is the ones still standing on live stations, with the gauge zero in force and `on_gauge_m` by `0101`'s rule (a `GH` entry is its own level on the gauge). **Editors only**, read and write; writes go through the two functions, and removing one stamps `removed_at` rather than deleting it. Not published, not in the agent API. See **The Bureau's benchmarks**, below. |
| `meganet.a2plan_site` | What a repeater site needs before it carries ALERT2, for the ALERT2 Transition Plan (`0065`): `fit` (a fit-out only), `retrofit` (power, antenna, enclosure, earthing, access) or `rebuild` (the structure), one row a station, who set it and when; no row is "not assessed". **The plan's list only** (`0076`; `0065` gave it to administrators), everybody on it seeing the same answer; nothing for `anon`, or for an administrator or member who is not on the list. |
| `meganet.a2plan_scenario` | A saved ALERT2 Transition Plan scenario (`0065`): the card's settings (a JSON object of at most 64 KB the app checks again on load), a name, notes, `shared`. **Private to its author until shared, then everybody's on the plan's list to see** (`0076`; the select policy and `a2plan_read()` say the same); only its author changes or removes it. One author leaving the list leaves their shared scenarios shared and their private ones unseen. |
| `meganet.a2plan_member` | Who sees the ALERT2 Transition Plan (`0076`): one row a person, `nominates` (may change the list), who added them and when. The owner nominates, starting with themselves (`select meganet.a2plan_member_save('their address', true)` from the SQL editor, a direct connection); being an administrator gives nothing here. **RLS on, no policy and no grant**: read through `a2plan_read()` and `whoami()` (`a2plan`, `a2plan_nominates`), written through the two functions below. |
| `meganet.is_a2plan_member()`, `meganet.is_a2plan_nominator()` | The list's two questions (`0076`), the shape of `is_admin()`: anon never; the service key and a direct connection always; an authenticated caller when it is on the list (and, for the second, may nominate) **and an approved account** (`is_member()`), so a decline takes the plan with it at once. Every door of the plan and both select policies ask the first. |
| `meganet.a2plan_read()`, `meganet.a2plan_site_set(text, text)`, `meganet.a2plan_scenario_save(uuid, text, text, boolean, jsonb)`, `meganet.a2plan_scenario_delete(uuid)` | The plan's four doors (`0065`), the plan's list only (`0076`). `read` answers every site condition, the scenarios the caller may see, each with who set it, and the list (`people`: who, address, may nominate, you, added when and by whom); `site_set` sets or (with null) clears one; `scenario_save` makes one (no id, private unless asked) or changes the caller's own (a null argument leaves that field — sharing is `p_shared` alone), refusing anybody else's (`42501`); `scenario_delete` removes the caller's own and answers false for one already gone. `tools/check_alert2_plan.sql` holds all four. |
| `meganet.a2plan_member_save(text, boolean)`, `meganet.a2plan_member_remove(uuid)` | The list changed (`0076`), nominators only (`42501`). `save` puts an account on it by the address it signs in with — an approved one (`22023` otherwise, `P0002` for an address with no account) — or changes whether it may nominate (null leaves that); `remove` takes one off, and is harmless for somebody not on it. Neither takes the last nominator off or takes nominating from them (`42501`). Both answer the whole list. `tools/check_alert2_plan.sql` holds them with the doors. |
| `meganet.team` | A team tasks are handed to (`0095`): a name (unique, case aside), the maintenance hub it looks after (`hub_id`, one team a hub — what SoRT's hand-off names), and `hands_out` — whether its members give tasks to any team and see every task (the SoRT Forum). Seeded with a team per hub, named like it, and Property Services, Radio licensing, SoRT Forum, OTE and ID — names only. **Member-only**: its name, hub and flag are read by approved accounts (`is_member()`), so a task can say which team has it; made and changed by administrators through the doors below. |
| `meganet.team_member` | Who is on a team, and who of them owns it (`0095`): one row a person a team, who added them and when. An administrator names owners; an owner adds and takes off members, by the address of an approved account. **Private: RLS on, no policy and no grant** — a roster is seen by administrators, that team's owners and its members, through `teams_read()` and `whoami()` alone; names to all of them, addresses to owners and administrators. |
| `meganet.task` | A job (`0095`): a station (none only for a general task; a station a load removes leaves it stationless), a title, details, the team it is handed to (none is *unassigned*), a status — `open`, `in_progress`, `waiting`, `done`, `cancelled` (`closed_at` set by the last two) — an optional due date, who made it and when, where it came from (`floodnet`, or `sort` with the forum's `source_date`) and `source_ref`, unique where there is one (`sort:<session>:<ref>`), so a job handed over twice is made once. **Private**: the select policy shows it to the people who hand out tasks, the members of its team and whoever made it — not to every approved account — and never to `anon`; not in the station document or the agent API. Written only through the doors below. |
| `meganet.task_note` | A task's running thread (`0095`): `created`, a `note`, a `status` change (`from_value` → `to_value`), a `team` change (the teams' names then), or an `edit` (which of its words, station or date) — who and when, never changed. Seen by whoever sees the task (its policy asks `task`'s). |
| `meganet.hands_out_tasks()`, `meganet.my_teams(boolean)` | The two questions (`0095`), the shape of `is_admin()`: may the caller hand a task to any team and see every task (an administrator, or a member of a team flagged `hands_out`, while approved); and the teams the caller is on — or with `true` owns — while approved. The task policy asks both, once a query. |
| `meganet.teams_read()` | Every team's name, hub and flag to an approved account (`42501` otherwise); a roster to administrators and the people on that team (addresses to owners and administrators); how many tasks each has had and the hubs, to administrators; and the caller's own place (`me`: admin, hands_out, on, owns). |
| `meganet.team_save(uuid, text, text, boolean)`, `meganet.team_remove(uuid)`, `meganet.team_member_save(uuid, text, boolean)`, `meganet.team_member_remove(uuid, uuid)` | Teams changed (`0095`). `team_save` makes one (no id) or changes its name, hub and flag — administrators (`42501`); a name or a hub already taken is `23505`. `team_remove` removes one no task was ever handed to (`23503` otherwise). `team_member_save` puts an approved account on a team by its address — or a second address of it, since `0100` — (`P0002` for none, `22023` for one not approved) or makes it an owner or not — an administrator either, an owner members of their own team only; `team_member_remove` takes one off — an administrator anybody, an owner members (not owners). Each answers `teams_read()`. |
| `meganet.task_list(text, boolean)`, `meganet.task_get(uuid)`, `meganet.task_refs(text[])` | Tasks read (`0095`), approved accounts. `list` answers the tasks the caller may see — or one station's, or only those still going — newest first, at most 5,000, without details; `get` one with its details, its thread and what the caller may do (`may`: work, manage, any_team, owns), `P0002` for one not there or not theirs; `refs` which of up to 100 `source_ref`s a task already has, when, and its id only where the caller may open it. |
| `meganet.task_create(jsonb)`, `meganet.task_update(uuid, jsonb)` | Tasks written (`0095`). `create` makes up to 50, all or nothing — an unknown key, a station not in the register, a bad date refuse the lot (`22023`) — any team or none for the people who hand out tasks, their own team for an owner (`42501`); one whose `source_ref` is taken comes back under `existing`, not made again. `update` takes any of `note`, `status`, `team_id`, `title`, `details`, `due_on`, `station_id`: its team writes notes and moves the status (not to or from `cancelled`); whoever manages it — the people who hand out tasks, its maker, its team's owners — also cancels it, hands it to a team they may hand out to and edits it. Every change goes in the thread. `tools/check_teams_and_tasks.sql` holds every door and both policies. |
| `meganet.task_tag`, `meganet.task_tagging` | Tags on tasks (`0118`): a tag's name (1–30 characters on one line, no comma, unique case aside), what it means, a colour from a short list (`blue`, `green`, `amber`, `red`, `purple`, `teal`, `pink`, `grey`), `retired_at` (a retired tag stays on its tasks but is no longer offered) and who made it, as text; and which tasks have which tags. Seeded with **RTS** (Return to service), **QA** (Quality assurance) and **Assessment** (FWIN site assessment). **Member-only**, never `anon`: RLS on, no policy, no grant — read through `tags_read()` and inside `task_json()` (a task's `tags`: id, name, colour, A–Z). A tag change on a task goes in its thread as a `tags` entry (`from_value` and `to_value` its tags before and after, by name). Not in the station document or the agent API. |
| `meganet.tags_read()`, `meganet.tag_save(uuid, text, text, text, boolean)`, `meganet.tag_merge(uuid, uuid)`, `meganet.tag_remove(uuid)` | Tags read and changed (`0118`). `tags_read` gives an approved account every tag (`42501` otherwise) — name, meaning, colour, retired — and to administrators how many tasks have each (`tasks`, `live`) and who made it. A task's tags are set through `task_create()` and `task_update()`'s `tags` (the whole list as it is to be: names, or `{name, meaning, colour}`; a name nobody has used makes a new tag; at most 12) by its team or whoever manages it. `tag_save` with no id makes a tag — anybody tasks are for (`may_tag()`); with its id renames, re-words, recolours and retires or brings one back — administrators (`42501`); a name already a tag's is `23505`. `tag_merge(from, into)` moves every task with the first to the second, each thread saying so, and removes the first; `tag_remove` removes one no task has (`23503` otherwise) — both administrators. Internals, granted to nobody: `may_tag()`, `tag_resolve(jsonb, text)`, `task_tag_names(uuid)`, `tag_name_clean(text)`. `tools/check_task_tags.sql` holds all of it. |
| `meganet.push_subscription` | A device an administrator turned notifications on for (`0066`): its Web Push endpoint — at Apple's, Google's, Mozilla's or Microsoft's push service and nowhere else (a check) — its two keys, the VAPID key it subscribed with, what it calls itself, what it has been told up to (`told_through`), a test asked for, and the push service's last answer. One row a device whoever turned it on last; ten a person. **RLS on, no policy and no grant**: reached only through the functions below. |
| `meganet.push_subscribe(text, text, text, text, text)`, `meganet.push_unsubscribe(text, bigint)`, `meganet.push_test()`, `meganet.push_mine()` | The page's four doors (`0066`, `push.js`). `subscribe` and `test` are administrators' (`42501` for anybody else); a key other than the server's is `22023`, a server with none yet `55000`. `unsubscribe` (by endpoint, or by id from the list) and `mine` are any signed-in account's, for its own devices only; `mine` also says the key, when the sender last ran, and — to an administrator — what is waiting (the icon's count). |
| `meganet.push_due(text)`, `meganet.push_done(jsonb)`, `meganet.push_waiting()`, `meganet.push_trim(uuid)` | The sender's (`0066`, `worker/push.js`), **`service_role` only**. `due` records the VAPID key and that it ran, then answers each current administrator's device with something new since it was told — an account confirmed, a base station's request, or a test — with its endpoint, keys and message (title, body, the count, the page to open); never a person's address. `done` takes each push service's answer: told up to the run's mark whatever it was, `404`/`410` deleting the row. `waiting` counts both queues as their own lists do; `trim` keeps an account's ten newest devices for `push_subscribe`. `tools/check_push.sql` holds all eight. |
| `meganet.save_station_feature(jsonb, timestamptz)`, `meganet.delete_station_feature(uuid, timestamptz)` | The two doors (`0061`). Any editor. Add (no id) or change (the id and the stamp it was read with, else `PT409`; unmentioned keys kept); refused in words (`22023`) for a bad geometry, a kind that is not one or is the other shape, an *other* with no name, an unknown key, a deleted station, or a point more than 10 km from the station's pin. Delete is soft, with the stamp, and a second delete answers the tombstone. |

Everything is readable by `anon` **except `meganet.reading_raw`, the whole
inspection domain — bar the numbers, which `0023` publishes as views — and the
field photos (`0035`)**, whose pictures and positions show a site's access, its
locks and often a colleague. `reading_raw` holds whatever a device or an adapter actually
sent, unread — a debugging artefact rather than a publication, and the day an
adapter puts a header or a device key in its payload is the day the difference
matters. The inspection tables are withheld for a different reason: the Council
form carries council contacts' names, emails and phone numbers, and inspection
remarks carry site access notes and gate, padlock and logger codes. Landholders'
contact details are not kept at all (`0063`). Approved accounts (`is_member()`)
and `service_role` can read both since `0064` — the people who maintain the
sites need the codes — and only editors write them. The inspection
domain's *vocabularies* — the pick-lists and the form matrix — are public, because
they are the words printed on a blank form and say nothing about a site. So are
the *readings*, since `0023`: `meganet.inspection_chart_visit` and the six
`inspection_chart_*` views beside it carry the numbers a visit recorded and the
date it happened, and no column anybody wrote. The tables under them are as
private as they ever were. The station history (`0056`) is editors-only: the
station is public, but a record of who changed it, when, is a record of people.
So are the level surveys (`0060`) — a benchmark's description and position, a
crew's names — and what a station holds from them; and so are a station's site
features (`0061`), for the same reason: where its benchmarks are, and where a
line runs that somebody might dig through — and the Bureau's benchmarks
(`0101`), what each mark is and exactly where. Teams and tasks (`0095`) are never
`anon`'s either: a team's name is an approved account's to read, its roster
only its own people's and administrators', and a task only its team's, its
maker's and the people who hand out tasks' — some approved accounts are
councils, contractors and other outside users.

Nothing is *writable* by `anon` or by `authenticated`: no table grants either of
them a write verb, and the only ways in are the functions above — see **Writing**
and **Telemetry** below. `0010` re-states that rule rather than bending it: the
obvious way to let an editor attach a photo was `grant insert on
meganet.attachment to authenticated`, relying on the RLS policy `0009` already
wrote, and it is not what happened. Three of the things an attachment row has to
be true about — that its object path agrees with the record it is filed under,
that its object *name* is one the app generated rather than one a phone supplied,
and that `uploaded_by` is the caller — are facts about the request rather than
about the row, and a grant hands all three to the client.

**One thing this schema needs is not in this directory: the storage buckets.**
`meganet.attachment` indexes objects in a Supabase Storage bucket called
`inspections`, `meganet.field_photo` in one called `field-photos` (`0035`), and
`storage.buckets` is Supabase's table rather than ours — so neither is a
migration, for the same reason nothing else here reaches outside `meganet`. Both
are `tools/storage_bucket.sql`: idempotent, safe to re-run, and it asserts at the
foot that each bucket exists, that it is **private**, and that its four policies
are there. Run it once per project after `0010`, and again after `0035`. It is a file rather
than a page of dashboard instructions because the page of dashboard instructions
was tried first (#145) and got half done in silence.

### Two conventions worth knowing before you read the SQL

**`ord` columns.** Every table whose rows become a JSON *array* carries one. The
arrays in `stations.json` are in no natural order — stations are not sorted by
id, sensors are not sorted by `sensor_id`, pass ranges are not sorted by `low` —
so reproducing the document exactly means recording the order rather than
inventing one. `ord` is presentation order, never identity.

**`numeric`, not `double precision`.** A JSON number round-tripped through a
float comes back as `151.49999999999997`, or as `109.0` where the file said
`109`. `numeric` preserves the literal digit for digit. Nothing here does
arithmetic in the database, so the usual reason to prefer float does not apply.

### Loading the station list

Two roads, same destination — both end at `meganet.load_stations_doc()`, both are
a *sync* rather than an append (every row in the document upserted, every row not
in it deleted), and both are idempotent down to `updated_at`: a second run over
the same document changes nothing and restamps nothing.

**One exception, and it is a column rather than a convention.** A station with
`document_managed = false` is a row no document describes — created by a
migration, like `elpro_test` (`0021`, `0022`) — and neither loader may delete it,
nor its sensors, repeater or pass ranges. Everything that came out of
`stations.json` has the flag true and is synced exactly as above. This is the
same shape as `origin = 'form'` on the inspection tables further down: a loader
that owns most of a table must be told which rows it does not own, or the first
row somebody adds by another route disappears at the next load without a word.
`0022` exists because that is precisely what happened to `elpro_test`.

**From the SQL editor, with nothing installed.** The database fetches
`stations.json` from the repo itself, so the 3.5 MB never goes near a browser:

```sql
select meganet.load_stations_from_url();
```

That needs the `http` extension. If it is not enabled the function says so and
gives you the line that fixes it:

```sql
create extension if not exists http with schema extensions;
```

**From a workstation with the repo.** `tools/import_stations_json.py` emits the
same sync as plain SQL — no database connection of its own, so you can read it
before you run it. This is also the path for a database that cannot reach
`raw.githubusercontent.com`, which is the one inside the corporate network:

```sh
python3 tools/import_stations_json.py \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

Then check that what comes back out is what went in:

```sh
psql "$MEGANET_DB_URL" -tAc 'select doc from meganet.stations_json' > /tmp/doc.json
python3 tools/check_stations_doc.py /tmp/doc.json
```

That check is the one that matters. The whole read path rests on the database's
document being indistinguishable from the file, because ~17,700 lines of `app.js`
assume that shape.

### The document is kept

Every page load asks for the whole document, and until `0069` every one of them
built it again from seventeen tables — 4,874 stations, 5.2 MB as sent, 1.6–2.3 s
on the live project by October 2026. Supabase gives `anon` 3 s a statement, so a
busy moment turned it into *Could not load from the datastore: canceling
statement due to statement timeout* and the app fell back to the site's copy of
`stations.json`.

So it is built when it changes, not when it is read. A statement-level trigger
(`stations_doc_touch`) on every table the document reads notes the transaction
in `stations_doc_change`; a deferred trigger on that row builds the document
again as the transaction commits, and the copy commits with the change. A
committed change is never missing from it, the cost is one build per committing
edit rather than one per visitor, and a read is one row (~40 ms locally, where
building was ~0.6 s). Builds take turns on the kept row and each takes its
snapshot after the one before has committed, so two editors saving at once both
end up in it — `tools/check_stations_doc_cache.sql` holds that and the rest.
Inside the transaction that made a change, `stations_doc()` builds the document
as it stands, so a check that edits a station and reads the document back sees
its edit.

**A migration that changes `station_json` or `stations_json` ends with**

```sql
select meganet.stations_doc_watch();
```

which puts the trigger on any table the views now read, takes it off any they
no longer do, and builds the copy. Without it a new list's table would change
without the copy knowing, and a view rewritten over unchanged rows would leave
the copy as the old view built it. `check_stations_doc_cache.sql` fails on the
first. Anything that changes the stations with triggers off (a restore, or
`session_replication_role = replica`) ends with
`select meganet.stations_doc_refresh();`.

## Writing

Added by `0004_station_writes.sql`, for the station editor. Four things about it
are worth knowing before touching any of it.

**There are exactly two ways in, and they are functions.** `save_station()` and
`delete_station()`. `0056`'s `restore_station()` undoes a delete and then calls
`save_station()`, so it adds no third way of writing a station's fields. No
table grants `anon` or `authenticated` an insert, update or delete, so there is
no `PATCH /station?id=eq.x` to be had. That is deliberate: a
station is a row *plus* its sensors *plus* its repeater *plus* that repeater's
pass ranges, and a repeater whose ranges half-saved is worse than one that did not
save at all. One function call is one transaction.

**A stale write is refused, never merged.** Every call carries the `updated_at`
the editor loaded the station with, and the function rejects it if the row has
moved since:

```sql
select meganet.save_station(
         '{"id":"my_station","name":"…","roles":["field"]}'::jsonb,
         '2026-08-11T02:31:07.221Z'::timestamptz);
```

Omit that second argument and an *existing* station is refused too — an editor
that cannot say which version it started from has no business overwriting one. A
new station is the opposite: it must be omitted, because there is nothing to have
started from. The refusal carries SQLSTATE `PT409`, which PostgREST returns as
HTTP 409, so the app can tell "somebody got there first" from "the network is
down" without reading the message.

**Delete is soft, and undone from the Admin tab.** The row, its sensors, its
repeater and its ranges are all still there — `meganet.station_json` simply
stops carrying it. Since `0056` an editor puts it back with **Restore** on the
Admin tab's **Deleted stations**, which is `meganet.restore_station()`: the
line below, and then the station saved through `save_station()`, so it comes
back only if a save of it would be accepted. The line on its own still works,
as it did before `0056`, held to nothing but 0053's guard and the indexes:

```sql
update meganet.station set deleted_at = null where id = 'the_station';
```

Note that a *full reload* is a sync, so loading a document that no longer
mentions a soft-deleted station removes it for real; take a snapshot before
reloading if that matters. The history keeps a `removed` row with the whole of
it either way.

**Who may write is the database's decision, not the browser's.** `is_editor()`
answers it: never for `anon`, always for `service_role`, and for `authenticated`
only when the verified email on the request's token matches
`meganet.editor_allow`. `updated_by` is stamped from the same token, server-side —
a field the client fills in is a field the client can forge. The sign-in that
mints that token shipped in `0005_auth.sql` — see **Signing in**, below.

Maintaining the list needs the service key, or psql:

```sql
insert into meganet.editor_allow (entry, note)
values ('contractor@example.org', 'Bruce, until the Mitchell survey is done');
```

### Proving it is refused

The claim that matters is that a browser holding only the anon key cannot write.
Ask it directly — no token, and then a made-up one:

```sh
curl -sS -X POST 'https://<ref>.supabase.co/rest/v1/rpc/save_station' \
     -H 'apikey: <publishable key>' \
     -H 'Content-Profile: meganet' -H 'Content-Type: application/json' \
     -d '{"p_doc":{"id":"probe","name":"Probe","roles":[]}}' -w '\n%{http_code}\n'
```

`anon` holds no `EXECUTE` on either function, so PostgREST answers 404 — "no such
function", which is what it looks like from outside to a caller who may not run
it. A valid session for an address that is not on the list gets 403 and the
message `not authorised to write to the station list`. Either way the station is
not there afterwards:

```sh
curl -sS 'https://<ref>.supabase.co/rest/v1/station?id=eq.probe&select=id' \
     -H 'apikey: <publishable key>' -H 'Accept-Profile: meganet'   # => []
```

The same checks against a local Postgres, where `set local role` stands in for
what PostgREST does per request:

```sql
begin; set local role anon;
  select meganet.save_station('{"id":"probe","name":"Probe","roles":[]}'::jsonb);
rollback;   -- ERROR: permission denied for function save_station

begin; set local role authenticated;
  set local request.jwt.claims = '{"role":"authenticated","email":"someone@gmail.com"}';
  select meganet.save_station('{"id":"probe","name":"Probe","roles":[]}'::jsonb);
rollback;   -- ERROR: not authorised to write to the station list
```

### Keeping stations.json honest

The file in this repo is a copy now, and a copy nobody refreshes becomes a lie.
It is refreshed on a schedule rather than annotated as a dated snapshot —
`.github/workflows/stations-snapshot.yml` runs `tools/snapshot_stations_json.py`
weekly and opens a pull request when the document has moved. By hand:

```sh
python3 tools/snapshot_stations_json.py           # fetch and write stations.json
python3 tools/snapshot_stations_json.py --check   # exit 1 if it would change
```

The Export tab has the same thing as a button, for the operator who wants a copy
before going somewhere without a network.

## Signing in

Added by `0005_auth.sql`. The operational side — how to add a domain, add a
person, or recover when nobody can get in — is `docs/access.md`; what follows is
only the part that lives in the database.

**An unlisted address never becomes a user.** `meganet.auth_user_gate()` is a
`BEFORE INSERT` trigger on `auth.users`, so the refusal happens at the one point
downstream of every route in — including `POST /auth/v1/otp` called directly with
`curl`, which never touches the Data API and so could never have been caught by
anything in the `meganet` schema alone.

GoTrue does not pass the trigger's message back to the browser; the caller gets a
generic "Database error saving new user". That is why the app pre-checks with
`meganet.email_may_sign_in()` and carries its own wording. Do not spend effort
making that `raise exception` message prettier — nobody sees it but you, in the
logs, which is where it is aimed.

**There is no `allowed_domains` table.** #B8 sketched one; `meganet.editor_allow`
had already shipped in 0004 and answers the same question with one column holding
either a whole address or a domain with its at-sign. Two allowlists would be two
places to remove somebody from, and the failure mode of that is somebody being
removed from only one of them.

**`app_user.role` is recorded and enforces nothing.** Everyone is provisioned
`editor`. `is_editor()` asks `editor_allow`, not this column, so setting somebody
to `viewer` today does not stop them writing. The column exists now because
adding it early costs one line and retrofitting identity onto rows that were
written anonymously costs a migration and a guess.

Checking the gate the same way as the write path — `set local role` standing in
for what PostgREST does per request:

```sql
begin; set local role authenticated;
  set local request.jwt.claims = '{"role":"authenticated","email":"someone@bom.gov.au"}';
  select meganet.whoami();     -- may_write true
rollback;

begin; set local role authenticated;
  set local request.jwt.claims = '{"role":"authenticated","email":"someone@gmail.com"}';
  select meganet.whoami();     -- may_write false
rollback;

begin; set local role anon;
  select meganet.whoami();     -- signed_in false, may_write false, no error
rollback;
```

That last one is option (a) in three lines: anonymous is a state the database
answers politely, not one it errors at.

## Telemetry

Added by `0006_telemetry.sql`. Four tables, four vocabularies and one entry point.
The operational half — what a reading is, what retention costs — is in the main
[`README.md`](../README.md#field-station-telemetry); what follows is the part that
only matters if you are reading or changing the SQL.

**There is exactly one write path, and it is `meganet.ingest(jsonb)`.** Same
reasoning as `save_station()`: HTTP POST, MQTT, backfill and manual entry are four
adapters, and four adapters each doing their own validation is four subtly
different ideas about what a timestamp is. It is a plain Postgres function rather
than an Edge Function so that it travels with a `pg_dump`.

```sql
select meganet.ingest('[{"alert_id": 6128, "reading_ts": "2026-08-12T04:15:00Z",
                         "value_raw": 12, "source": "manual"}]'::jsonb);
```

An array, an object with a `readings` array, or a single reading object are all
accepted. Envelope keys — `source`, `protocol`, `path`, `received_at`, `keep_raw`,
and since `0050` `freq_mhz` — are defaults that any row may override, so one batch
can carry a mixed archive.

**A bad row and a bad envelope get different answers, on purpose.** A row that
fails validation comes back as `{"i": 4, "why": "…"}` with the rest of the batch
stored — a station sending one bad reading must not cost the other 287. A payload
that is not a readings array at all raises SQLSTATE `22023`, which PostgREST
returns as HTTP 400, because that is the caller misunderstanding the contract.

**`addr` is generated, and it is the identity.** `a:6128` for an ALERT address;
`s:541155/level` for a satellite or cellular station, which has no ALERT address
and reports under its station number with a channel naming the sensor. It is a
stored generated column rather than something the caller supplies so that it
cannot disagree with the columns it is built from, and the primary key
`(addr, reading_ts, value_raw)` hangs off it. That key **is** the deduplication:
`insert … on conflict do nothing`, and the copy that lost bumps `dup_count` and
appends its path to `dup_paths`.

**An ALERT address's copies are a window, not an instant (`0096`, #232).** A
legacy ALERT frame carries no time: whoever hears it — a Pi, the browser, an
ALERT2 concentrator — stamps it on arrival, and the copies of one burst come by
different routes seconds apart, so the exact key never matched them (5.9 % of
three days' ALERT readings were stored twice). For a reading with an
`alert_id`, whichever protocol carried it, `ingest()` first looks for one with
the same `addr` and `value_raw` within `app_meta`'s `alert_copy_window_s` (8)
either side of its time; if there is one, this copy is counted on it as above.
8 s is wider than any relay measured (none 8–10 s apart across channels) and
narrower than any station's repeat (none under 10 s on one channel in a week);
`0` turns it off. A call carrying an ALERT address takes one transaction lock
before its first row, so two receivers posting one burst at once take turns
rather than both storing it. ALERT2 self-reports and station-number readings
carry the station's own time and keep the exact key.

**ELPRO ALERT2 relay readings: one per transmission, copies counted (`0097`,
`0098`).** `0097` took an ALERT2 set the gateway sent again with the same
`AlertTimestamp` and value, minutes or hours later, for a republish and removed
it. That was wrong — the bench stations transmit on their own rhythm (Station
1000 every 15 minutes, 1001–1003 about hourly) and their stamps simply do not
move — and `0098` puts those readings back, from `reading_raw`, through
`ingest()`. What it keeps out is only what does repeat: the same stamp and value
within 10 s of the slot's last reading is a copy, counted on that reading's
`dup_count`, and a message with the same bytes as an earlier one (a retained
hand-over or a redelivery) is not a message of its own — a row one stored for a
copy is removed, and its other rows are re-linked to the original. It also puts
back the legacy `Alert1` reports a bridge restart cut short (the bridge's own
rule, walked over the whole feed), and rebuilds `reading_hourly` and
`reading_daily` for the buckets it changed. The bridge has followed the same
rule since 3 November (`bridge/src/resends.js`).
`tools/check_alert2_restored.sql` proves the two together.

A station that transmits both ways has two addresses, and they do not deduplicate
against each other. That is correct — they are two transmissions — and it is the
thing `path` and `dup_count` exist to make visible.

**How the kept copy was heard rides on the reading (`0050`).** `freq_mhz`, and the
signal in whichever terms the receiver measures it: `rssi_dbm` from a radio or an
ERT-A2, `level_dbfs` from an RTL-SDR (which is not calibrated in dBm, so its level
compares only within one receiver at one gain), and `snr_db` — over the receiver's
own noise floor — from either, the one figure comparable between receivers. They
describe the copy `path` names; a further copy's path goes to `dup_paths` and its
signal does not, because per-copy detail is `meganet.reception`'s (`0047`). They are
also the one part of a reading that never costs it: a value that is missing, not a
number or implausible is stored as null by `meganet.as_num_within()`, where a bad
`value_raw` or `unit` refuses the row with a sentence. Note that `channel` is not a
radio channel — it names the sensor behind a station number — and `quality` is what
the source asserts about the value, not how loud it was.

**`station_id` is never taken from the payload.** It is resolved by
`meganet.resolve_station()`, which answers only when exactly one live station
carries the address. 604 of 5,122 ALERT addresses are shared; guessing between
them would invent a fact. There is deliberately no foreign key on the column
either: a reading from a station Flood-Net has not been told about yet is precisely
the reading that must not be dropped.

**`value_raw` is `numeric`, not the `int` #75 sketched.** A satellite or cellular
station has no counts to send and posts an engineering value directly; an integer
column would mean either losing the decimals or inventing a scale factor. An ALERT
count stored as numeric is still exactly that count, and `numeric` equality is
what makes `1.0` and `1.00` deduplicate.

**Rollups store sums, not means.** A mean cannot be re-aggregated — averaging
twelve hourly means gives the wrong day whenever the hours have different counts —
so `raw_mean` is a generated column over `raw_sum / n`, the day is built from the
hours, and the daily rollup stays exact after the readings behind it are deleted.

**`roll_up()` will not touch a bucket past the retention horizon.** Recomputing a
bucket whose readings have been half-deleted would overwrite a rollup that was
correct when it was made. It reports how many it skipped. A backfill older than
the window still lands in `meganet.reading` and is queryable until the next
`retain()`; it just does not rewrite history it can no longer see whole.

**Indexes, because they are a real fraction of the database's size.** The primary key
covers `(addr, reading_ts)`. `received_at` and `reading_ts` get BRIN indexes —
both are effectively insert-ordered, and both are only ever used for the whole-
range scans `roll_up()` and `retain()` do, so BRIN is kilobytes where a btree
would be tens of megabytes. Two partial btrees finish it: `(station_id,
reading_ts)` for "what did that site report last night", and one over the
unresolved rows for the backfill, which is tiny by construction because resolving
a row removes it from the index.

**Who may call it.** `meganet.is_editor()` — the same allowlist as the station
editor, deliberately, because the README already argues against two lists to
remove somebody from. `anon` holds no `EXECUTE`: a grant there would make a table
heading for millions of rows writable by anyone holding a key that is committed to
a public repo. `ingest_http()`, added by `0007_ingest_http.sql`, is the one
narrow exception — see below.

**The newest reading of every address is a view, `meganet.reading_latest`
(`0057`).** "What is every gauge saying now?" is `DISTINCT ON (addr)`, which
PostgREST cannot say, and which written out plainly reads every row the table
holds to keep one per address. The view walks the primary key instead — the
first address, then each next one after it, an index probe each (a recursive
CTE, the "loose index scan" Postgres does not do by itself) — and makes one
backward probe per address for its newest reading. Two probes per address,
however many readings there are: over 600,000 readings on 600 addresses it
answers `anon` in about 20 ms where `DISTINCT ON` takes 470. Newest is the
latest `reading_ts`, the device's own time; of two at one instant, the later
`received_at`. It is public like the readings under it, `security_invoker` so
their RLS answers, and it leaves out the bookkeeping (`dup_paths`, `raw_id`,
the ingest point). The rollups could not stand in for it: they are only as
fresh as the last `roll_up()`. The agent API's `GET /api/v1/readings/latest`
is what reads it; `tools/check_reading_latest.sql` proves it.

### Proving it

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_ingest.sql
```

48 checks, one per line of #75's acceptance, in a transaction that rolls back — so
it is safe against the live database, including the rollups and the retention
watermark it moves. It prints a row per check and exits non-zero if any fail,
which makes it usable from a workflow as well as by hand.

Run it after applying `0006`, and again after touching anything in it.

## HTTP ingest

Added by `0007_ingest_http.sql`, reshaped by `0012_base_station_tokens.sql`. A
field station's readings reach the database without anyone holding an editor
session — the operational side, with a working `curl` and how to mint and revoke
a token, is [`docs/ingest-http.md`](../docs/ingest-http.md); what follows is only
the part that lives in the database.

**A token belongs to an ingest point, not to a station.** One token is minted per
base station, gateway or bridge — the place where radio, satellite or serial
becomes TCP/IP — and it writes readings for every station that ingest point can
hear. Per-station tokens do not scale past a pilot and were never actually
enforced: `ingest_http()` has never read `station_id`, `alert_low` or
`alert_high`, and `ingest()` has always resolved each reading in a batch on its
own address, so one POST covering forty stations is the shape this endpoint was
built for. What `0012` changed is the vocabulary and one promise made in it —
see **Ingest points**, below.

**`POST /rest/v1/rpc/ingest_http`, not `/rest/v1/rpc/ingest`.** `ingest()` stays
exactly as `0006` left it — `anon` holds no `EXECUTE` on it, ever.
`ingest_http()` is a separate, narrower door: it is the only function this
migration grants to `anon`, and calling it does not hand out any other
capability. It checks a device token, then makes the one `ingest()` call the
token authorised.

**Not `Authorization: Bearer`.** PostgREST verifies that header as a JWT and
answers 401 for anything that fails to parse as one — before a request ever
reaches Postgres. A per-device opaque token sent that way would be refused
unconditionally, valid or not, and there is no Edge Function in front to
intercept it (same choice `0006` already made for `ingest()`). The token travels
in `X-Ingest-Token` instead, a plain header PostgREST passes straight through.

**The token is checked in SQL, not by switching Postgres role.** A literal
per-device role needs PostgREST to `SET ROLE` from a JWT's `role` claim, and
minting real per-device JWTs means holding this project's JWT secret in the
database — a bigger and riskier thing than this ticket's effort budget. Instead,
`ingest_http()` checks the token against `meganet.ingest_token` and, only if it
is live, sets a transaction-local flag (`meganet.ingest_authorized`) that
`meganet.is_editor()` now also accepts from `anon`. Nothing else can set that
flag — it is set inside a `security definer` function `anon` has no other way
to reach into — and it cannot outlive the request, because PostgREST runs each
call in its own transaction. The practical result is the same as a scoped role:
a device token opens exactly one door and nothing selectable behind it.

**Only the hash is stored.** `meganet.create_ingest_token()` generates the
token from `gen_random_uuid()` (core since PostgreSQL 13, drawn from the OS's
CSPRNG), stores `sha256(token)` hex-encoded, and returns the plaintext exactly
once. There is no second copy anywhere; a lost token is a new one, not a lookup.

**Revoking is one `update`, and takes effect on the very next call** —
`ingest_http()` checks `revoked_at` fresh every time, so there is no cache or
token lifetime to wait out:

```sql
update meganet.ingest_token set revoked_at = now() where label = 'Mt Stuart base';
```

**Batch size is capped at 1,000** readings per call, returned as a clear `22023`
(HTTP 400) rather than a request that times out instead.

### Ingest points

`0012_base_station_tokens.sql`. Three things changed, none of them the wire
format: a logger already in the field keeps working, unmodified, across this
migration.

**`ingest_token.station_id` became `host_station_id`, and its meaning inverted.**
It was "the station this logger reports for" — a constraint. It is now "the
station where this ingest point physically lives" — a location, null for a
gateway that is not at a station. Renamed rather than recommented, because
`0007` promised that scoping a token to one station was "one `update` away and
never a migration", and acting on that promise is precisely what would break a
base station. `alert_low`/`alert_high` remain, still unenforced, but they are one
contiguous range and that is not the shape of what a base station hears. Real
coverage rules need a set, and a table of their own.

**Every reading records the ingest point it came in through.**
`reading.ingest_token_id` and `reading_raw.ingest_token_id`, null for a backfill,
a manual edit or anything else that did not arrive holding a token. Under
per-station tokens "which token wrote this" was answered by the station; under
one token for forty stations it is not answerable at all, and it is the question
that makes a shared credential safe to operate:

```sql
-- What did this ingest point write, and for which stations?
select t.label, r.station_id, count(*), max(r.received_at)
  from meganet.reading r join meganet.ingest_token t on t.id = r.ingest_token_id
 where t.label = 'Mt Stuart base'
 group by t.label, r.station_id order by 3 desc;
```

`ingest()` is untouched: `ingest_http()` publishes the token's id as a
transaction-local setting beside the authorising flag it already set, and the two
columns default from `meganet.current_ingest_token_id()`. The setting is a record
and not a permission — anything able to forge it could forge
`meganet.ingest_authorized`, and that is the one deciding whether a write happens
at all. The column sits on a world-readable table, which buys the anon key the
knowledge that two readings shared an ingest point; it is a surrogate id naming
nothing, the labels and hashes are in a table with no policy for any verb, and
`stations.json` has always published every station, repeater and base anyway.

**"Which stations have gone quiet" moved from the token to the station.**
`ingest_token.last_used_at` says the base is alive and cannot say more (and, since
`0089`, to the minute: it is stamped at most once a minute): it moves
identically whether one station of forty stopped transmitting or none did. So
`ingest_http()` unpacks each batch into `meganet.station_status` — the same place
the MQTT bridge reports to — and `meganet.station_health` answers for both paths.
`last_seen_at` moves for every address in the batch, including one whose reading
was rejected, because a logger with a dead clock is still on the air and the
fault that needs a person is the clock rather than the silence; `last_reading_at`
moves only for rows actually stored. Since `0052` `last_seen_at` is *when it was
heard* — the reading's own time, no later than now — not when the batch arrived, so
a base station posting a weekend's backlog, or an RPi ALERT site survey back on a
network, fills history without making every station in it look heard today. A dead
clock's time says nothing about when, so a reading with none, one `ingest()` refuses
(before 1990, more than a day ahead) or one over 90 days old in a batch not marked
`"source": "backfill"` (an RTC reset to 2000) still counts as heard now. Where an address resolves to no one station
— 604 ALERT addresses are shared — the row is keyed `a:<address>` or
`s:<station number>`, which is the identity we have rather than a guess.

`station_status.online` is nullable from this migration. It is what a *broker*
said, and a radio station relayed over HTTP has no connection to have an opinion
about; leaving it `not null default false` would have read as "offline" for every
station a base station reports for. Null now means nothing has ever told us.

**The bookkeeping cannot cost a reading.** The `station_status` update runs after
`ingest()` has returned and inside an exception block: a batch that was accepted
must not be lost to a failure in the record of it. A failure there is a `warning`
in the server log naming the token and the SQLSTATE, and a `200` for the device.

### A base station that asks for its token

`0048_ingest_token_requests.sql`. Minting on the Admin tab (`0046`) still left a
68-character token to carry to a Raspberry Pi, or a browser that had to sign in by
email code before it could mint one itself. So the device asks instead — RFC 8628's
device grant, the way a television signs in — and an administrator signed in
anywhere approves it.

**The device makes the token; only its hash arrives.** It draws `mgn_` and 64 hex
characters from its own CSPRNG and sends them in `X-Ingest-Token` to
`request_ingest_token()`, exactly as it will afterwards to `ingest_http()`. The
request keeps `sha256(token)` — the hash `ingest_token` keeps — and approving copies
that hash into a new `ingest_token` row. No plaintext waits in the database to be
collected, a lost response cannot lose the token, and the device's next call simply
works. That is why approval does not go through `create_ingest_token()`, which makes
a token of its own. The shape is enforced (`^mgn_[0-9a-f]{64}$`).

**The code is for matching.** The administrator sees every waiting request and
approves by pressing a button; the code the device shows — eight of RFC 8628's
twenty consonants, `XXXX-XXXX`, from `gen_random_uuid()`'s CSPRNG without modulo
bias — is how they know the request they press is the device in front of them. A
partial unique index means two waiting requests never show the same code.

**Asking is open, and bounded.** The device's three calls are granted to `anon`: a
request lasts 30 minutes, at most 20 wait at once (`PT429`, HTTP 429, beyond that),
a description is at most 4 KB, and until approved the token opens nothing. A retry
while it waits answers the same request and code; a token that has asked once and
been denied or expired cannot ask again (`23505`) — the device makes a new one.
Withdrawing deletes a waiting request outright (`0053`, so request-then-withdraw in a
loop leaves nothing behind) and answers `withdrawn`; a decided request is left alone
and the answer is its status (`0058`). The status call answers only about the caller's own token and never names the
approver. Requests a day past expiry, and decisions a month old, are swept by the
next request.

**Approving** labels the token with the device's name unless the administrator gives
another — unique among live tokens, as `0046` requires — and takes the station the
device named as its `host_station_id` unless told otherwise (`''` is none).
`p_replace_token_id` revokes a live token first, in the same transaction, for the Pi
that was reflashed and asks under the name its old token still holds.

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_ingest_token_requests.sql
```

38 checks in a transaction that rolls back. The operational side — what the Admin
tab shows and what a Pi does — is [`docs/ingest-http.md`](../docs/ingest-http.md).

### Base stations checking in

`0049_base_stations.sql`. Once a base station posts, Flood-Net knew it only by what
it sent — readings, what each receiver is (`0045`), what it heard (`0047`).
Whether it was healthy, and changing anything on it, both meant somebody going to
it. The Base Stations tab does both from here, and **Flood-Net still never connects
to a base station.**

**The station calls in.** `base_station_checkin(payload)` is granted to `anon` and
checked by `ingest_token_id()`, like `report_ingest_point()`: the same door and
the same token as the readings, so it works behind any NAT or cellular modem and
nothing listens on the station. Each check-in upserts `base_station` — the
software and version, `mode`, how often it checks in (`idle_s`, held to 30–900),
a heartbeat of at most 2 KB, and the whole status (at most 16 KB) when it sends
one; a check-in without a status keeps the last. It answers when to check in
next: `idle_s`, **5** while `watch_until` is in the future (an administrator has
it open — `admin_base_station_watch()`, three minutes at a time), **2** while
more requests wait than one check-in carries, `null` for a station that said
`off`. And the team keys' hash, the station's label, and the time.

**What may be asked is a short list, checked twice.** `base_station_verb_check()`
allows `status`, `log` (1–400 lines), `config.set`, `device.restart`,
`device.rescan`, `device.forget`, `send-now`, `stations.refresh`, `agent.restart`,
`reboot`, `update.check`, `update.install`, `update.auto` and `access.sync`, with
their arguments, and the station holds itself to the same list again.
`config.set` may not touch `web`, `remote` or `version`, nor any `meganet` key but
`enabled` and `receptions` — so no request can take the token, point the readings
elsewhere, set the station's web password or widen what Flood-Net may ask. Nothing
on the list is a shell, a file or a credential.

**A request is handed over once and answered once.** `admin_base_station_command()`
refuses a station that never checked in, a revoked token, and a station that does
not manage; queues the request for ten minutes; refuses the 21st waiting (`PT429`);
and starts the five-second check-ins. The check-in hands over up to ten, oldest
first (`for update skip locked`), marking each `sent` so it is never handed over
again, and takes the answers to its own requests only (`done` or `failed`; a
result over 64 KB is kept as `{"truncated": true}`). A request nobody collected
reads as `expired` — worked out from `expires_at`, not stored, as in `0048`. A
waiting one can be cancelled; a sent one cannot be called back. Requests 90 days
old go at the station's next check-in.

**The station decides how much.** `mode` is whatever the station said: `manage`,
`report` (nothing handed over; anything waiting fails with the reason, and asking
is refused), or `off` (said once, and no next check-in). Nothing here can set it.

**Team keys are public keys, fetched.** `base_station_key` holds the SSH public
keys an administrator adds (`admin_base_station_key_add()` checks the type, the
blob against its type, RSA ≥ 2048 bits, and fingerprints it exactly as `ssh-keygen
-l` does) and takes off (`removed_at`, kept as the record). `base_station_keys()`
serves the live ones, with whose each is, to any live token — a station installs
them only if its owner turned that on, on the station — and every check-in
answers their hash (`base_station_keys_hash()`), so a station that takes the list
notices a change within a minute.

**What its radios hear** (`0068_base_station_spectrum.sql`). A check-in may carry
`spectra`: a row per SDR stick, the strongest each bin of its spectrum was since
the last check-in, a byte a bin in half-dB steps over the row's floor, base64.
The check-in keeps them in `base_station_spectrum` — at most eight a check-in,
one a stick in four seconds — and never fails over one: a row that is not
base64, has a number that is not one, or falls outside the table's checks is
left out. Rows two days old go at the station's next check-in with spectra.
`admin_base_station_spectrum(id, hours, since)` folds the last 1–48 hours into
at most 360 slices (ten seconds an hour shown), each bin the strongest it was,
and adds the receptions the station sent in the same slices by frequency —
bursts, decoded, ALERT2, best signal — for the tab's waterfall; `since` asks
for the slices from then on, so an open panel polls for minutes, not the day.

**Channel by channel** (`0081_base_station_channels.sql`).
`admin_base_station_channels(id, days)` answers what the station heard on each
frequency, from the reception rollups rather than the receptions (a week of Test
Bench took 14 s of `reception`, past PostgREST's 8, and 1 s of
`reception_hourly`): per frequency and protocol, heard, decoded, undecoded, SNR,
the hours it was heard in, a day a row, its receivers, and its IDs put down to the
register's nearest station — within 400 km, beyond (another network's station with
the same ID: Test Bench heard IDs the register gives to Victorian gauges), or
none. Only IDs decoded three times count: one decode can be a corrupted copy that
passed its checks. With them, the register's repeater pairs and listed
frequencies and how far each station is, so the tab can say what is expected on a
channel; the ACMA's licences are the tab's, from `data/`.

**Steady signals, and what comes in through each**
(`0111_base_station_steady_signals.sql`). The waterfall's rows are each the
strongest a bin was in a minute, kept two days — the wrong fold, and too short,
for telling a carrier that never leaves from a busy channel.
`roll_up_spectrum()` folds each closed hour of a stick's rows into
`base_station_spectrum_hourly`: per bin, the level it was at or above in nine
rows of ten and the median, a row per stick *and tuning*, so a band that moves
with a retune can be told from one that keeps its frequency. Ninety days kept.
`admin_base_station_bands(id, days)` hands the hours to the tab, which finds the
bands and says what each probably is (`base-station-bands.js`).
`admin_base_station_ingest(days)` is every base station's ingest from the
reception rollups: messages and stations by protocol, the register's, the ones
only it hears, per receiver and per day — and since `0112` each counted station
by name, ALERT2 by repeater path, and each day's heard and station counts, for
the tab's breakdown (the grouping is done in the browser, which holds the
owners). Since `0124` each counted station also carries its decoded
messages a day, so a breakdown row opens out into its stations with a bar a day.

**Told when one goes offline** (`0113_base_station_mail.sql`).
`send_base_station_mail()` runs every five minutes (pg_cron
`meganet-base-station-mail`, two minutes after the findings' own run) and emails
the administrators — at `mail_address()`, through `0062`'s `account_mail_one()`,
so nothing goes until Vault holds `resend_api_key` — about each open
`base-station-quiet` finding whose station has not checked in for
`base_station_mail_after_min` minutes (`app_meta`; 30, held to 5–1440), and
again when that finding clears and the station is checking in. `base_station_mail`
remembers which findings were told (one row each: `down_told_at`, `up_told_at`),
so each is told once; a station's fourth message in 24 hours is held; a finding
that cleared because its token was revoked, or over a day ago, is closed without
a word. `app_meta` `base_station_mail` = `off` stops it. The "back" message says
what the station's own status (`recovery`, RPi ALERT 0.23) gives as the reason.
`admin_base_station_mail()` and `admin_base_station_mail_set(on, after_min)` are
the Base Stations tab's switch: **administrators only**; the table has RLS on, no
policy and no grant; the sender is the scheduler's and the secret key's.
`tools/check_base_station_mail.sql` proves it, 26 checks, sending nothing.

**Who reads it:** administrators, through the `admin_*` functions — a status names
the station's addresses and who may log in to it. The tables have RLS on, no
policy and no grant.

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_base_stations.sql
```

60 checks in a transaction that rolls back. What the tab shows, and the protocol
for whoever writes a base station's software, are
[`docs/base-stations.md`](../docs/base-stations.md).

### Health findings

`0059_health_findings.sql`, #215. Station Health and the Base Stations tab said
what was wrong only while somebody had them open, so nothing could tell anybody
(#216). Now the database keeps findings between visits, from two runs, each
where its one definition lives:

- **Stations** (`source = 'stations'`): `.github/workflows/station-health.yml`
  runs `tools/health/report.mjs` every fifteen minutes — the browser's own
  `health-analysis.js`, loaded in Node, over the last week of readings and the
  register, both read with the publishable key. It reports the findings about a
  present condition (silent, repeater-down, area-silence, receiver-silent,
  battery-critical, battery-low, battery-no-charge) to
  `report_station_findings()`, the one call it makes with the secret key. The
  function checks only the shape — a kind, a subject (the analysis' own finding
  id), a severity, a title, evidence under 8 KB — and keeps the record: opens
  what is new, updates what holds, clears what a **complete** report no longer
  names (a capped read clears nothing), and refuses a report older than the last
  accepted. Rules were not ported to SQL: a port was measured against the
  browser on the live week and disagreed where the subtleties decide.
- **Base stations** (`source = 'base-stations'`): `refresh_base_station_findings()`
  on `pg_cron` every five minutes (`meganet-base-station-health`, scheduled by
  the migration where the server has `pg_cron`). A station quiet (warning) or
  offline (critical) by `base_station_state()` — the one definition, which
  `base_station_row()` now hands the Base Stations tab as `state` — and a
  receiver whose decode count has not moved for 6 hours (SDR, ERT-A2) or 12
  (anything else), critical at a day. `health_receiver` remembers each count and
  when it last moved; a receiver on a station that is away is held, not judged.

Every run answers which findings opened, got worse and cleared, and records
itself in `health_refresh`. Cleared rows are kept 90 days.

**Who reads it:** station findings, and when each run last happened, are public
— the readings they come from are. Base station findings are administrators
only (`health_finding_read_admins`), as the base stations are. Nothing a browser
holds can write either table or run either function.

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_health_findings.sql
```

39 checks in a transaction that rolls back. What a person does once — apply the
migration, give the workflow the secret key — is in
[`docs/station-health.md`](../docs/station-health.md#setting-it-up).

`0085_health_cards.sql` keeps, beside the findings, **each station as the tab
shows it** — a card per window (3, 7, 14 days) and station heard, which the same
run reports through `report_station_cards()` and the agent API serves
(`/api/v1/stations/{id}/health`, `/api/v1/health/findings`). The function
upserts only cards that changed, forgets a station only on a complete run, and
refuses a batch from a run older than the last; anybody reads, only the secret
key writes.

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_health_cards.sql
```

19 checks in a transaction that rolls back.

## MQTT ingest

Added by `0008_mqtt_bridge.sql`. The topic scheme, the broker choice and how a
logger publishes are [`docs/ingest-mqtt.md`](../docs/ingest-mqtt.md); running the
subscriber is [`bridge/README.md`](../bridge/README.md). What follows is only the
database's share.

**No new write path for readings.** Postgres cannot subscribe to MQTT, so there
is a process — `bridge/` — that holds the subscription and posts what it receives
to `ingest_http()`, exactly as an HTTP logger does. It holds an ordinary
`meganet.ingest_token` and no service key: three RPCs, and `revoked_at` turns all
three off at once. The bridge is not more trusted than the loggers it relays for.

**The `<station>` topic segment is the bureau station number** (`0020`). It was
the stations.json slug until then, which was a Flood-Net artifact derived from the
station's name: nobody outside this app knows it, and renaming a station moves it
in the one copy — logger firmware — that costs a site visit to change. Sites with
no bureau number (repeaters, radars, base stations — 18 of 3,174) publish under
their station id, resolved by `meganet.resolve_publisher()`. The number is unique
among live stations that have one, enforced by `station_number_unique_idx`,
because a duplicate would make *both* stations unroutable in silence.

**`meganet.station_status` is keyed by whatever identity spoke, until it
resolves.** Same reasoning as `reading.station_id` having no foreign key: a
station that starts publishing before Flood-Net has been told about it is exactly
the one whose silence matters, and a foreign key would refuse to record it.
`station_id` is resolved where the key names a live station and left null where
it does not. Since `0012` this table is no longer MQTT's alone — HTTP ingest
writes here too, keyed by station id or by address where an address resolves to
no one station. From the moment the identity resolves the key is `station.id`
(`0019`), so an MQTT station's row is keyed by its id even though it published
under its number; a row still keyed by a bare number is one the registry cannot
yet name, and `station_status_converge()` folds it when it can.

**`online` is what the broker last said; staleness is computed, not stored.** The
LWT says a station's connection dropped, which is not the same as a station
having stopped reporting — a logger that publishes hourly is offline between
transmissions and perfectly well. So the column records the last thing the broker
told us, `since` moves only on a real state change (a retained message replayed
on every reconnect must not reset "down since 03:14"), and
`meganet.station_health` exposes the minutes since each station last spoke
without picking a threshold. Every station's reporting interval is different; a
constant here would be wrong for most of the network and invisible when it was.
`0012` made the column nullable for the case it did not previously have: a
station relayed over radio and posted by HTTP has no broker and no connection, so
null means nothing has ever told us. `mqtt_status()` coalesces its own value to
false before writing, so nothing on this path changed.

**`meganet.bridge_health` exists so two silences can be told apart.** "No
readings since Tuesday" and "the relay died on Tuesday" look identical from the
front end and need different people out of bed. Counters are absolute totals
since the bridge started, never increments, so a lost heartbeat costs nothing.

**Both tables are world-readable** — #B7 will read them with the publishable key,
the same trade `0002` made for the station list — and the corollary is a rule the
bridge keeps: `detail` carries a short reason string, never a URL, token or
connection string.

**`meganet.ingest_token_id()` is the token check `0007` does inline, factored
out** so the three new endpoints share it rather than growing three opinions
about what a valid token is. It is *not* granted to `anon`: reachable directly,
it would be an oracle for guessing tokens one call at a time. The functions that
call it are `security definer`.

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_mqtt.sql
```

39 checks, one per line of #B6's acceptance that can be answered in SQL, in a
transaction that rolls back. The half that cannot — reconnects, acknowledgement,
no message lost — is `bridge/test/integration.test.js`, which runs a real broker
against the real client with a database that fails on demand.

## Station inspections and maintenance activities

Added by `0009_inspections.sql`. The paper forms in
`archive/Inspection sheets for printing.xlsx` — six station-inspection sheets and
one Council Site Maintenance Tasks sheet — as tables. Epic #78 builds the form
that writes them going forward; epic #122 backfills ~35 years of the same sheets
out of a second workbook. Both write through here.

**There is one form, not six.** `Alert`, `Campbell DataLogger`, `Mace`,
`Gas Only`, `Base Station` and `DataLogger - old` are one family with sections
added, removed or reworded per station configuration — the workbook's own `Index`
sheet says form identity follows the station's telemetry type. So there is one
`meganet.inspection` and one set of section tables.

**"Does not apply" is a row, not a null.** This is the decision the rest hangs
off. `meganet.inspection_config_section` records which sections each
configuration's form actually prints, so a missing row in a section table means
*not recorded* and a missing row in the matrix means *not on this form*. A trigger
on every section table refuses the second case:

```sql
insert into meganet.inspection_gas (inspection_id, existing_cylinder_pressure_kpa)
values ('…a base-station inspection…', 12000);
-- ERROR: the base_station form has no gas section, so this inspection cannot carry one
```

The matrix was read off the six sheets cell by cell, and four entries came out
differently from a prose summary of the same workbook: `Mace` and
`DataLogger - old` print no Data Quality block and no photo checklist,
`DataLogger - old` has no radio section, and `Gas Only` has five sections in
total. Where the two disagree, the sheets win.

**Sixty-one column layouts collapse into one calibration table.** Every sheet
prints its calibration blocks differently, but all of them are the same seven
columns — expected, start, end, result, difference, error, passed.
`meganet.inspection_calibration` is that shape, keyed by `kind`, and
`meganet.calibration_kind` maps each kind to the section it prints under. That
mapping is also how the applicability guard works for a table whose section is a
property of its row rather than of the table.

**Two printed rules are computed rather than read.** "Calibration adjustment
should only be performed if the mean % error after 3 checks is greater than 6%"
is `meganet.inspection_rain_gauge.adjustment_indicated`, a generated column over a
per-visit threshold — per visit, because a threshold that changes must not
silently rewrite what past visits were judged against. The SWR legend beside the
antenna box ("<1.5 = Good  1.5 - 2.0 = Fair  >2.0 = Poor") is
`meganet.inspection_radio.swr_rating`.

**The cross-reference at the foot of every sheet is a foreign key.** Every
inspection form ends with *"sites on departure that are poor or have issues please
complete Flood Warning Council Maintenance Project form"*.
`meganet.maintenance_activity.inspection_id` is that sentence, and the view is the
list of times it was printed and not followed:

```sql
select station_name, inspected_on, parameter, on_departure_label
  from meganet.inspection_needs_maintenance
 where not has_maintenance_activity
 order by inspected_on desc;
```

**Two ways in, and they are functions** — same reasoning as `save_station()`. A
visit is a parent plus up to eleven children, and one whose gas section saved and
whose calibration rows did not is worse than one that did not save at all. No
table grants a write verb to a role a browser can reach. Children are *replaced*
rather than merged, because the form holds the whole record on screen and a merge
makes "I deleted that row" unsayable. The stale-write contract is 0004's exactly:

```sql
select meganet.save_inspection(
         '{"station_id":"…","config_key":"alert","inspected_on":"2026-08-13"}'::jsonb);
-- returns the saved document, which is what meganet.inspection_doc() returns
```

`meganet.form_write()` is worth one look before you trust it: it builds an INSERT
with dynamic SQL so that adding a column to a section table does not mean editing
a save function. Its table list is closed, every identifier goes through
`quote_ident`, and it is granted to nothing — the save functions reach it as
`security definer`.

**Nothing here is readable with the anon key.** The anon key is committed to this
repo and served from GitHub Pages, so "readable by anon" means "published", and
this domain holds council contact details, site access notes and lock codes.
Approved accounts read it (`0064`; editors until then) — the crews who visit the
sites — and editors write it. The vocabularies and the form matrix *are*
public: they are the words on a blank form.

**And, since `0023`, the numbers.** Seven `inspection_chart_*` views publish what
a visit *measured* — battery volts, fade margin, solar current, gas pressure —
with the date it happened and nothing anybody wrote: no remarks, no inspector, no
`comments` column, no Council form, and a soft-deleted visit filtered out. That is
what makes the chart on the station editor card readable without signing in. The
seventeen tables above are untouched: no grant to `anon`, no anon policy, and
`tools/check_inspections.sql` asserts both halves — that the views publish, and
that the records still do not. They are the repo's only views that are *not*
`security_invoker`, because reading past the policy is the whole request rather
than a side effect of it; the head of `0023` argues that at length.

### Proving it

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_inspections.sql
```

90 checks, in a transaction that rolls back, so it is safe against the live
database. Ten of them compare a lookup table against the `Dropdown` sheet's
columns verbatim; eleven check the section matrix against what the six sheets
actually print; fifteen are `0011`'s (below); the rest exercise the guard, the two
computed rules, a whole-visit round trip, the PT409 refusals, and the grants —
both halves, since a schema that refuses the wrong things is as broken as one that
permits them.

### Nine boxes `0011` gave a column to

`0011_printed_boxes.sql`, issues #146 and #148. Both were found by building the
forms rather than by reading the schema, and both were left visible on the form —
in a dashed "Printed on this sheet, with nowhere to record it yet" block — until
this migration.

- **#146, five boxes on two of the six inspection sheets.** The Base Station
  sheet's `Time` is `meganet.inspection.inspected_at_time`; the Mace battery
  block's DP voltage and DP voltage-under-load, for the existing and the
  replacement battery, are four columns on `meganet.inspection_power`. A `time`
  rather than a `timestamptz`, for the reason `0009` gives about
  `inspection_data.at_time`: what the sheet records is a clock reading in a
  notebook.
- **#148, four boxes on the Council sheet.** The Comms and Power panel has three
  sub-columns — Comms, Equipment, Power — and prints a Conditon *(the sheet's
  spelling)* and an Owner under each. `meganet.maintenance_asset` held one pair,
  and `0011` adds `equipment_condition_key`, `equipment_owner_key`,
  `power_condition_key` and `power_owner_key`. The existing `condition_key` /
  `owner_key` keep their names and mean the Comms sub-column on that panel, the
  whole panel on the other two — which is what the paper says, since those two
  print one of each.

**This half was a wrong answer, not a missing one, and that is the part worth
remembering.** The Comms pair was stored as the whole panel's, and the filled
`Council Maint Tasks Mt Kanigan` sheet answers the three Condition boxes
differently — Comms poor, Equipment good, Power good. Digitising that site before
`0011` recorded "the panel is poor" and dropped the fact that only the comms third
of it was. There is no backfill: a row saved before `0011` has the Comms pair
filled and the other four null, and null here means *not recorded* exactly as it
does everywhere else.

`meganet.save_maintenance_activity()` needed no change for the four, and
`save_inspection()` needed no change for the four power columns — both write
section tables through `meganet.form_write()`, which reads a table's columns out
of the catalogue at write time. `save_inspection()` *is* restated in `0011`, for
one column: it writes `meganet.inspection` with an explicit column list. The check
script's most useful assertion is the one about a *second* save, because a
restatement that adds the column to the insert and forgets the
`on conflict do update set` list passes every catalogue check and loses the value
the second time somebody presses Save.

## The historical archive

`0014_inspection_history.sql`, issue #126, the fourth child of #122. Thirty-five
years of inspections — 14,982 of them, back to the 1990s — transcribed into
`archive/QLD All Site Inspections.xlsx` and, until this migration, readable only
in Excel. Without it, `0009`'s history view opens on an empty table for every
station.

The question the migration exists to answer is what a schema designed around the
*current* paper form does with rows recorded on a different one. Both easy
answers are wrong: a parallel set of `historical_*` tables would mean the history
view queries two places, and flattening the history to fit would mean dropping
`telephone socket voltage` because the 2024 ALERT sheet has no such box, and
coercing a fade margin of `>30` to `30`. What it does instead:

- **The historical rows go into `0009`'s own tables.** Where the workbook records
  something the paper form never printed — standby consumption is on 10,942 rows
  and has no column because the modern sheet stopped asking — the column is added
  to the section table it belongs on, not to a table of its own.
- **Every cell keeps its source string**, in `meganet.inspection_measurement`,
  beside the number. `raw` is authoritative. `value` is an interpretation and is
  null wherever the rules did not license one, which is 6,137 of the 151,532
  cells. A `>30` is stored as operator `>`, bound 30, value null — and a check
  constraint stops any later migration quietly rounding it off.
- **A section a form has since dropped stays available to history.**
  `inspection_config_section.printed` is the difference between "this form does
  not have that section" and "this form no longer has that section". 264 real
  readings depend on it: decoder and receiver tests on ALERT blocks from the
  years when repeater sites were written up on the ALERT sheet, and radio
  readings on DATA LOGGER blocks. `meganet.inspection_measurement_off_form` is
  the standing list.
- **A number can be traced to its cell**: sheet, block and row from the visit,
  column from the measurement.

Loading is `tools/ingest/load.py`, which emits SQL and opens no connection of its
own, exactly as `tools/import_stations_json.py` does and for the same reason:

```sh
python3 tools/ingest/load.py \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

It is a sync rather than an append, and re-running it changes nothing. Each
visit's primary key is a `uuid5` of its workbook address, so the same cell yields
the same id on every run on any machine — which is what lets the whole load be
one stream of SQL with nothing read back out of the database. Rows typed into
Flood-Net (`origin = 'form'`) are never touched by any statement in the output.

The section tables are filled afterwards by
`meganet.project_inspection_measurements()`, driven by `meganet.measurement_field`
rather than by the generator — so a mis-mapped field is fixed with an update and
one function call, not a re-extract of a 7 MB spreadsheet.

### Proving it

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_inspection_history.sql
```

78 checks, in a transaction that rolls back. They split in two, and the split
matters: the shape checks build their own data and pass against an empty
database, so they can be run the moment `0014` is applied; the load checks need
`load.py` to have been run and say plainly that they were skipped rather than
passing vacuously. The sharpest of them is the round trip — `>30` goes in and
comes back out as `>30`, not as 30 and not as null — and the one most likely to
catch a future mistake is the comparison of every projected battery voltage
against the measurement it was read from.

## Where a station is

`0027`, and the two questions it answers.

**Which basin.** `catchments[]` has held the Queensland basin vocabulary since
the beginning, but `catchment_ids` on a station was deliberately left empty, and
the top-level README says why: the only geometry in the repo was
`assets/geo/QldBasin_2009Nov_reduced.svg`, a *projected* map pinned to the world
by a least-squares affine fit (`BASIN_GEOREF`, `maps-data.js`) good to a mean of
about 34 km — "too coarse to store as authoritative data", and 100–150 km out
when #84 asked it to draw a boundary over tiles. The same README names the fix:
"populate `catchment_ids` from official basin boundaries."

`data/qld-basins.geojson` is those boundaries, in WGS84, built from the Bureau's
own `QldBasin_2009Nov.kmz` by `tools/build_geo_layers.py`. 786 stations changed:
755 that had no basin now have one, 31 move, and 4 that fall in no polygon keep
the id they had — tide gauges in the water off the mouth of the river they report
for, where the honest geometric answer is "nowhere".

Two fields that sound like each other are not:

| | |
| --- | --- |
| `station.basin` | Free text, from ARRO. BoM's **flood-warning river grouping** — which warning the station is reported under. `"Herbert River"`. |
| `station.catchment_ids` | The **drainage basin** its coordinates are inside. `["black"]`. |

Black River AL is in the Black basin and reported under the Herbert, and both of
those are true. 32 of the 786 changed rows disagree with `basin` for exactly this
reason, so a mismatch between the two is not evidence of a bad assignment. What
is evidence: the point-in-polygon answers correctly for twelve towns whose basin
is not in dispute — Brisbane, Rockhampton, Townsville, Cairns, Toowoomba,
Longreach, Mount Isa, Bundaberg, Mackay, Roma, Charleville and the Gold Coast.

1,419 stations are in no Queensland basin, which is also right: 1,280 of them are
in other states, and this is a Queensland dataset.

**Which hub.** `meganet.hub` and `station.hub_id`, from
`Hub_Boundaries_May_2018v2_Si2.kmz`. Every hub boundary is a coastline, so a
gauge in the water is inside none of them — including the ones at Hawthorne and
Jindalee, fifteen kilometres up the Brisbane River and unambiguously Brisbane's
to maintain. 18 stations are in that position, the furthest 1.34 km out, and the
build tool gives each the nearest hub within 25 km rather than none.

The boundaries are May 2018 and there is no newer set to hand. A boundary that
has moved since is one this data is quietly wrong about.

Rebuild both, and fold the answers back into `stations.json`:

```sh
python3 tools/build_geo_layers.py --kmz-dir ~/Downloads --write-stations
python3 tools/build_geo_layers.py --kmz-dir ~/Downloads --check   # CI
```

The KMZs are not in the repo — 5 MB and 13 MB of somebody else's export. The
tool takes `--kmz-dir` and matches the names loosely, so an upload's hash prefix
does not matter. Everything downstream travels in `stations.json` like every
other station fact: `select meganet.load_stations_from_github();` and the
database has it.

## What the SLS says

`0028`, `0034` for the edition, and `0038` for the second document. The Bureau
writes one "Service Level Specification for Flood Forecasting and Warning
Services" per state, and the network reaches two of them:

| | Document | Edition | Where the Bureau publishes it |
| --- | --- | --- | --- |
| `QLD` | `archive/QLD_SLS_current.pdf` — for Queensland | 3.7, December 2025 | <https://www.bom.gov.au/qld/flood/brochures/QLD_SLS_current.pdf> |
| `NSW` | `archive/NSW_SLS_Current.pdf` — for New South Wales and the Australian Capital Territory | 3.16, December 2025 | <https://www.bom.gov.au/nsw/NSW_SLS_Current.pdf> |

The heading of each section of the station card's SLS block links to its
document's URL. Queensland's version 3.1 (September 2018), which `0028` was
written against, is kept beside it as `archive/QLD_SLS_v3.1_2018-09.pdf`. Six
schedules of each are tables of stations keyed on the **bureau number** — the
same number `station.station_number` carries — which makes them the answer to
questions this database could not previously ask about a station: its flood
class levels, whether anybody forecasts for it, who owns it, whether a person
reads it, and how much it matters when it stops.

The two documents number those six schedules differently, and the rows carry
what each schedule is for — its **role** — as well as its number:

| Role | QLD | NSW |
| --- | --- | --- |
| `forecast_location` — flood classes, prediction, lead time, trigger, accuracy | 2 | 2 |
| `information_location` — flood classes, reported but not forecast | 3 | 3a (loaded as 3, which is what its own text calls it) |
| `river_data_location` | 4 | 4 |
| `bureau_owned` | 7 | 6 |
| `bureau_assists` | 8 | 7 (it reads NIL) |
| `bureau_colocated` | 9 | 8 |

`tools/ingest/sls.py` reads both into `data/sls-qld.json` (3,392 rows) and
`data/sls-nsw.json` (1,433), and the merged half of both into
`data/sls-locations.json` (4,141 locations, what the app fetches).
`meganet.sls_doc` has a row per jurisdiction saying which edition the rows in
`meganet.sls_row` came from, where the Bureau publishes it and what its
schedules are called; a new edition of either is new data, not a migration.

**Each document is its own.** `sls_row` is keyed (jurisdiction, schedule,
bureau number) and `sls_location` is one row per (jurisdiction, bureau
number). 47 stations are in both documents, all on the Queensland border (45
of them in the Border Rivers basin), and the documents do not agree about them:
GOONDIWINDI's moderate and major levels are 7.5 and 9.2 m in Queensland's and
6.0 and 8.5 m in the NSW one, its trigger `> 7.0` and `> 6.0`; the NSW document
rates 36 of the 47 higher in priority than Queensland's does (17 High where it
says Low). Each is the Bureau's statement of a different state's service, so
nothing merges across them: such a station has two locations, the card a
section from each, the API an entry from each.
Before `0038` the second document had nowhere to go — loaded into `0028`'s key
it would have overwritten Queensland's rows for those 47 numbers, and its
delete-what-is-not-in-the-document would have emptied the rest.

**The document as written, and the reading of it — kept apart**, the same split
`0014` made for the inspection workbook. Within a document, 647 bureau numbers
appear in more than one schedule (591 Queensland, 56 NSW) and they disagree:
on priority for 80 of them, the owner for 66. `meganet.sls_row` keeps every
version; `meganet.sls_location` states its rule.

**The rule.** Per document, the lowest-numbered schedule that states a field
wins, because the schedules run from the most specific statement of service
(2: forecast locations) to the most general inventory (what the Bureau owns),
so the earlier one is making a claim about the flood-warning service rather
than about a site register. **Except priority, where the highest stated
anywhere wins** — priority measures the impact of losing a site, and a site
that is High to any part of the service is High to lose. Letting a `Low` in a
site register overrule a `High` in the forecast schedule is the one direction
that field must not move.

That rule is implemented twice — in Python for the file the app reads, and in
SQL for `sls_location` — because the app is a field tool that has to work from
`file://` with no database behind it. The two are held together by
`tools/check_sls_merge.py`, not by hope: it loads both documents' rows in a
transaction it rolls back and compares the view with `data/sls-locations.json`
— all 4,141 locations, 28 fields each, and an md5 of each side — and CI runs it
on every push that touches any of them.

**The join needs `bureau_key()`.** The file pads to six digits (`040846`);
`station_number` does not — 2,877 stations carry six digits, 1,891 five and 87
four. Matching the strings as they stand finds 1,779 stations; matching them
with the leading zeros stripped finds **3,253**, and nothing collides either
way.

| | QLD | NSW |
| --- | --- | --- |
| SLS locations | 2,766 | 1,375 |
| …that are Flood-Net stations | 2,685 | 615 |
| …automatic | 1,901, of which 1,889 are Flood-Net stations | 1,338, of which 608 |
| …manual, read by a person | 865, of which **796** are Flood-Net stations | 37, of which 7 |
| …with flood class levels | 1,069 | 213 |

3,253 of Flood-Net's 4,873 stations are in one document or the other; 47 are in
both.

**The locations that are not Flood-Net stations are kept anyway**, with a null
`station_id`, and that is a decision rather than an oversight: 81 of
Queensland's (69 manual gauges, 68 the Bureau's own, that telemeter nothing;
12 automatic) and 760 of the NSW document's — Flood-Net reaches the NSW North
Coast and the border rivers, and the document covers the whole state and the
ACT. None of them go into `stations.json` — the Bureau's own station indexes
do not list them, and inventing rows for them would corrupt every count in the
app. (Under 3.1 it was 1,637 of Queensland's, until `0032` added the stations
those indexes list.)

**What the NSW document says that Queensland's does not** — five columns,
null or false on a Queensland row:

- `awrc_number`, beside every forecast, information and river data location —
  as printed, so `416201A`, `2054193` and `41000283` are kept as they are, and
  "n/a" ("no AWRC number allocated") is no number;
- `gauge_datum`, `AHD` or `Local`: "All levels are in metres to Local gauge
  datums unless indicated otherwise." Where it is AHD — 44 forecast locations,
  most of them estuaries — the flood class levels and the triggers are metres
  AHD;
- `classes_undefined`: the classes the page prints "n/a" for, "not yet
  defined by the NSW SES" in the document's own words — 26 locations. Not a
  missing value and not an irregularity; the card says "major not yet
  defined";
- `fast_response`: the page's `^`, "forecasts are provided for small
  catchments with faster response times" — 14 locations;
- `interim_service`: the page's `*` on WARDELL and BALLINA (BURNS POINT), "an
  interim service, while the Bureau develops improved forecasting tools.
  There is no determined lead time".

**Where the page is irregular, the row says so** (`source_note`) rather than
guessing, and the card shows the note under the section:

- `540149` GLENORE GROVE (QLD) is a forecast location whose priority, like its
  prediction type, lead time, trigger and accuracy, reads `TBC`.
- `540071` CORINDA HIGH's minor level reads `3. 5`, and five Queensland
  Schedule 3 rows print `N/A` for a moderate or major level (UPPER CABOOLTURE
  twice, WAMURAN, AWOONGA DAM and AWOONGA DAM HW) — the Queensland document
  does not say what `N/A` means there. Neither is a height, so neither is
  stored as one.
- Five Queensland numbers are printed without their leading zero (`27015` and
  four more); they are padded back, and noted. The NSW document prints numbers
  without their leading zero as a matter of course in four of its six
  schedules (and with it in Schedule 4), so there they are padded and not
  noted — padding is what makes one site one key in every schedule.
- `558037` DOUBTFUL (NSW) is printed `n558037`.
- Stations listed twice in one schedule with different values — `044209` as
  OAKPARK and OAK PARK in Queensland's Schedule 7, `040940` YARRAHAPPINI and
  `032169` GLENEAGLE in its Schedule 8, `562010` COGGAN (High and Medium) and
  `574026` as EDWARD RIVER and EDWARDS RIVER AT OFFTAKE in the NSW Schedule 4.
  The first row is kept as printed and the second's differences are noted on
  it.
- Two NSW Schedule 4 gauges print their datum `ASS`, and six NSW rainfall
  stations sit under catchment headings with four-digit numbers
  (`1102 – Lake Bancannia`, `1004 – Lake Frome`): the datum and the basin
  number are left out, the name kept.

**A forecast location can have more than one target.** PALMVIEW (`540350`) and
both EMERALD gauges (`035260`, `535076`) in Queensland's document are printed
as two lines of one row: PALMVIEW is forecast 6 hours ahead of a peak over
4.5 m to ±0.1 m, and 18 hours ahead of the river passing 4.5 m to ±0.3 m. The
NSW document gives 28 stations a second target the other way, as a second line
inside the lead time and trigger cells — WAGGA WAGGA a third (12, 24 and 30
hours ahead of 7.3, 9.0 and 9.6 m). Their lead time, trigger and accuracy hold
every value in order, separated by ` / ` (`6 hours / 18 hours`), and the card
shows one line per target.

**The NSW document's other shapes.** Its Schedules 6 and 8 list a site once
for each thing it measures (CHINDERAH once for River, once for Rainfall); those
rows are folded into one per site with the types joined as Queensland prints
them (`Rainfall/River`) and the highest priority kept. Six of its rows have no
bureau number — ORANGE, COOTAMUNDRA and STOCKINBINGAL are forecast from
rainfall with no gauge at all, and three river data sites are `External` —
so they are not locations; `data/sls-nsw.json` keeps them as its schedules'
`unkeyed` rows, as printed, and the loader does not load them. Its Schedule 3b
(the SES's alert thresholds) names its stations but gives no number to key
them on, and is not read.

```sh
pip install pdfplumber
python3 tools/ingest/sls.py            # rewrite the three JSON files
python3 tools/ingest/sls.py --report   # what came out, in prose
python3 tools/ingest/sls.py --check    # CI
python3 tools/check_sls_merge.py       # the view against the file (CI; PG* variables)
```

Then, after pushing (and after `0038`):

```sql
select meganet.load_sls_from_github();   -- both documents, from main
```

`meganet.load_sls_from_url(url)` still loads one document from a URL, and
`meganet.load_sls_doc(doc)` one document given as JSON; each replaces only its
own jurisdiction's rows. **Not `data/sls-nsw.json` before `0038`:** `0028`'s
loader has no jurisdiction to file it under, so it would take the NSW rows for
Queensland's — overwriting the 47 numbers both documents list and deleting
every Queensland row the NSW document does not have. `0038`'s loader refuses a
document that does not say whose it is.

## The Bureau's flood warning station lists

`0031` and `0032`. The Bureau prints its Queensland flood warning network as
numbered sections, every row keyed on the bureau number. Nine documents are in
`archive/river-height-stations/`:

| Section | Dated | What it is | Where it goes |
| --- | --- | --- | --- |
| 1 | 25/09/2026 | index of FloodWarn rainfall stations — number, name, basin, position | new stations; `bureau_listings` |
| 2 | 26/09/2026 | index of daily reporting rainfall stations (those used for flood warning) | new stations; `bureau_listings` |
| 3 | 26/09/2026 | index of river height stations — plus AWRC number and stream | new stations; `bureau_listings`; `awrc_number`, `stream` |
| 4 | 25/09/2026 | flood classifications | `flood_classes` |
| 4 (B) | 15/01/2014 | flood classifications, the edition before | `flood_classes` |
| 5 | 25/09/2026 | details of crossings | `crossings` |
| 6 | 25/09/2026 | survey details — gauge zero, datum, AMTD, catchment area | `gauge_survey` |
| 9 | 26/09/2026 | flood effects — what each height on the gauge means | `flood_effects` |
| URBS | 26/09/2026 | each river height station's URBS model label | `urbs_label` |

`tools/ingest/river_height_stations.py` reads them into
`data/river-height-stations.json` — every row, whether or not Flood-Net has the
station. The URBS details also print minor, moderate and major levels; they
equal Section 4's on all 921 rows that print them, so they are not stored twice.

**Unlike the SLS, these are the station's own rows.** Five tables hang off
`meganet.station` the way the sensors do, and five lists travel in its
document — `bureau_listings`, `flood_classes`, `crossings`, `gauge_survey`,
`flood_effects`, each absent when empty — with three optional fields beside
them, `awrc_number`, `stream`, `urbs_label`. So the card reads them off the
station it already holds, `save_station()` writes them with everything else in
one transaction, and `stations.json` carries them. The Bureau's lists are where
they started; an editor adds the next edition, crossing, re-levelling or effect
in the station editor.

**`save_station()` leaves a list the document does not mention alone** — the one
place it differs from the sensors. Every client older than `0031` builds its
document without these keys, and reading their absence as "none" would have
deleted them on the first save from a tab opened before the deploy. The editor
uses the same rule the other way round: it sends only the lists the form
changed, because the browser parses 94.50 as 94.5 and resending an untouched
list would quietly shorten every figure in it. The three fields are ordinary
optional keys, like `owner`: the editor starts from the record it loaded, so a
key it does not show is carried through. `load_stations_doc()` is a sync of a
whole document, so there absent means none, as it always has.

**Writing them in** is not a migration — neither file carries station data, for
`0029`'s reason. It is SQL the tool prints:

```sh
python3 tools/ingest/river_height_stations.py --check    # CI
python3 tools/ingest/river_height_stations.py --report   # what came out, in prose
python3 tools/ingest/river_height_stations.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

It is additive by construction, in four steps in one transaction:

1. **The stations Sections 1–3 list that Flood-Net has none for** are created —
   matched by `bureau_key()` against every station, live or deleted, so a
   station somebody deleted stays deleted. A field station each, as the
   editor's "+ New" makes one: the Bureau's name in Flood-Net's style ("ALERT" as
   "AL", title case), the number without its leading zeros, the Bureau's
   position (ddmmss to five decimal places, which loses nothing), the catchment
   and hub the position falls in, and no elevation.
2. **Every list** is attached by `bureau_key()` to live stations, and only where
   the station has none of its own yet — per edition (`as_at`) for flood
   classes, crossings and flood effects, per section and edition for index
   listings, per station for the survey.
3. **The three fields** are set where the station has none.
4. **A check** that every station Sections 1–3 list now exists fails the whole
   transaction if one could not be created.

A station's existing position, name and elevation are never written over.
`--report` lists where the Bureau's position and Flood-Net's disagree by a
kilometre or more, and the new stations that sit within 300 m of an existing
one under the same name, for a person to look at. Running it again touches
nothing; it moves each station's `updated_at` it writes to, so an editor
holding one open is told to reload. Then refresh `stations.json`
(`tools/snapshot_stations_json.py`), because the file is a copy.

| As loaded, 25/09/2026 | Rows | Stations |
| --- | --- | --- |
| stations created from Sections 1–3 | 1,697 | 1,697 (4 with no readable position) |
| index listings (Sections 1, 2, 3) | 4,860 | 3,349 |
| flood classifications (2026 and 2014) | 2,345 | 1,317 |
| crossings | 825 | 825 |
| gauge survey | 1,435 | 1,254 |
| flood effects | 5,848 | 1,287 |
| AWRC number · stream · URBS label | 1,549 · 1,715 · 1,053 | |

Some things are kept as printed rather than repaired. 366 flood classification
rows name a station and print no figure; they carry no fact and are not stored.
One survey row, 535200 Arcadia Valley School, has its period backwards (from
2021 to 2020): a check constraint would have refused the document, and then
every save of that station, so the card and the editor say so instead. Four
Torres Strait tide gauges (527018, 527019, 527020, 527022) have a latitude
printed as `9.437S` — a digit of the minutes gone — so they were created with no
position and a note saying why. 48 stations are only in the 2014 edition and in
none of the indexes, so there is nothing to place them with; their rows stay in
the JSON.

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_river_height_details.sql
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_bureau_station_lists.sql
```

30 and 20 checks, each in a transaction that rolls back: the tables, RLS and
grants, the vocabularies against the Bureau's own, `save_station()`'s three
cases (absent, empty, rows), its refusals, and the loader's sync and its
`document_managed` guard.

## The 2024 FldWarn KMZ

The Bureau's 2024 *FldWarn Stations and paths* KMZ, checked pin by pin against
Flood-Net on 23 October 2026. `data/fldwarn-2024/README.md` explains it in full;
`review.json` beside it has every station's decision and reason.

What it changed, through `tools/ingest/fldwarn_kmz_2024.py --sql`:

- 309 positions, with modelled heights re-read and seven basins moved with them.
- Six truncated names completed.
- Frequencies on Tallai and Mt Tamborine.
- Four repeaters the original repeater document listed but the first import never
  attached.
- Five repeaters, and Mt Glorious as Seqwater's hub, with ranges inferred and
  said so in their notes.
- Seven new base stations.

No range Flood-Net already held was changed in that first pass. The second,
on the owner's answers, did the following:

- Moved Lower Springbrook's repeater off Mt Lowe AL.
- Corrected Laheys Lookout's inverted 5389–5382 to 5380–5382.
- Made 260127 the FCRC Base Station.
- Added the KMZ's 60 other stations. The 28 the December 2025 SLS still lists
  are switched on; the other 32 are off.
- Recorded manual or automatic (`station_type`) on 4,239 stations, from their
  sensors, the SLS and the KMZ.
- Put each row of the original repeater document on its own station
  (`data/repeater-document.json`, `tools/ingest/repeater_document.py`). Five
  stations that held a neighbour's row lost it through `save_station()`.

## Names Radio Mobile cut at 20 characters

Radio Mobile keeps a unit's name in 20 characters, and the first import took the
station names from it. On 4 November 2026 the 112 that could be completed were
renamed, from ARRO's sites, the site list in `archive/`, the Bureau's SLS and
station lists, HDB's flood peaks and the 2024 KMZ, and for a few the Bureau's
rain and river pages. `data/station-names/README.md` explains how a cut was told
from a short name somebody chose; `review.json` beside it has every rename and
its reason, and what was left alone.

```sh
python3 tools/ingest/truncated_names.py --find   # names that still look cut
python3 tools/ingest/truncated_names.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

A station is renamed only while it still has the name the review found, so a
second run changes nothing. Each rename is stamped `station names cut at 20
(claude)` and is in the station's history.

## AEP flood levels and frequencies

`0033`. Two more lists on a station, on `0031`'s terms exactly: a table hanging
off `meganet.station`, keyed `(station_id, ord)`, `numeric` for every figure, a
list in the document absent when empty, and a `save_station()` that leaves a
list the document does not mention alone.

**`aep_levels`** comes from two workbooks in `archive/aep-levels/` —
`QLD_AEP_Levels_1.xlsx` and `NSW_AEP_Levels_1.xlsx`, supplied 26/09/2026 — which
give ~985 flood warning stations' ground heights and modelled water levels in
the 1%, 0.5%, 0.2% and 0.066% AEP floods, with the sheets' own scores.
`tools/ingest/aep_levels.py` reads them into `data/aep-levels.json` and works
out a water surface slope between same-stream neighbours. They are a model's
figures, and everything that shows them says *indicative*.

The station card turns them into an **indicative peak flood velocity**
(`flood-velocity.js`, Manning's equation with the depth as the hydraulic
radius, held to critical flow): in the channel over the gauge zero and on the
floodplain over the sheet's ground, both until somebody records which the
station is. That `setting`, the `slope` and the roughness (`manning_n`) are
columns of the AEP row because they are assumptions of this estimate; blank
uses the defaults, and the card says which it used.

```sh
python3 tools/ingest/aep_levels.py --check    # CI
python3 tools/ingest/aep_levels.py --report   # what came out, in prose
python3 tools/ingest/aep_levels.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

It attaches by `bureau_key()`, or for the eleven QLD rows with no station number
by position (the nearest live station within ~60 m, said so on the row), and
only where the station has no row from that sheet yet. Then refresh
`stations.json` (`tools/snapshot_stations_json.py`).

| As loaded | Rows | Stations |
| --- | --- | --- |
| AEP rows — QLD sheet (every one of its 528 stations) | 528 | 528 |
| AEP rows — NSW sheet (173 of its 457) | 173 | 173 |
| …with at least one level (QLD 417, NSW 121) | 538 | 538 |
| …with a same-stream slope (QLD 171, NSW 65) | 236 | 236 |

Five of them are more than a kilometre from Flood-Net's own position for the
station, one (532150, which the sheet itself comments "Incorrect Coordinates")
by 315 km; the levels are for the sheet's point, and the card says so.

**`frequencies`** is every RX/TX pair a station uses beyond a repeater's own —
`meganet.repeater.rx_mhz`/`tx_mhz` stays where it is, as the primary pair every
path, fade, backbone and ACMA tool reads — and all of a base station's. Nothing
is loaded: they arrive through the editor.

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_aep_levels_and_frequencies.sql
```

23 checks, in a transaction that rolls back: both tables, RLS and grants,
`save_station()`'s three cases (absent, empty, rows) for both lists, its
refusals, and the loader's sync.

## HDB's flood peaks

`0037`. The floods each gauge has seen, from HDB's *Peak Flood Heights*
report run for 54 Queensland basins on 28/09/2026 —
`archive/flood-peaks/all-flood-peaks-2026-09-28.txt`, 1,536 gauges and 61,039
peaks once the 276 rows it prints twice are dropped. 535 gauges more have no
peaks, and HDB does not name them; two it skipped, and says so.
`tools/ingest/flood_peaks.py` reads the report into `data/flood-peaks.json`,
interpreting nothing.

They are kept **the way the SLS is, not the way the AEP levels are**: keyed on
the bureau number and joined to `meganet.station` through `bureau_key()`, so
the 170 gauges Flood-Net has no station for keep their floods for the day it
does; and written only by the loader, because they are the Bureau's record,
not something an editor types. `save_station()` and `load_stations_doc()` read
the lists they know by name, so a document carrying `flood_peaks` saves and
loads as before and the peaks stay as loaded.

```sh
python3 tools/ingest/flood_peaks.py --check    # CI
python3 tools/ingest/flood_peaks.py --report   # what came out, in prose
python3 tools/ingest/flood_peaks.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
# or, from the file on main, as the live database was loaded:
select meganet.load_flood_peaks_from_url();
```

**The level a peak reached is worked out here, not in the file**, because it
depends on the gauge survey, which the file does not carry and which can
change. A peak is a reading of the gauge *as it then stood*, and 129 of these
gauges have had more than one zero — Tinaroo Dam's read AHD off a zero of 0 m
until the last day of 2010, the survey says, and off 670.42 m since, so its
March 1977 flood is printed as 672.63. So each peak stands on
the survey row that started last on or before its date (an undated row counts
as always), or, for a peak older than every row, on the oldest: HDB's 1887
flood mark at Beenleigh is placed through the zero surveyed in 1998, there
being no other. A zero on an assumed, a State or an unknown datum places
nothing, as for a flood class.

**And a level that could not be right is left off.** HDB is not consistent
about what a height is — Little Nerang Dam lists its 1996 peak once as 1.35 m
on the gauge and once as 169.38, the same peak in m AHD, and Tinaroo Dam most
of its floods both in m AHD and over the spillway — so every level is
held to an anchor: the major class (else moderate, else minor) through today's
zero where that is AHD, else the 1% AEP level (else the rarer ones), else the
median of the station's own levels. More than 20 m over it or 30 m under it
and the peak is not placed, and `not_placed` says why. The largest real
floods clear it with room to spare (Ipswich 1893, 12.9 m over major); what it
catches is almost all storages, whose headwater gauges changed what they read
more often than the survey says.

**The station record carries five**: the largest floods, one per July–June
season (a Queensland wet runs December to April), largest first — ranked by
level among the placed peaks, or by height on the gauge where none can be
placed. Five and not every one because the document is what every page load
fetches, and every peak would add 2.3 MB to it. `date` is the Queensland day
where HDB gives the hour; the extract is in UTC, so the Brisbane River flood
remembered on the 13th of January 2011 is printed on the 12th.

**Working that out is ~0.4 s over the whole network**, three times that live,
and `stations_doc()` is on every page load, so the five are kept in
`meganet.station_flood_peak_top` rather than worked out per request. The
loader rebuilds them all; a station's own are rebuilt by statement-level
triggers when its survey, its flood classes, its AEP levels, its bureau number
or its deletion changes — a few milliseconds a station, so a save from the
editor does not notice. `station_flood_peaks()` is PL/pgSQL running its query
with `EXECUTE`, so it is planned for the stations it is asked about each time:
planned once as a plain SQL function, it guessed one station, looped where it
should have hashed, and took six seconds over all of them.

| As loaded, 28/09/2026 extract | Gauges | Peaks |
| --- | --- | --- |
| In the extract | 1,536 | 61,039 |
| …Flood-Net stations | 1,366 | 54,858 |
| …placed in m AHD | 841 | 36,714 |
| …zero that day not in AHD | | 12,681 |
| …no surveyed zero | | 4,981 |
| …left off, 20 m over the gauge's levels / 30 m under them | | 270 / 212 |

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_flood_peaks.sql
```

32 checks, in a transaction that rolls back: the four tables, RLS, grants and
the eleven triggers; with the extract loaded, its counts, the kept five against
the rule, and Beenleigh, Ipswich and Little Nerang Dam read from the real
record; then, on a gauge of its own, every rule — a zero for each day, a peak
older than the survey, one written in m AHD, two in one season, an hour that is
the next day in Queensland — and the five following a re-survey, an editor's
save, a renumbering, a deletion and an extract that drops the gauge.

## Proposed stations

`0039`. Stations are planned before they are built, and a planned site has no
station number yet. A **proposed** station has a place in the register that
says what it is: `proposed` true, its `station_type` — one of the four in
`meganet.station_type`, an automatic or a manual water level station, an
automatic or a manual rain gauge — and `proposed_year`, the year it is proposed
for, which the editor offers as this year and takes any other, back or forward.
A proposal needs all three and a position, because a proposed station with no
place on the map proposes nothing; it needs no station number. The two checks
on `meganet.station` hold that for every way in, and `save_station()` asks it
first, in sentences.

**Who may do what** is `save_station()`'s, on top of `is_editor()`:

- anybody who may edit may **propose** a station, and edit a proposal;
- adding a station **outright** — a new one that is not a proposal — is an
  administrator's (`is_admin()`, `0036`);
- so is **establishing** a proposal (proposed → not), and taking an established
  station back to proposed.

Each refusal is SQLSTATE `42501` with the detail `administrator`, which is what
tells it from the same code's other meaning — not on the editors list — in the
editor. The service role and a direct connection are administrators, so the
loaders and the syncs are untouched; `delete_station()` is left as it was, so
an editor withdraws a proposal by deleting it. An established station keeps
its type and its proposed year, as the record of what was proposed.

So a project needs an administrator before `0039`: with none, nobody adds a
station outright or establishes a proposal from the browser, and every editor
can only propose. Making one is a line of SQL — `docs/field-photos.md`,
*Administrators*.

In the document the three are optional keys, as `owner` is: `proposed` only
where it is true, and the other two absent where null — so the stations in
`stations.json` gain nothing, and an editor that knows nothing of proposals
carries them through a save untouched.

An established station may have a type too. Since October 2026, 4,248 do: manual
or automatic, recorded from their sensors, the SLS and the Bureau's 2024 KMZ
(`data/fldwarn-2024/README.md`). The editor shows it as **Type**, a save keeps
it, and the map and the digital twin take it as evidence of what the station
is.

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_proposed_stations.sql
```

40 checks, in a transaction that rolls back: the vocabulary and its RLS, no
station already here proposed and no document gaining a key; then, signed in as
an editor, an administrator, a stranger, anonymously and as the service role,
every rule above — what a proposal must say, each missing piece refused in
words, a year dated back and forward, an editor editing a proposal and refused
its establishment, an administrator establishing it (the flag gone, the type
and year kept), a stale tab told it is stale first — and the whole register
back through `load_stations_doc()` with a proposal in it, rewriting nothing
else.

## Station history

`0056`, issue #219. Station writes have stamped `updated_by` since `0004`, and
deletes have been soft, but nothing kept what a station said before an edit or
who changed what — and a deleted station came back only by somebody with SQL.
`meganet.station_change` is the record; the station card's **History** section
and the Admin tab's **Deleted stations** (`station-history.js`) are where it is
read and acted on.

**A trigger, so every way in is covered.** Three statement-level `AFTER`
triggers on `meganet.station` — 0037's pattern, transition tables read once —
write a row for each station a statement changed, whether the statement was
`save_station()`, `delete_station()`, `restore_station()`, either loader, the
Bureau lists' SQL or a hand-run `UPDATE`. A loader writing 4,873 stations in
one statement costs one `INSERT … SELECT`, not 4,873 trigger calls.

**Only what changed, and nothing for a write that changes nothing.** The old
and new rows are compared as jsonb, column by column, and only the columns
that moved go into `before` and `after` — so 94.50 written over 94.5 is the
same number and not a change. `updated_at`, `updated_by` and `ord` are never
compared: the first two are the bookkeeping this replaces, and `ord` moves for
every station after one inserted in the middle of the document.
`save_station()` restamps every station it saves, so this is the rule that
keeps the log to what people did. A creation records no values — the station
as created is the station now with every later change's `before` put back,
which is how the History panel works out any earlier version — and a `removed`
row keeps the whole row, since after it there is nothing to work back from.

**Who** is the `updated_by` the write stamped where it stamped a new one —
which is how a loader names itself (`load_stations_doc`,
`import_stations_json.py`) — and otherwise `meganet.actor()`, the identity
station writes have always recorded: the token's email, or the database role.
A stamp that did not move is not believed, so a hand-run `UPDATE` that leaves
`updated_by` alone is pinned on the connection, not on whoever saved the
station last. The cost of that is a loader's *second* change to a station it
stamped last time, which reads as the connection that ran it (`postgres`)
rather than as the loader.

**What it costs.** A full `stations.json` import into an empty database
writes one `created` row per station and no values — 4,871 rows (`elpro_test`
and `test_bench_rig` are made by migrations, before the triggers exist), about
1 MB, half of it the index. Re-running either loader over an unchanged
document writes nothing; over a newer snapshot, one row per station that moved,
holding what moved. An edit is one row of a few hundred bytes. Nothing prunes
it, and at that rate nothing needs to.

**Who reads it:** editors, under RLS (`meganet.is_editor()`), and no grant to
`anon` — it is not in `READABLE_RELATIONS` (`worker/api.js`), and is not to
be. Nobody is granted a write verb; the trigger, `security definer`, is the
only writer.

**The way back goes through the write path, never around it.** A field, or
the whole station as it was before a change, is put back by the History panel
through `stationSaveFields()` — the database's current copy of the station,
the earlier values put in, saved through `save_station()` with the stamp it
read — so a value that would be refused if it were typed is refused when it is
restored, and the restore is itself a row in the log. Three columns are never
offered, because that save does not write them or works them out: `hub_id`,
`alert_ids` and `document_managed`. A deleted station comes back through
`meganet.restore_station()`, above.

**What it does not record yet: the lists.** A station's sensors, its
repeater's ranges and the Bureau's lists (`0031`–`0033`) are rows of their own
tables, replaced wholesale by every save that sends them, so a statement-level
log of them would be a delete and an identical insert per save; netting a
transaction out is a design of its own. What the station row carries of them
is recorded — `alert_ids`, which the sensors give it, and `roles`.

**What a later station migration has to respect.** Nothing has to be
restated: a column added to `meganet.station` is in the history from the
moment it exists, under its own name. A new *bookkeeping* column belongs in
the ignored list in `station_change_log()`, in the migration that adds it, or
every write that touches it is a change; and a bulk `UPDATE` of
`meganet.station` in a migration is a recorded change to every station it
moves.

```sh
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_station_history.sql
```

50 checks, in a transaction that rolls back: the table, RLS, the policy, the
three triggers and the grants; an editor's save that changes nothing (nothing
written) and one that changes two fields (one row, those two); a number with
more digits, the document order and the stamp alone (nothing); whom a hand-run
and a stamped `UPDATE` are pinned on; a delete and its restore, refused to
anon, a stranger, a missing or stale stamp; four restores refused where a save
would be — a number and an ALERT2 address now another station's, a withdrawn
network, a gauge it borrows floods from that is still deleted; a field put
back, and `proposed` refused an editor; the whole register through
`load_stations_doc()` — one row for a rename, none for the thousands it only
re-placed, none again, and a station dropped for real with its history kept;
and who may read it.

## Level surveys

`0060` is where a level survey from the field goes, and the line the owner drew
around it: **anybody who may write files a survey under a station; only an
administrator changes the station from it.** The Level Survey and Two-Peg Test
tabs (`level-survey.js`, `two-peg.js`) book the run on a phone, reduce it as it
is entered (`levelling.js`), and keep it on the device until there is a signal
and somebody signed in to send it as.

- **What the database works out for itself.** A two-peg test's error and pass
  are generated columns over its four readings. A survey's ΣBS and ΣFS are summed
  from its rows on every save, and a survey that says it closed must carry the
  misclose those give — closing on the opening benchmark makes it ΣBS − ΣFS —
  or it is refused (`22023`). Everything else about the run (its shape, rise and
  fall, the datums, the boards, the water check) is the sheet's, held by
  `test/levels.mjs`, and travels in `doc.result`.
- **Practice surveys stay on the device.** The worked example the tab offers is
  marked `practice` and refused here.
- **The pictures** — a crop of the level's display for each reading the camera
  took, a label read for a serial number, a photo of a point — go in the private
  `level-surveys` bucket, created by `tools/storage_bucket.sql` like the other
  two, at `<survey|two-peg>/<owner id>/<id>.<ext>`. The bytes go first, then the
  survey, then a `level_evidence` row each; every step can be sent again.
- **Applying.** `meganet.level_survey_apply()` takes the changes an
  administrator ticked and makes them in one transaction: a gauge zero is a new
  row in `station_gauge_survey` (`0031`, where gauge zero has always lived) from
  the survey's date, the open row closed the day before and its AMTD and
  catchment area carried forward — which re-reads the station's flood peaks
  through the new zero (`0037`'s triggers); points (benchmarks, the CTR, cease to
  flow, the boards) supersede the station's current point of the same kind and
  name; an offset correction is recorded. Each change's before and after goes
  in `level_survey_decision`, and the survey becomes `applied` — a record that
  no longer changes. A correction is a new survey.
- **Gauge zero is an administrator's in the station editor too.** `0060`
  restates `save_station()` (`0044`'s, word for word) with one check: somebody who
  is not an administrator may send `gauge_survey` only if its rows' dates, gauge
  zeros and datums come out as the station already has them, compared as a set
  (`94.50` is `94.5`, and order is not a change). The AMTD, catchment area and
  notes are still any editor's. The refusal carries detail `administrator`, as
  `0039`'s does.

`tools/check_level_surveys.sql` proves all of it against a real Postgres, as an
editor, a second editor, an administrator, a stranger and nobody signed in.

## Site features

`0061` keeps where a station's ancillary features are — the orifice outlet, the
inspection pits, the benchmarks, the gauge boards, the crest gauge, and the
orifice run as a line through them, and (`0067`) the access track driven to
the site — mapped on the Stations map (`site-features.js`). Any editor maps
them; the first access tracks came in from twenty years of GPS tracks, through
`tools/ingest/access_tracks.py`, each row's note saying which track and what was
cut from it. `0060`'s levels are where the
*levels* of the same benchmarks and boards go, by an administrator, and the two
meet on the name.

- **GeoJSON in a jsonb, not PostGIS.** Nothing in this schema uses PostGIS and
  the CI database does not have it; nothing here needs the database to do
  geometry. It checks the shape (`station_feature_geom_problem()`, which backs
  both the table's check and the save's refusal, in words), rounds every
  coordinate to seven places with no trailing zeros (`station_feature_round()`),
  and measures the farthest point from the station's pin on the flat
  (`station_feature_reach_m()`, as `field_photo_station_for()` measures).
- **The kind is the shape.** `geom_type` is generated from the geometry, and
  `(kind, geom_type)` is a foreign key into `(key, geometry)`: the vocabulary,
  not the browser, says a benchmark is a point. The key cannot change shape
  under features that use it.
- **10 km.** A point farther than that from its station's pin is refused as the
  wrong station's map; a State mark up the road is well inside it. A station
  with no pin has nothing to be far from.
- **Stamps.** A change or a delete carries the `updated_at` it was read with
  and is refused (`PT409`) when the row has moved, as `save_station()` refuses;
  a save that changes nothing writes nothing and keeps the stamp. Delete is
  soft: undo it by hand (`update meganet.station_feature set deleted_at = null,
  deleted_by = null where id = …`).

`tools/check_station_features.sql` proves all of it against a real Postgres, as
two editors, a stranger, nobody signed in and the service key.

## The Bureau's benchmarks

`0101` holds the marks each river height station's gauge is levelled from, as
the Bureau's report *Queensland Flood Warning River Height Stations — Benchmark
Details* prints them: 777 benchmarks at 519 stations, printed from HDB on
15/10/2026, each with its level, its datum (AHD, assumed, State or unknown —
`meganet.gauge_datum`), what the mark is and where, and the office's comments.
`tools/ingest/benchmarks.py` reads the report out of the private repository
`cdomotor-g/flood-net-private` (`benchmarks/`), where it lives because the
descriptions say where a mark is to the tree and the gate post. The station
card's 🌊 Flood tab and the station editor list them for an editor — and the
numbers (`0102`) for anybody else — and the 📏 Level Survey's Datum step offers
each as the primary benchmark (`station-benchmarks.js`). And an editor can send a
station's benchmarks to the SoRT scope builder tab that asked for them — SoRT
opens `#benchmarks-for-sort=…`, the editor reviews the marks and presses Send,
and they go by `postMessage` to `https://cdomotor-g.github.io` alone
(`sort-benchmarks.js`), never through the public agent API.

```sh
python3 tools/ingest/benchmarks.py --check     # the JSON still matches the report
python3 tools/ingest/benchmarks.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

- **Keyed on the bureau number**, as the flood peaks are (`0037`), not hung off
  `meganet.station`: it is the Bureau's record, not something an editor types,
  and a gauge that is not a Flood-Net station keeps its marks for the day it is.
  `load_benchmarks_doc()` makes the table match the document — upsert what is
  in it, delete what is not, `updated_at` left alone on a row that did not
  change — and nothing else writes it.
- **On the gauge only where the datums agree.** `meganet.station_benchmark`
  puts each benchmark on its live station through `bureau_key()`, with the
  gauge zero in force (no end date and the latest start, else the one that
  ended last — 0037's rule) and `on_gauge_m`, the level less that zero, when
  both are AHD or both State. An assumed mark is never put on the gauge: an
  assumed mark and an assumed zero need not share the assumption.
- **No URL road.** The public flood peaks load from the file on `main`
  (`load_flood_peaks_from_url()`); the database cannot read a private
  repository, so the benchmarks go in as one `load_benchmarks_doc()` call,
  through psql or the SQL editor — 110 KB, so the Supabase connector carries it
  too.

- **The numbers are public (`0102`).** `meganet.station_benchmark_public`
  publishes each mark's number, level, datum, gauge zero and `on_gauge_m` to
  anybody, and the agent API serves them (`/stations/{id}/benchmarks`); the
  descriptions and comments stay in the editors' view. It reads past
  `bureau_benchmark`'s policy on purpose, as `0023`'s chart views do, and its
  columns are checked when it applies. The mark's number is
  `benchmark_mark()`'s, the rule `station-benchmarks.js`'s `markName()` follows
  — the two agree on all 777.

- **An editor's own benchmarks are a second table (`0110`).** The Bureau's
  table is the report and nothing else, so a mark a crew set last week, or one
  the report has never listed, goes in `meganet.station_benchmark_entry` —
  added, changed and removed from the station card's Flood tab or the station
  editor through `station_benchmark_entry_save()` and `_remove()`, which ask
  `is_editor()` themselves. Loading a newer report replaces the Bureau's rows
  and leaves every entered one where it was. The page shows the two lists
  apart, each saying whose it is. A removed one is stamped, not deleted: undo
  it by hand (`update meganet.station_benchmark_entry set removed_at = null,
  removed_by = null where id = …`).
- **No private person's name.** One comment in the report names the person who
  re-installed a mark for a council. The reader drops a name written that way
  (in brackets after "contractor" — `REDACT` in `tools/ingest/benchmarks.py`,
  counted in the document's `meta.redacted`), and `0110` took it out of the
  table with the same pattern. A council, a company or a street stays. After
  the reader changes, regenerate `benchmarks.json` in the private repository
  (`python3 tools/ingest/benchmarks.py`) so its `--check` agrees again.
- **Audited against the report, 10 November 2026.** The report was read a
  second time by an independent method (rows found by number, level and datum,
  not by column position) and compared with the reader and with the live
  table: the same file (SHA-256 as `benchmark_extract.sha256`), 777 benchmarks
  at 519 stations, every character of every row accounted for, nothing
  missing, extra or different, and every bureau number on exactly one live
  station. `npm run benchmarksingest` (`test/benchmarks-ingest.mjs`) holds the
  reader to the layout's hard cases on an invented page, since the report
  itself cannot be in this repository.

`tools/check_station_benchmarks.sql` proves it against a real Postgres: the
load and its refusals, the view's join and its arithmetic, nobody but an
editor (and the service key) reading a description, anybody reading the
numbers, and an editor's own benchmarks — added, changed, removed, refused
where they should be, and untouched by a re-load of the report.

## Checking it from outside

The Export tab's **Data source** panel does exactly this on first open, and shows
the result — along with which source the station list on screen actually came
from, which is a different question and can have a different answer. By hand:

```sh
curl -sS 'https://<ref>.supabase.co/rest/v1/app_meta?select=key,value' \
     -H 'apikey: <publishable key>' \
     -H 'Accept-Profile: meganet'

# and the station list itself, exactly as the browser fetches it
curl -sS 'https://<ref>.supabase.co/rest/v1/rpc/stations_doc' \
     -H 'apikey: <publishable key>' \
     -H 'Accept-Profile: meganet' > /tmp/doc.json
python3 tools/check_stations_doc.py /tmp/doc.json
```

`Accept-Profile` is not optional — without it PostgREST looks in `public`, finds
nothing, and says the table does not exist. Writes, when there are any, use
`Content-Profile` instead.
