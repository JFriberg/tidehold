# Tidehold

A castle-building strategy game with physics that runs locally in the browser.

Tidehold is an original game. It belongs to the genre where you command a crew of small
workers, gather resources, raise a castle block by block and defend it at night, but its name,
world, characters, art, levels and music are its own.

A handful of islanders keep a beacon burning on a rock in a cold sea. By day they fell trees,
quarry the ground, work what they bring home into planks, rope and iron, and build whatever you
draw. At night things walk out of the water and head for the light. Hold it for seven nights.

Four skerries lie off the home island, each across a strait that has to be bridged, each with
richer lodes and a cairn light. Some lights are only cold; those across the widest straits the
sea has taken, and they send raiders of their own. Wake a light and one more islander arrives
every dawn.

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

Needs Node 18 or newer (the two network tests and `sitecheck` need Node 21 or newer).

## Playing

- **Build:** the toolbar has four groups (Masonry, Works, War, Wards). `Tab` switches group
  and `1`-`8` pick a piece of the open one; then drag on the ground. `R` / `F` raise and lower
  the wall, `Shift`-drag fills a rectangle, `Alt`-drag draws a ring.
- **Masonry:** stone `1`, timber `2`, rounded stone `3`, pillar `4`, stairs `5`, corner stairs
  `6`, gate `7`, bridge span `8`.
- **Rounded stone (`3`):** a block with one corner rounded off. At a wall corner the round side
  turns outwards by itself (`Z` turns it by hand); `Shift`-drag two by two for a round turret.
- **Pillar (`4`):** a slender post that carries what is built on it. The crew walks past it and
  archers shoot past it; a deck reaches one cell out from each pillar.
- **Stairs (`5`):** click to set one flight (`R` / `F` turn it), or drag from the bottom step
  to run a staircase up, with stone laid under each flight.
- **Corner stairs (`6`):** one flight that turns a quarter as it climbs. `R` turns the way in,
  `F` swaps left for right. Stack them for a winding stair in a tower one cell wide.
- **Bridge (`8`):** drag from the shore out over the water. Spans carry themselves six cells
  from their last support; a pier of stone or timber under the deck takes it further.
- **Stockpile (Works `1`):** click or drag a row of pallets; `Shift`-drag lays a yard with
  aisles. `R` / `F` choose what the pallets are kept for before you lay them. Later, click a
  pallet (`Shift`-click for its whole yard) and pick from the ring.
- **Ground:** `G` and drag marks ground to dig; `R` / `F` set how deep, up to eight levels at
  once. `T` fills it back in with earth.
- **Tunnel (`U`):** point at a bank or a pit wall and drag into it, or drag across open ground
  to cut a way down. `R` / `F` slope it. `C` cuts the view open at a level so you can see
  inside; `,` and `.` move the cut.
- **Crew:** the Crew panel moves hands between the eight trades. Guards need a blade, archers a
  bow. Click or box-select crew and right-click to send them, attack, gather, or work a workshop.
- **View:** `W A S D` or arrows move, `Q` / `E` or right-drag turn, scroll zooms, `H` goes home.
- **Other:** `X` take down, `B` ring the bell, `Space` pause, `+` / `-` speed, `F3` frame rate.
- **In a shared hold:** `Enter` writes to the others, `V` points at what is under your cursor.

The full list is under "How to play" in the game.

What the island gives:

| You want | It comes from | Who | Worked at |
| --- | --- | --- | --- |
| Planks | Trees, as logs | Woodcutter | Sawhorse: 1 log makes 2 planks |
| Stone | The rock under the soil, and boulders | Quarrier | |
| Earth | The soil on top, when you dig | Quarrier | |
| Rope | Flax, which is scarcer than trees | Forager | Loom: 1 flax makes 1 rope |
| Iron | Ore: rust-red outcrops, and the lodes under them | Miner | Furnace: 3 ore and 1 brimstone make 3 iron |
| Brimstone | Yellow vents, and the small pockets under them | Miner | |
| Brimglass | Iron and brimstone | | Lamp bench: 1 iron and 3 brimstone make 1 brimglass, cast only when a lamp is waiting for it |

A crafter works the sawhorse, loom, furnace and lamp bench, whichever is shortest of what it
makes. Brimstone is scarce: it fires the furnace, goes into brimglass and fills powder kegs.

Stores: the camp by the beacon holds 50 of each material, and a stockpile pallet holds 20 of
one. A pallet left to itself takes whatever is brought to it first; one you have assigned takes
only its material, shows it by the colour of its kerb, and has anything else carried off. The
counts at the top are what all stores hold together, and a material shows `full` when nothing
has room for more.

Gatherers stop when there is no room. A dig or a tunnel you marked goes on, and what cannot be
kept is set down by the work as a loose heap (up to 12 to a heap), shown as a dotted `+N` beside
the count at the top and carried in as soon as a store has room. The same happens to what a smashed stockpile
held, and to what a fallen islander was carrying.

What matters most:

- Blocks need support. Stone hangs two cells out from something that reaches the ground, timber
  three. Take away what holds a wall up and it falls, as loose bodies, on whoever is under it.
- The crew walks up stairs. Without them it has to jump, one level at a time, which costs time
  (more with a load). Nobody can climb two levels at once, and the crew will not dig a pit it
  cannot get out of, so run stairs into deep quarries and up to wall tops.
- Raiders cannot climb masonry, so they break it. They can use stairs: keep yours inside.
- A wall alone only buys time. Leave a gate for your own crew and add machines from the third
  night on. The ballista hits hard but is slow to load.
