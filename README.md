# Tidehold

A castle-building strategy game with physics that runs locally in the browser.

Tidehold is an original game. It belongs to the genre where you command a crew of small
workers, gather resources, raise a castle block by block and defend it at night, but its name,
world, characters, art, levels and music are its own.

A handful of islanders keep a beacon burning on a rock in a cold sea. By day they fell trees,
dig and mine the ground, work what they bring home into planks, stone, rope and iron, and build
whatever you draw. At night things walk out of the water and head for the light. Hold it for
seven nights.

Ten skerries lie off the home island, each across a strait that has to be bridged, each with
richer lodes and a cairn light. Six lights are only cold; the four across the widest straits the
sea has taken, and they send raiders of their own and are guarded day and night. Wake a light
and one more islander arrives every dawn.

To build in peace, set **Game** on the title screen to **Build only**: no raiders, no drowned
lights, and no seventh night to hold out for.

Several players can keep one hold together: see [Playing together](#playing-together).

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:5183.

Other commands:

| Command | What it does |
| --- | --- |
| `npm run build` | Type-check and make a production build in `dist/` |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | Type-check only |
| `npm run host` | Build the game and serve it to the local network on port 5190, for [playing together](#playing-together) |
| `npm run serve` | Serve the built game and the relay with the small server a deployment runs (`server/serve.mjs`), on port 8080: see [Deploying](#deploying) |
| `npm run sitecheck` | Check a served copy from the outside, page, files and relay: `npm run sitecheck -- https://example.org/tidehold/` |
| `npm run simtest` | Play the simulation headless and check it (no browser needed) |
| `npm run balance` | Play seven nights with four styles of play on three islands and print how each fared |
| `npm run nettest` | Play shared games headless, through a real relay, and check that every player's game stays the same game |
| `npm run relaytest` | Check the relay by itself: joining, turns, late joins, limits, the wire format |
| `npm run hosttest` | Check the two programs a site fetches and runs the game with (`deploy/host`), against git repositories of its own making |

Needs Node 18 or newer (the two network tests and `sitecheck` need Node 21 or newer; `hosttest` needs git).

## Playing

- **Build:** the toolbar has four groups (Masonry, Works, War, Wards). `Tab` switches group
  and `1`-`9` pick a piece of the open one; then drag on the ground. `R` / `F` raise and lower
  the wall, `Shift`-drag fills a rectangle, `Alt`-drag draws a ring.
- **Masonry:** stone `1`, long stone `2`, timber `3`, rounded stone `4`, pillar `5`, stairs `6`,
  corner stairs `7`, gate `8`, bridge span `9`.
- **Long stone (`2`):** one stone two cells long, set in one go. It ties a wall together, and
  laid across two posts it closes the gap between them. `R` turns it.
- **Rounded stone (`4`):** a block with one corner rounded off. At a wall corner the round side
  turns outwards by itself (`Z` turns it by hand); `Shift`-drag two by two for a round turret.
- **Pillar (`5`):** a slender post that carries what is built on it. The crew walks past it and
  archers shoot past it; a deck reaches one cell out from each pillar.
- **Stairs (`6`):** click to set one flight (`R` / `F` turn it), or drag from the bottom step
  to run a staircase up, with stone laid under each flight.
- **Corner stairs (`7`):** one flight that turns a quarter as it climbs. `R` turns the way in,
  `F` swaps left for right. Stack them for a winding stair in a tower one cell wide.
- **Gate (`8`):** a double gate, two cells wide and two high, in one piece. The crew walks
  through it, raiders have to break it, and a wall can run on over the top. `R` turns it.
- **Bridge (`9`):** drag from the shore out over the water. Spans carry themselves six cells
  from their last support; a pier of stone or timber under the deck takes it further.
- **Stockpile (Works `1`):** a stockpile stands on two cells by two and costs nothing. Click for
  one, drag for a row, `Shift`-drag for a yard with aisles. `R` / `F` choose what they are kept
  for before you lay them. Later, click one (`Shift`-click for its whole yard) and pick from
  the ring.
- **Weapon rack (War `1`):** holds four blades or four bows. Guards and archers take their
  weapons from a rack.
- **Stores (`N`):** everything the hold keeps, and a max for each thing the crew gathers or
  makes by itself. At the max they stop, and the count at the top says `max`.
- **Point at a thing:** click a tree, a boulder, an outcrop, flax, a block, something fallen,
  the ground, the beacon or a cairn light, and a ring offers what can be done with it: fell it
  and bring the logs in, break it up, pick the block up, fetch this first, dig here, level from
  here, call one of the fallen back.
- **Dig (`G`):** drag to mark ground to dig from the top; `R` / `F` set how deep, up to twelve
  levels at once. `T` fills it back in, which costs nothing. What stands on dug ground comes
  down: a tree goes over, a boulder falls in and may break, flax is left lying, cut.
- **Level (`L`):** drag from a cell at the height you want. What stands higher in the area is
  dug down to it and what lies lower is filled up with spoil, by six levels at most.
- **Mine (`U`):** point at a bank or a pit wall and drag into it for a drift, or drag across open
  ground to cut a way down; `R` / `F` slope it. `Shift`-drag from a wall opens a gallery, a
  level room. Away from the shore a mine may go below the tide line, down to the bedrock. `C`
  cuts the view open at a level so you can see inside; `,` and `.` move the cut.
- **Move a lamp:** click a relay lamp or a ward, choose Move, then click where it should stand.
  One of the crew takes it up and carries it there; it costs nothing, and it works where it
  stands until it is fetched.
- **Crew:** the Crew panel moves hands between the eight trades. Guards need a blade, archers a
  bow; one with no weapon works as a builder until one is made. Click or box-select crew and
  right-click to send them, attack, gather, or work a workshop.
- **View:** `W A S D` or arrows move, `Q` / `E` or right-drag turn, scroll zooms, `H` goes home.
- **Other:** `X` take down, `B` ring the bell (all hands drop their errands and come to the beacon at once;
  guards and archers hold their posts; ring again for the all-clear), `Space` pause, `+` / `-` speed, `F3` frame rate.
- **In a shared hold:** `Enter` writes to the others, `V` points at what is under your cursor.

The full list is under "How to play" in the game.

What the island gives:

| You want | It comes from | Who | Worked at |
| --- | --- | --- | --- |
| Planks | Trees: three strokes of the axe, and one comes down as 3 logs | Woodcutter | Sawhorse: 1 log makes 3 planks |
| Stone | Gravel: every cell of grey rock gives 2 to 4, and boulders give some | Quarrier, or whoever digs | No workshop: 10 gravel lying in one store are set into 4 blocks of stone |
| Rope | Flax, which is scarcer than trees | Forager | Loom: 1 flax makes 1 rope |
| Iron | Ore: rock streaked rust-red, at the outcrops and in the lodes below | Miner, or whoever digs | Furnace: 3 ore and 1 brimstone make 3 iron |
| Brimstone | Rock crusted yellow, and the vents: there is plenty of it | Miner, or whoever digs | |
| Brimglass | Iron and brimstone | | Lamp bench: 1 iron and 3 brimstone make 1 brimglass, cast only when a lamp is waiting for it |

The ground is the quarry. Brown soil is only in the way and gives nothing. Every cell of rock,
ore or brimstone gives 2 to 4 of what it is, and one more for every four levels of depth; deep
down the ore and the brimstone lie in clusters, body beside body. A crafter works the sawhorse,
loom, furnace and lamp bench, whichever is shortest of what it makes.

A felled tree comes down as three logs, each two cells long. A log is round: it rolls a few
cells down a slope and then lies still. A trunk brings down the tree it falls into and knocks
over whoever stands in its way. Each log is a load of its own. A felled tree's place bears a
sapling only after five days or so; cut flax is up again the same day, and can be built over.

Stores: there is no camp. Only what lies on a stockpile can be built with, and a builder
carries each piece from there to the work by hand, walking slower under a load. A stockpile is
two cells by two and two high and holds one kind of thing: 4 logs, 4 blocks of stone, 12 planks,
10 of any other material, or 4 lamps or wards of one kind. A weapon rack holds 4 blades or 4
bows. The hold begins with a yard of twenty-four stockpiles and two racks. Lamps and wards are
made at the lamp bench and stand on a stockpile until one is set out.
Left to itself a stockpile takes whatever is brought to it first; one you have assigned takes only its
material, shows it by the colour of its kerb, and has anything else carried off as soon as
another store has room for it. The counts at the top are what all stores hold together, and a
material shows `full` when nothing has room for more.

Gatherers stop when there is no room. A dig or a mine you marked goes on, and what cannot be
kept is set down by the work as a loose heap (up to 12 to a heap), shown as a dotted `+N` beside
the count at the top and carried in as soon as a store has room. The same happens to what a
smashed stockpile held, and to what a fallen islander was carrying. Blocks that fall off a wall
and logs lie where they came to rest until someone carries them home.

What matters most:

- Blocks need support. Stone hangs two cells out from something that reaches the ground, timber
  three. Any block can be taken up again, whatever rests on it: take away what holds a wall up
  and it falls, as loose bodies, on whoever is under it.
- The fallen are not gone. One of the crew who dies waits by the beacon's lamp as a spirit.
  While any wait, the beacon gathers light: full in four minutes by itself, half as fast again
  for every cairn light that burns for the hold. When it is full, click the beacon and one of
  them walks out of the light. The hold is lost when the beacon falls, or when nobody is left
  alive and nobody waits.
- The crew walks up stairs. Without them it has to jump, one level at a time, which costs time
  (more with a load). Nobody can climb two levels at once, and the crew will not dig a pit it
  cannot get out of, so run stairs into deep quarries and up to wall tops.
- The crew get in each other's way. Where two meet they keep to the right, and nobody walks
  into the back of whoever stops in front of them. Round someone standing in the way they go by
  the next cell over, and an idle hand steps aside when asked. Where there is no other way (a
  wall top, a stair, a bridge or a mine one cell wide) the one who has to get by waits a moment
  and then runs into the other, and both go down and tumble wherever they were heading: off the
  wall, if it is that close. A fall of two cells or more hurts, crew and raiders alike (nine for
  every cell past the first one and a half, of the 42 a hand can take). Wide walkways and a
  second stair cost less than a builder.
- Raiders cannot climb masonry, so they break it. They can use stairs: keep yours inside.

  | Raider | What it does |
  | --- | --- |
  | Scuttler | Quick, weak and many, from the first night. Goes for the crew and gnaws at walls |
  | Breaker | From the second night. Slow and tough, with a club that takes stone apart |
  | Lobber | From the third night. Stays back and throws tar over the wall |
  | Maw | On the seventh night and after. Vast and slow; no ward slows it and no fall hurts it |
  | Warden | Two scuttlers and a breaker guard each drowned light, day and night, within its gloom; more come out to break a kindling ward |

- A wall alone only buys time. Leave a gate for your own crew and add machines from the third
  night on. The ballista hits hard and takes about a quarter of a minute to wind back.
- Wards work only where light reaches. The beacon lights 14 cells around it, a relay lamp
  standing in light carries it 8 cells further (relays chain), and a lit cairn lights 9 cells
  of its skerry. A ward outside the light stands dark and does nothing.

  | Lamp | What it does |
  | --- | --- |
  | Relay lamp | Carries the light on |
  | Sear ward | Burns and slows every raider near it; a wall shades them from it |
  | Spark ward | Throws bolts fast at the nearest raider, then has to cool after a burst |
  | Mend ward | Heals the crew standing round it |
  | Kindling ward | Set within 3 cells of a cold cairn, wakes it in about three quarters of a minute |

  A relay shows what it does: a thread of light runs to it from where it takes its light, and
  from it to every lamp it lights, with a mote moving the way the light goes.

- A drowned light is an enemy until you take it. One raider in ten of each night comes from
  each of the four, ashore where the island faces it, and sea-things stand the daylight near
  it: its guard keeps to the gloom, 8 cells round the cairn, sets upon whoever comes into it,
  and is made up again at dusk. A kindling ward needs twice as long on it, and while the ward works the light calls
  wardens out of the water to break the ward. Once it burns clean, its share of every raid
  stays in the sea and the light is yours like any other.

## Playing together

Several players can keep one hold: everyone commands the same crew, builds on the same walls
and sees where the others point. There are no sides; pause and speed are everyone's.

1. One player serves the game to the others:

   ```bash
   npm run host
   ```

   It prints the address to open, for example `http://192.168.1.20:5190`. (`npm run dev`
   works too, but only for windows on the same machine.)
2. On the title screen choose **Play together**, type a name and a name for the hold, and
   join. **Copy the link to invite** gives a link that opens the same hold.
3. The first player in the hold is the host: they choose the island and begin. Up to ten can
   play. Whoever has the link can still join later; their game then runs forward from the
   first morning until it is level with the others.

How it works: every player's machine runs the whole game. Only orders travel, through a small
relay that is part of the server (`server/relay.mjs`), which hands everyone the same orders in
the same numbered turns, ten a second. Now and then the players' games send the relay a
fingerprint, and the game says so if two of them are no longer the same.

What to know before relying on it:

- **There is no password: the hold's name is the key.** Anyone who can reach the address and
  knows the name can join, give orders and write in the chat. The name the game offers is eight
  random letters, which nobody is going to guess; a name you type yourself is as safe as it is
  hard to guess. Send the link only to those you want in the hold.
- **Use the same browser on every machine.** The games stay the same because every machine
  does the same arithmetic. Different browser engines may round some of it differently, and
  the games would then drift apart. The game reports a drift but cannot repair it: start a new
  hold.
- **If the line drops** the game goes on alone on that machine. Load the page again and join
  the hold to get back; the game is replayed to where the others are, which takes longer the
  further the game has come.
- **When the game is won or lost** it is over for everyone; a new game needs a new hold.
- **The server has to stay up.** If the player who ran `npm run host` stops it, the line drops
  for everyone.

## Deploying

The game is a page of static files plus one small process for shared play. Both come from
`server/serve.mjs`, which needs Node 20 or newer and the built game, and nothing installed:

```bash
npm run build
```

```bash
npm run serve
```

That serves the game at the root of port 8080 and answers the relay at `/relay`. The files are
read into memory once and compressed; the settings (`PORT`, `MOUNT`, how many holds) are listed
at the top of the file.

**In a folder of a site.** Every address in the built page is relative to the page, and the page
asks for the relay next to itself, so one build runs at `https://example.org/` and at
`https://example.org/tidehold/` alike. Either the site's proxy takes the folder off the path
before it hands the request on, or the server is told its folder with `MOUNT=/tidehold`.

**Published by CI.** CI (`.github/workflows/ci.yml`) tests every push. A push to `main` that
passes publishes the `deploy` branch: the built game, the server, and `dist/version.json`, which
says which commit it was built from. It is one commit, replaced each time, so no host ever runs
npm.

**On a site that keeps its games up to date by itself.** [deploy/host](deploy/host) holds two
small programs for a site that runs Caddy and Docker Compose:

- `fetch.mjs` reads the site's list of games and asks each game's repository, once a minute,
  where its published branch is. When the branch has moved it downloads that commit's files,
  checks them and changes the game over.
- `run.sh` runs the game's server from those files, starts the new release when one arrives,
  and goes back to the release before it if the new one will not stay up.

So the game is published by a push to `main` and is live a minute or two later. The site is
deployed only when the site itself changes.

What such a site takes on trust is the branch: what is published there is what it serves. What
it never does is build, install or run anything of the game's to get the files:

- **The files are plain files.** A release that holds a link is refused, because the site's
  proxy would follow it out of the game's folder; so is a path that climbs out of the release,
  and an archive that is not the commit that was asked for. The release in use stays.
- **The game's server is held tightly.** Its container has nothing to write to, no Linux
  capabilities, and a closed network: it can talk to the proxy and to nothing else, not the
  rest of the site, not the machine's other ports and not the internet.
- **The fetcher is the only part that reaches out**, and it runs nothing of what it fetches.

[deploy/compose.yml](deploy/compose.yml) with [deploy/Caddyfile](deploy/Caddyfile) is a small
stand-in site that shows all of it. CI runs it on every push against a stand-in forge on its own
machine: the game is fetched, served from `/tidehold` next to other routes, replaced when a new
release is published, and kept when a broken one is; and CI checks from inside the game's
container that it can reach nothing. A real site copies the folder `deploy/host`, lists its
games in `host/games.txt`, and takes the services, the volume, the networks and the marked
blocks of the Caddyfile from the stand-in.

The list is read again at every look, so a game is added to a site by a line in the list, with
nothing to restart. A game that is only files (kind `files`) needs no more than that line: it
is fetched the same way and served by the proxy itself, at `/<name>/`. A game with a server of
its own (kind `server`) also needs its service and its route, as Tidehold has; its published
branch has to hold `server/serve.mjs`, which is started with the site's Node and nothing
installed. Only public repositories can be listed: the fetcher signs in nowhere.

The site's `status.json` says which commit each game is at, and what went wrong if anything
did. Check a copy from the outside:

```bash
npm run sitecheck -- https://example.org/tidehold/
```

With `--commit` and `--wait` the check first waits for the copy to be a given build. That is how
CI ends a push to `main` where the repository secret `LIVE_URL` names a live copy: it waits for
that site to take the new build by itself, and fails if it has not after ten minutes. (A secret
only to keep the address out of a public log.) `status.json` says what a site fetched; a game's
own `version.json` says what it is running, which is the release before if the newest would not
start.

**As a container.** `Dockerfile` puts the built game and the server into a Node image that runs
read-only, as an ordinary user, without any Linux capabilities. It is on the `deploy` branch
too, for whoever wants the game as an image; CI builds and runs it on every push.

What a public copy means:

- **Anyone can open the page and play alone**, and anyone can open a hold. Sixteen holds can
  exist at once, of ten players each; a hold that stands empty for two minutes is closed.
- **Strangers stay out of a hold only by not knowing its name** (see above).
- **Nothing is kept.** There are no accounts, the server stores nothing, and it writes down no
  names: its log says how many holds and players there are, and what went wrong.
- **A new release ends the shared games that are running**: when the server changes over, the
  line drops for everyone, and they start a new hold. Games played alone are untouched, they
  run in the browser.

## Art

Every model is built in code, in `src/art`, when the game starts. There are no model or texture
files to download or export.

| File | What it makes |
| --- | --- |
| `kit.ts` | The modelling tools: bevelled boxes, lathes, tubes, cut stone, vertex colour, and shade baked into the corners of a model by casting rays against it |
| `palette.ts` | The one palette every model draws from |
| `build.ts` | Stone, the long stone two cells long, timber, rounded stone, pillars, stairs, corner stairs, the double gate two cells wide and two high, bridge spans and their rope rails, whole and damaged, rubble |
| `machines.ts` | The two-by-two stockpile, the weapon rack, sawhorse, loom, furnace, lamp bench, ballista, catapult, powder keg, spikes, brazier, the five lamps, the cairn light (cold, lit and drowned) and the beacon |
| `goods.ts` | What lies in a store: each material as it stands in a two-by-two stockpile at every level of fullness (logs, blocks of stone, planks, a crate of gravel and so on), the kerb that shows what a stockpile is kept for, and the loose heaps left on the ground |
| `folk.ts` | The crew: one body per trade (eight), limbs, tools, shield, and a load for each material |
| `arms.ts` | Weapons and lamps as things that are kept: blades and bows hanging on a rack, lamps standing dark on a stockpile, and each of them lying loose where it fell |
| `tideborn.ts` | The four raiders |
| `nature.ts` | Pines and rowans three logs tall, the round logs they fall into, flax, boulders, ore outcrops, brimstone vents, the rock that comes loose when its ground is dug away, lumps on bared lodes, turf, arrows, tar, thrown stone, the wisp of one of the fallen, and the pennon that marks what you pointed at |

A model is one merged mesh with a colour and a surface value (roughness, metal, glow) on every
corner, and all models share one material. Figures are drawn from a few instanced parts each
(body, arms, legs, tool) that `src/render/unitsView.ts` poses every frame. Parts of machines
that move are found by name: `turret`, `kick`, `bolt`, `arm`, `shot`, `flame`, `saw`, `beater`,
`bellows`, `fire`, `light`, `hot`, `cold`, and `lamp` and `beams` on the beacon.

To look at the models on their own, open `http://localhost:5183/gallery.html` while the dev
server runs. It shows each group under the game's own light, with buttons for poses and time
of day, and `gallery.cam(yaw, pitch, distance)` in the console moves the camera.

## How it is put together

| Folder | What is in it |
| --- | --- |
| `src/sim` | The game itself: islands and what they are made of, mines, blocks and support, stores, light, crew, workshops, raiders, physics. No browser code, so it runs headless. |
| `src/art` | Every model, built in code (see Art above) |
| `src/render` | three.js scene, sky and water, terrain mesher, instanced blocks, units, particles, post-processing |
| `src/ui` | HUD, menus, mouse and keyboard, minimap |
| `src/audio` | Sound effects and music, all synthesised with WebAudio (no audio files) |
| `src/net` | Shared play on the player's side: sends orders, runs the turns the relay hands out, catches up after a late join |
| `server` | The relay for shared play (`relay.mjs`) and its WebSocket server (`ws.mjs`), on Node's own modules; `vite.config.ts` attaches it to the dev and preview servers, and `serve.mjs` serves it together with the built game for a deployment |
| `deploy` | What a host needs, as a small stand-in site that CI runs: the Caddy block that serves the game from a folder of a site (`Caddyfile`), the container with its limits and its closed network (`compose.yml`), and the note that goes on the `deploy` branch |
| `scripts` | `simtest.ts`, `balance.ts`, `nettest.ts`, `relaytest.mjs`, `sitecheck.mjs`, and `hosttest.mjs` with the stand-in forge it uses |

The simulation runs at a fixed 60 ticks a second and tells the rest of the game what happened
through a list of events; game speed runs more ticks per frame. Everything a player can order
is a command (`src/sim/commands.ts`), a plain value that can be sent over a wire, and the
simulation draws its chances from one seeded source: the same island given the same commands at
the same ticks plays out the same, which is what shared play rests on. Physics is Rapier
(`@dimforge/rapier3d-compat`): blocks that lose their support, rubble, the logs of a felled
tree, thrown stone and fallen units are rigid bodies.

In the browser console, `tidehold` gives the running game for testing, for example
`tidehold.advance(60)` to run a minute at once (in a shared hold, `tidehold.drain()` runs every
turn that has arrived).
