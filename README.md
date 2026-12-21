# Tidehold

A castle-building strategy game with physics that runs locally in the browser.

Tidehold is an original game. It belongs to the genre where you command a crew of small
workers, gather resources, raise a castle block by block and defend it at night, but its name,
world, characters, art, levels and music are its own.

A handful of islanders keep a beacon burning on a rock in a cold sea. By day they fell trees,
quarry the ground, work what they bring home into planks, rope and iron, and build whatever you
draw. At night things walk out of the water and head for the light. Hold it for seven nights.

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
| `npm run simtest` | Play the simulation headless and check it (no browser needed) |
| `npm run balance` | Play seven nights with four styles of play on three islands and print how each fared |

Needs Node 18 or newer.

## Playing

- **Build:** pick a tool with `1`-`0` or `K` `P` `L` `O` and drag on the ground. `R` / `F`
  raise and lower the wall, `Shift`-drag fills a rectangle, `Alt`-drag draws a ring.
- **Stairs (`3`):** click to set one flight (`R` / `F` turn it), or drag from the bottom step
  to run a staircase up, with stone laid under each flight.
- **Ground:** `G` and drag marks ground to dig, one level for each pass. `T` fills it back in
  with earth.
- **Crew:** the Crew panel moves hands between the eight trades. Guards need a blade, archers a
  bow. Click or box-select crew and right-click to send them, attack, gather, or work a workshop.
- **View:** `W A S D` or arrows move, `Q` / `E` or right-drag turn, scroll zooms, `H` goes home.
- **Other:** `X` take down, `B` ring the bell, `Space` pause, `+` / `-` speed, `F3` frame rate.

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

A crafter works the sawhorse, loom and furnace, whichever is shortest of what it makes.
Brimstone is scarce: it fires the furnace, charges wards and fills powder kegs.

What matters most:

- Blocks need support. Stone hangs two cells out from something that reaches the ground, timber
  three. Take away what holds a wall up and it falls, as loose bodies, on whoever is under it.
- The crew walks up stairs. Without them it has to jump, one level at a time, which costs time
  (more with a load). Nobody can climb two levels at once, and the crew will not dig a pit it
  cannot get out of, so run stairs into deep quarries and up to wall tops.
- Raiders cannot climb masonry, so they break it. They can use stairs: keep yours inside.
- A wall alone only buys time. Leave a gate for your own crew and add machines from the third
  night on. A ward sears and slows every raider its light reaches, and a wall shades them from
  it, so set wards on the wall top. The ballista hits hard but is slow to load.

## Art

Every model is built in code, in `src/art`, when the game starts. There are no model or texture
files to download or export.

| File | What it makes |
| --- | --- |
| `kit.ts` | The modelling tools: bevelled boxes, lathes, tubes, cut stone, vertex colour, and shade baked into the corners of a model by casting rays against it |
| `palette.ts` | The one palette every model draws from |
| `build.ts` | Stone, timber, stairs and gate blocks, whole and damaged, rubble |
| `machines.ts` | Depot, sawhorse, loom, furnace, ballista, catapult, powder keg, spikes, brazier, ward and the beacon |
| `folk.ts` | The crew: one body per trade (eight), limbs, tools, shield, and a load for each material |
| `tideborn.ts` | The four raiders |
| `nature.ts` | Pines, rowans, flax, boulders, ore outcrops, brimstone vents, lumps on bared lodes, turf, arrows, tar, thrown stone |

A model is one merged mesh with a colour and a surface value (roughness, metal, glow) on every
corner, and all models share one material. Figures are drawn from a few instanced parts each
(body, arms, legs, tool) that `src/render/unitsView.ts` poses every frame. Parts of machines
that move are found by name: `turret`, `kick`, `bolt`, `arm`, `shot`, `flame`, `saw`, `beater`,
`bellows`, `fire`, `light`, and `lamp` and `beams` on the beacon.

To look at the models on their own, open `http://localhost:5183/gallery.html` while the dev
server runs. It shows each group under the game's own light, with buttons for poses and time
of day, and `gallery.cam(yaw, pitch, distance)` in the console moves the camera.

## How it is put together

| Folder | What is in it |
| --- | --- |
| `src/sim` | The game itself: island and what it is made of, blocks and support, crew, workshops, raiders, physics. No browser code, so it runs headless. |
| `src/art` | Every model, built in code (see Art above) |
| `src/render` | three.js scene, sky and water, terrain mesher, instanced blocks, units, particles, post-processing |
| `src/ui` | HUD, menus, mouse and keyboard, minimap |
| `src/audio` | Sound effects and music, all synthesised with WebAudio (no audio files) |
| `scripts` | `simtest.ts` and `balance.ts` |

The simulation runs at a fixed 60 ticks a second and tells the rest of the game what happened
through a list of events; game speed runs more ticks per frame. Physics is Rapier
(`@dimforge/rapier3d-compat`): blocks that lose their support, rubble, felled trees, thrown
stone and fallen units are rigid bodies.

In the browser console, `tidehold` gives the running game for testing, for example
`tidehold.advance(60)` to run a minute at once.