- Wards work only where light reaches. The beacon lights 14 cells around it, a relay lamp
  standing in light carries it 8 cells further (relays chain), and a lit cairn lights 9 cells
  of its skerry. A ward outside the light stands dark and does nothing.

  | Lamp | What it does |
  | --- | --- |
  | Relay lamp | Carries the light on |
  | Sear ward | Burns and slows every raider near it; a wall shades them from it |
  | Spark ward | Throws bolts at the nearest raider, then has to cool after a burst |
  | Mend ward | Heals the crew standing round it |
  | Kindling ward | Set within 3 cells of a cold cairn, wakes it in about a minute |

- A drowned light is an enemy until you take it. Two in every ten raiders of each night come
  from each drowned light, ashore where the island faces it, and sea-things stand the daylight
  near it. A kindling ward needs twice as long on it, and while the ward works the light calls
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

**As a container.** `Dockerfile` puts the built game and the server into a Node image that runs
read-only, as an ordinary user, without any Linux capabilities. CI (`.github/workflows/ci.yml`)
tests every push, then builds that image and runs it the way a host would, behind a real Caddy
that serves it from `/tidehold` next to other routes ([deploy/Caddyfile](deploy/Caddyfile)). A
push to `main` that passes publishes the `deploy` branch: the built game, the server and the
`Dockerfile`, one commit replaced each time. A host builds its image from that branch, so no
host ever runs npm.

A site that already runs Caddy and Docker Compose needs two additions, and
[deploy/compose.yml](deploy/compose.yml) with [deploy/Caddyfile](deploy/Caddyfile) is a small
stand-in site that shows both; CI runs it on every push. Into the site's compose file go the
`tidehold` service and the closed `tidehold` network, which the Caddy service joins. Into its
Caddyfile goes the marked block. The network is closed on purpose: the game's container can
talk to the proxy and to nothing else, not the rest of the site, not the machine's other ports
and not the internet, and CI checks that it cannot.

`docker compose up -d --build` then fetches the branch again and rebuilds if it has moved.
Afterwards, check the copy from the outside:

```bash
npm run sitecheck -- https://example.org/tidehold/
```

What a public copy means:

- **Anyone can open the page and play alone**, and anyone can open a hold. Sixteen holds can
  exist at once, of ten players each; a hold that stands empty for two minutes is closed.
- **Strangers stay out of a hold only by not knowing its name** (see above).
- **Nothing is kept.** There are no accounts, the server stores nothing, and it writes down no
  names: its log says how many holds and players there are, and what went wrong.
- **A redeploy ends the shared games that are running**: the line drops for everyone, and they
  start a new hold. Games played alone are untouched, they run in the browser.

## Art

Every model is built in code, in `src/art`, when the game starts. There are no model or texture
files to download or export.

| File | What it makes |
| --- | --- |
| `kit.ts` | The modelling tools: bevelled boxes, lathes, tubes, cut stone, vertex colour, and shade baked into the corners of a model by casting rays against it |
| `palette.ts` | The one palette every model draws from |
| `build.ts` | Stone, timber, rounded stone, pillars, stairs, corner stairs and gate blocks, bridge spans and their rope rails, whole and damaged, rubble |
| `machines.ts` | Stockpile pallet, sawhorse, loom, furnace, lamp bench, ballista, catapult, powder keg, spikes, brazier, the five lamps, the cairn light (cold, lit and drowned) and the beacon |
| `goods.ts` | What lies in a store: a heap for each material at five levels of fullness, the kerb that shows what a pallet is kept for, and the loose heaps left on the ground |
| `folk.ts` | The crew: one body per trade (eight), limbs, tools, shield, and a load for each material |
| `tideborn.ts` | The four raiders |
| `nature.ts` | Pines, rowans, flax, boulders, ore outcrops, brimstone vents, lumps on bared lodes, turf, arrows, tar, thrown stone |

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
| `src/sim` | The game itself: islands and what they are made of, tunnels, blocks and support, stores, light, crew, workshops, raiders, physics. No browser code, so it runs headless. |
| `src/art` | Every model, built in code (see Art above) |
| `src/render` | three.js scene, sky and water, terrain mesher, instanced blocks, units, particles, post-processing |
| `src/ui` | HUD, menus, mouse and keyboard, minimap |
| `src/audio` | Sound effects and music, all synthesised with WebAudio (no audio files) |
| `src/net` | Shared play on the player's side: sends orders, runs the turns the relay hands out, catches up after a late join |
| `server` | The relay for shared play (`relay.mjs`) and its WebSocket server (`ws.mjs`), on Node's own modules; `vite.config.ts` attaches it to the dev and preview servers, and `serve.mjs` serves it together with the built game for a deployment |
| `deploy` | What a host needs, as a small stand-in site that CI runs: the Caddy block that serves the game from a folder of a site (`Caddyfile`), the container with its limits and its closed network (`compose.yml`), and the note that goes on the `deploy` branch |
| `scripts` | `simtest.ts`, `balance.ts`, `nettest.ts`, `relaytest.mjs` and `sitecheck.mjs` |

The simulation runs at a fixed 60 ticks a second and tells the rest of the game what happened
through a list of events; game speed runs more ticks per frame. Everything a player can order
is a command (`src/sim/commands.ts`), a plain value that can be sent over a wire, and the
simulation draws its chances from one seeded source: the same island given the same commands at
the same ticks plays out the same, which is what shared play rests on. Physics is Rapier
(`@dimforge/rapier3d-compat`): blocks that lose their support, rubble, felled trees, thrown
stone and fallen units are rigid bodies.

In the browser console, `tidehold` gives the running game for testing, for example
`tidehold.advance(60)` to run a minute at once (in a shared hold, `tidehold.drain()` runs every
turn that has arrived).
