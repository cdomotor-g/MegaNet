# The standby

A small computer that holds a recent copy of Flood-Net's database, so the map
keeps loading and devices' readings keep landing when the database's host
(Supabase) is down. Built and rehearsed in December 2026, before the computer
existed. **It is off until three secrets are set on the website.**

It is a failover, not a compliant server: nothing here is a claim about where
Bureau data may be kept.

## What it does and does not cover

| While the host is down | |
|---|---|
| The map, station pages, readings, charts, for everyone | ✅ from the standby |
| Readings devices post through `floodwarning.net` | ✅ taken, shown, and put into the database afterwards |
| Readings that come by the message broker (MQTT) | ✅ shown, if the second listener is set up. The broker holds the live copy either way |
| Signing in, and anything only signed-in people see | ❌ the host's own error, as today |
| Edits, inspections, photos, attachments, the live room, the agent API | ❌ as today |
| Loggers posting straight to `supabase.co`, not through the website | ❌ they keep what they hold and send it later |
| The website itself (Cloudflare) being down | ❌ nothing here helps |

What it shows can be behind: station edits are up to a week old (the weekly
backup), and a freshly filled box's readings stop two or three days ago, where
the nightly archive does. That gap closes once it has run in `drill` for three
days: each accepted reading is copied to it as it arrives, and the archive's
newer days are loaded every night.
Radio reception history is not in it.

## How it fits together

```
device → floodwarning.net ─┬→ Supabase            (always first)
                           └→ standby, by tunnel  (a copy; answers only when Supabase is down)
```

- `worker/standby.js` decides. One failed request is not an outage: it asks once
  more, and only then uses the standby, for 20 seconds before trying again.
- A device deletes what it is told was taken. So in an outage it is told "taken"
  only when the reading is on the standby **and** in a sealed journal in R2
  (`_meganet/standby/journal/`, Oceania). If either fails it gets the host's
  error and keeps everything. When the host is back, the journal goes into the
  database, oldest first, every minute; the database drops any second copy.
  Anything the database refuses is set aside in `_meganet/standby/refused/`.
- No sign-in is ever sent to the standby. Everyone it answers is the public.
- `standby/` is what runs on the box: the database, the door in front of it
  (which wants `STANDBY_KEY`), and a filler that rebuilds it from each new
  weekly backup beside the running copy and swaps it in only when whole.

## The day the box arrives

About ten commands. Lines starting `sudo` ask for the box's password.

1. **Install** Ubuntu Server (24.04 LTS or a newer LTS) from the USB stick, on the
   network cable, with "OpenSSH server" ticked. In the computer's own setup
   screen (BIOS), set it to turn on again after a power cut.
2. **Docker**, which runs the parts: follow <https://docs.docker.com/engine/install/ubuntu/>.
3. **The code and its two passwords:**
   ```sh
   git clone https://github.com/cdomotor-g/MegaNet.git && cd MegaNet
   cp standby/.env.example standby/.env
   sed -i "s/^DB_PASSWORD=.*/DB_PASSWORD=$(openssl rand -hex 32)/; s/^STANDBY_KEY=.*/STANDBY_KEY=$(openssl rand -hex 32)/" standby/.env
   chmod 600 standby/.env
   ```
4. **Tell the website the key.** Cloudflare → Workers & Pages → `meganet` →
   Settings → Variables and Secrets → add each as type **Secret** (a plain
   variable is wiped by the next deploy):

   | Name | Value |
   |---|---|
   | `STANDBY_KEY` | the one in `standby/.env` |
   | `STANDBY_URL` | the address from "Connect it" |
   | `STANDBY_MODE` | `off` |

   The box reads the backup with this key, so it cannot fill before this.
5. **Connect it**, below.
6. **Start it**, and watch it fill:
   ```sh
   sudo docker compose -f standby/compose.yml --profile tunnel up -d --build
   sudo docker compose -f standby/compose.yml logs -f filler
   sudo docker compose -f standby/compose.yml exec filler bash /app/fill.sh check
   ```
7. **Drill for a week**, below.

### Connect it

The box calls out to Cloudflare; no port is opened on the router. Cloudflare →
Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared, named
`floodnet-standby`. (The first visit to Zero Trust asks you to choose a plan and
accept its terms; that is the account owner's to do.) Copy the token into
`TUNNEL_TOKEN` in `standby/.env`. Add a public hostname such as
`standby.floodwarning.net`, service `http://gateway:8080`. `STANDBY_URL` is then
`https://standby.floodwarning.net`. Without the key it answers 401.

### The second listener (optional)

Stations that report by MQTT reach the database through the broker, not the
website, so `drill` does not copy them. Give the box its own broker sign-in and
its own ingest token in `standby/.env`, then add `--profile mqtt`. Never reuse
the live bridge's client id: the broker would keep dropping the live one.
Nothing here is tied to one broker: `MQTT_URL` and the sign-in are all that change
when HiveMQ Cloud Serverless retires (31 December 2026).

## Switch it on

| `STANDBY_MODE` | What changes for people |
|---|---|
| `off` or unset | Nothing at all. The code steps aside |
| `drill` | Nothing they can see. Accepted device posts are copied to the box |
| `auto` | When Supabase is down, the box answers |

In `drill`, ask the standby on purpose, from the box:

```sh
. standby/.env; curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' -H "X-Standby-Drill: $STANDBY_KEY" \
  -H 'Accept-Profile: meganet' 'https://floodwarning.net/api/db/rest/v1/station?select=id&limit=5'
```

`200` is a pass. **`auto` is the owner's decision**, because it changes what a
working flood-warning tool does. Before it: a week in `drill`, and a line in the
app saying the standby is answering. The answers already carry
`X-FloodNet-Standby: 1`; the app does not show it yet.

**Back to normal** needs nothing: 20 seconds after the host answers again it is
used again, and the journal empties itself. To turn the standby off, set
`STANDBY_MODE` to `off`. Leave `STANDBY_KEY` and `STANDBY_URL` until the journal is empty, and
never change the key before then: the journal is sealed with it.

**If the key leaks,** someone holding it can read the weekly backup, which
holds site codes. Set `STANDBY_MODE` to `off`, wait for the journal to empty,
then make a new key in both places.

**If the box dies or loses its internet,** nothing happens to the live site.

## How it is tested

- `test/standby.mjs` (every push): the website's decisions, with a pretend host.
- `.github/workflows/standby-test.yml` (monthly, on changes, by hand): the real
  box software, filled from the newest real backup and archive, with the
  website's own code in front and the host made unreachable (`standby/test.mjs`).
  The map must load, a reading must be taken, journalled, shown and replayed,
  nothing private may come out, nothing may be changed, and a refill must keep
  what the box took itself.

Not tested until there is a box: the tunnel, the second listener against the
real broker, and power and 4G.
