# Tidehold

A castle-building strategy game with physics that runs locally in the browser.

Tidehold is an original game. It belongs to the genre where you command a crew of small
workers, gather resources, raise a castle block by block and defend it at night, but its name,
world, characters, art, levels and music are its own.

Three islanders keep a beacon burning on a rock in a cold sea. By day they fell trees, dig and
mine the ground, work what they bring home into planks, stone, rope and iron, and build
whatever you draw. At night things walk out of the water and head for the light. It is mostly a
game about building: there is plenty of everything, and the question is what you make of it.

You choose where the lighthouse stands: on any level ground that is not a mountain's. The land
is nine islands. Three big ones lie across straits ten to fourteen cells wide and five islets
closer in, each with a cairn light, and every strait has to be bridged. Six lights are only
cold; the two across the widest straits the sea has taken, and they send raiders of their own
and are guarded day and night. Wake a light and the beacon's lamp makes one more soul every
dawn.

**Game** on the title screen sets what you play for:

| Game | What it is |
| --- | --- |
| Survive the tide | Hold the beacon night after night. Seven nights earn bronze, fourteen silver, and twenty-one gold and the game |
| Capture the lights | Wake every cairn light on the water. The raids stop growing after the twelfth night; no medals |
| Build only | No raiders, no drowned lights, no nights to count |
| Sandbox | Build only, and every piece is set without materials: nothing has to be gathered for it |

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
| `npm run savetest` | Save a hold to a file, load it, and play both on side by side: the two have to stay the same game, byte for byte |
| `npm run balance` | Play the twenty-one nights with four styles of play on three islands and print how each fared, and which medal it earned (name one style to play only that) |
| `npm run nettest` | Play shared games headless, through a real relay, and check that every player's game stays the same game |
| `npm run relaytest` | Check the relay by itself: joining, turns, late joins, limits, the wire format |
| `npm run hosttest` | Check the two programs a site fetches and runs the game with (`deploy/host`), against git repositories of its own making |

Needs Node 18 or newer (the two network tests and `sitecheck` need Node 21 or newer; `hosttest` needs git).

Reading `npm run balance`: the night a hold falls tips on small things once the hold is near
the edge, so one changed line can move it by several nights either way. To judge a change, play
it and the code before it on six islands or more (`npm run balance -- 11 walls`, one island and
one style to a run), and compare the beacon's health at each dawn over the first ten nights and
the hands lost, not only the last night. `jitter=3` plays the same island and style with another
run of luck (the dice are thrown three times first): how far apart such runs end, on the same
code, is how much one result is worth.

## Playing

- **A new hold** begins with the lighthouse in your hand: move over the land and click where it
  should stand, on level ground and not on a mountain. Nothing happens until you do. Three
  hands come with it, and nothing else. Then the game puts a sawhorse in your hand: click where
  it should stand. It is made of one felled log,
  brought from where its tree fell. Drag a gather area (`9` or `J`) over a wood. Then lay out
  stockpiles (section `6`): each costs two planks, which is what one log gives. Until a
  stockpile stands the crew fells trees and gathers nothing else. The crew says what is wanted
  next in a line over their heads.
- **Build:** the build bar has nine sections on the keys `1`-`9`. A key, or a click, takes the
  piece you last used from its section; pressed again it steps to the next. Hold the button
  down, or right-click it, and the whole section opens: let go over the piece you want. `Tab`
  opens all the sections at once, and `P` takes up the same piece as the one under the cursor.
  Then drag on the ground. What you hold is shown as it will stand: the piece itself, in its
  own shape and turned the way it will be set. `R` / `F` raise and lower the wall, up to
  twelve high; `Z` turns a piece; `Shift`-drag fills a rectangle, `Alt`-drag draws a ring.

  | Key | Section | Pieces |
  | --- | --- | --- |
  | `1` | Stone | Stone block, long stone |
  | `2` | Timber | Timber block, post, braced post, beam, framed wall, window, palisade, fence, fence corner, roof, roof corner, roof ridge, roof peak |
  | `3` | Masonry | Pillar, crown pillar, crown pier, bollard, loop stone, corner loop, tee loop, cross loop, niche stone, parapet, corner parapet, inner parapet, parapet pier, merlon, gabled merlon, pointed merlon, slit merlon, coping, cap stone, corbel, corner corbel, ledge, channel stone with its corner, tee, cross and end; then rounded stone, bay stone, long bay stone, round end |
  | `4` | Stairs | Stone stairs, stair stone, walled stairs, corner stairs, wooden stairs |
  | `5` | Ways | Door, gate, reinforced gate, bridge span |
  | `6` | Works | Stockpile, weapon rack, sawhorse, loom, furnace, lamp bench; then the armourer's, bowyer's and fitter's benches |
  | `7` | War | Ballista, catapult, powder keg, spikes, brazier |
  | `8` | Lamps | Relay lamp, sear ward, spark ward, mend ward, kindling ward |
  | `9` | Work | Gather, dig, mine, fill, level |
- **Long stone:** one stone two cells long, set in one go, and made from one block of stone
  like any other. It ties a wall together, and laid across two posts it closes the gap between
  them.
- **Rounded stone:** a block with one corner rounded off. At a wall corner the round side turns
  outwards by itself; `Shift`-drag two by two for a round turret.
- **Shaped stone** (most of the Masonry section) turns itself to fit what stands round
  it: its face out over the drop, a corner piece away from the walls it joins.
- **Pillar:** a slender post that carries what is built on it. The crew walks past it and
  archers shoot past it. It is a bridge's post too: a deck hangs from it by rope, twice as far
  out as its head stands above the deck.
- **Stairs:** click to set one flight, or drag from the bottom step to run a staircase up, with
  stone laid under each flight.
- **Stair stone:** a flight and a block in one piece, one cell wide and two long: the steps
  rise to the block behind them, and the next stair stone stands on that block. A run of them
  is a staircase with nothing to lay under it.
- **Walled stairs:** a flight with a cheek wall down one side; `Shift`+`Z` swaps the side.
- **Wooden stairs:** a flight of timber, light and quick to set.
- **Corner stairs:** one flight that turns a quarter as it climbs. `Z` turns the way in,
  `Shift`+`Z` swaps left for right. Stack them for a winding stair in a tower one cell wide.
- **Timber frame:** posts and braced posts carry beams, and a beam reaches four cells from a
  post. Framed walls and windows fill a house wall, a palisade is a quick wall of stakes, and a
  fence keeps things out without stopping an arrow. Fences join the fences beside them, so
  corners, tees and crossings come by themselves. The crew walks past a post and under a
  beam. A post also props a mine roof.
- **Roof:** a slope of shingles starts on a wall top and climbs inwards, each course resting on
  the one below, three courses up. A ridge closes two slopes and a peak four. A roof is set
  from the floor inside, up to five cells below it. Take its wall away and it comes down.
- **Wall tops:** merlons (plain, gabled, pointed, and with a slit to shoot through), parapets
  with outer and inner corners, and channel stones for a gutter or a pattern. A crown pillar
  carries what is built two cells out from its head, a crown pier three.
- **Door and gates:** a door is one cell wide and two high, of planks (3 planks). A gate is a
  double gate, two cells wide and two high, of timber bound with iron (8 planks and 2 iron). A
  reinforced gate is the same in iron throughout (10 iron), and the hardest thing in a wall to
  break. The crew walks through all three, raiders have to break them, and a wall can run on
  over the top.
- **Bridge deck:** it hangs on ropes. On its own a deck juts one cell from its footing; further
  out it has to hang from a post, a wall or a pillar whose head stands higher than the deck. A
  post carries deck twice as far as its head stands above it (four cells up, eight cells out),
  and none carries further than sixteen. Raise a post on each bank, and a pier with a post in
  mid-channel where the strait is wide, then drag the deck from shore to shore.
- **Stockpile:** stands on two cells by two, is two high and costs two planks. Click for one,
  drag for a row, `Shift`-drag for a yard with aisles. `R` / `F` choose what they are kept for
  before you lay them. Later, click one (`Shift`-click for its whole yard) and pick from the
  ring.
- **Weapon rack:** two cells long; holds four of one kind of arms: halberds, swords and
  shields, crossbows or bows. Soldiers take their arms from a rack and change clothes there.
- **Works and engines:** the sawhorse, the loom and the four benches are two cells long; the
  furnace, the ballista and the catapult stand on two cells by two and are two high. `Z` turns
  a workshop to face the way you want.
- **Furnace:** it smelts by itself. Click it to see its hopper (80 ore and 80 brimglass at
  most, kept filled by the crew) and its plate (8 bars at most; full, the furnace waits).
- **Benches:** nothing is made at a bench unasked. Click it and press `+` for each thing you
  want made; up to eight wait in its list, and `-` takes one back.
- **Beacon:** click it for its panel. Only there do you see the souls by the lamp, how far
  each one in the making has come and when the next is due, and only there do you call them
  out.
- **Stores (`N`):** the top bar does not count what the hold has: you read that off the
  stockpiles. This panel lists it all when you want the sum, and sets a max for each thing the
  crew gathers or makes by itself; at the max they stop. Arms, lamps and metal parts are made
  to order and have no max.
- **Gather area (`J`):** drag over the land, then choose what is gathered there (logs, flax,
  gravel, ore, brimglass, in any mix) and the most hands it may have. Nothing is gathered
  outside one.
- **Work (`K`):** lists every place of work, each with the most hands it may have: Build &
  carry, Workshops, and every gather area, dig, mine, fill and levelling. The game shares the
  hands out over all of it as evenly as it can.
- **Defence (`O`):** sets how many of the crew are halberdiers, knights, arbalists and archers.
  The Work panel's top line says how many hands are armed, and so do no other work.
  In a narrow window Stores, Work and Defence show one at a time: opening one closes the others.
- **Signs:** work that stands still says why, where it stands. A hand who cannot get on shows a
  small sign over their head, and so does the plan, the area or the workshop itself: what it is
  waiting for (stone, planks, ore...), no room in the stores, or no way there. One sign stands
  for a stretch of plans that lack the same thing, on the plan nearest their middle.
- A plan nobody can reach is tried again after seven seconds. If it stands on its own and
  nothing has changed, the wait doubles each time, up to 56 seconds, so nobody keeps fetching a
  stone for it; anything built, dug or taken down ends the wait. Where building is going on
  close by (a bridge laid span by span) the wait stays short.
- **Point at a thing:** click a tree's trunk, a boulder, an outcrop, flax, a block, something
  fallen or the ground, and a ring offers what can be done with it: fell it and bring the logs
  in, break it up, pick the block up, fetch this first, dig here, level from here.
- **Dig (`G`):** drag to mark ground to dig from the top; `R` / `F` set how deep, up to twelve
  levels. The depth counts from the highest ground in the drag and nothing is dug below that
  level, so the floor comes out even. One hand works a cube and carries its load to a
  stockpile, and a dig goes down a layer at a time: nothing is dug more than two levels below
  the highest ground still to be dug in the same area. A pit that could not be walked out of
  gets a ladder at its edge, planned with the dig: it costs nothing, and only the crew climbs
  it. `T` fills ground back in, which costs nothing. What stands on dug ground comes down: a
  tree goes over, a boulder falls in and may break, flax is left lying, cut.
- **Level (`L`):** drag from a cell at the height you want. What stands higher in the area is
  dug down to it and what lies lower is filled up with spoil, by six levels at most.
- **Mine (`U`):** point at a bank or a pit wall and drag into it for a drift, or drag across open
  ground to cut a way down; `R` / `F` slope it. `Shift`-drag from a wall opens a gallery, a
  level room. Away from the shore a mine may go below the tide line, down to the bedrock. `C`
  cuts the view open at a level so you can see inside; `,` and `.` move the cut.
- **Lamps and wards** stand on the ground or hang on a stone wall: point at the side of the
  wall. To move one, click it, choose Move, then click where it should stand. One of the crew
  takes it up and carries it there; it costs nothing, and it works where it stands until it is
  fetched.
- **Crew:** click or box-select crew and right-click to send them, attack, or fell and cut
  there and then. Each has a name over their head. Idle hands sit down in a ring by the beacon.
- **View:** `W A S D` or arrows move, `Q` / `E` or right-drag turn, scroll zooms, `H` goes home.
- **Other:** `X` take down, `B` ring the bell (all hands drop their errands and come to the beacon at once;
  soldiers hold their posts; ring again for the all-clear), `Space` pause, `+` / `-` speed,
  `M` sound, `F3` frame rate.
- **Save and load:** `Esc` opens the menu. **Save to file** downloads the hold as a `.tidehold`
  file; **Load from file** there, or **Load** on the title screen, opens one. A save holds the
  whole game as it stands, and a loaded game plays on exactly as the saved one would have.
  Solo games only: a shared hold is not saved.
- **In a shared hold:** `Enter` writes to the others, `V` points at what is under your cursor.

The full list is under "How to play" in the game.

What the land gives:

| You want | It comes from | Worked at |
| --- | --- | --- |
| Planks | Trees: three strokes of the axe, and one comes down as 3 logs | Sawhorse: 1 log makes 2 planks |
| Stone | Gravel: every cube of grey rock is a load of 20, and so is each stroke at a boulder | No workshop: a stockpile full of gravel (80, four loads) is set into 4 blocks of stone |
| Rope | Flax: a load of 20 from each stand cut | Loom: 5 flax make 1 rope |
| Iron | Ore and brimglass: a load of 20 from each cube of rock streaked rust-red or crusted yellow, from the outcrops and vents, the lodes below and the inside of the mountains | Furnace: 10 ore and 10 brimglass make 1 bar every 30 seconds, by itself |
| Metal parts | Iron | Fitter's bench, to order: 1 iron makes 1 part |
| Lamps and wards | Iron and brimglass | Lamp bench, to order: 1 iron and 5 brimglass for a relay lamp or a sear ward, 40 for a spark or a mend ward, 80 for a kindling ward |
| Arms | Planks, iron, rope and metal parts | To order. Armourer's bench: halberd and helm (1 plank, 1 iron), sword, shield and full helm (5 iron), crossbow (2 iron, 1 rope, 2 metal parts). Bowyer's bench: bow and quiver (2 planks, 1 rope) |
The land lies in broad, flat terraces: a low plain round the beacon and round every cairn,
tablelands a few levels above it, ramps up to them and canyons cut between, and a few close
woods. Two great mountains stand on the home island and one on each of the big islands across
the water: broad masses of bare rock with a cliff three cells high at the foot all the way
round, which shut off what lies behind them until you cut through or build over. Their skin is
plain rock; inside they are rich in ore and brimglass.

The ground is the quarry. Brown soil is only in the way and gives nothing. Every cube of rock,
ore or brimglass is one load of 20 of what it is, at any depth; deep down, and inside the
mountains, the ore and the brimglass lie in clusters, body beside body. The hands at the
workshops work the sawhorse and the loom without being asked, keep the furnace fed, and make
at the benches what you have ordered there.
A felled tree comes down as three logs, each two cells long, and one hand goes to a tree. A log
is round: it rolls a few cells down a slope and then lies still. A trunk brings down the tree
it falls into and knocks over whoever stands in its way. Each log is a load of its own. A
felled tree's place bears a sapling only after five to seven days; cut flax is up again the same
day, and can be built over.

Stores: there is no camp. Only what lies on a stockpile can be built with, and a builder
carries each piece from there to the work by hand, walking slower under a load. A stockpile is
two cells by two and two high, costs two planks, and holds one kind of thing: 80 gravel, ore,
brimglass or flax (four loads), 4 logs, 4 blocks of stone, 12 planks, bars of iron, ropes or
metal parts, or 4 lamps or wards of one kind. A weapon rack holds 4 of one kind of arms. Lamps
and wards are made at the lamp bench and stand on a stockpile until one is set out. Iron stays
on the plate of the furnace that made it, and is carried to a stockpile only if one is kept
for iron.
Left to itself a stockpile takes whatever is brought to it first; one you have assigned takes only its
material, shows it by the colour of its kerb, and has anything else carried off as soon as
another store has room for it. Nothing is counted up in the top bar: the stockpiles show what
lies on them, and Stores (`N`) has the sums.
Gatherers stop when there is no room, and a workshop makes nothing it has nowhere to put. A
dig or a mine you marked goes on, and what cannot be kept is set down by the work as a loose
heap (up to 80 of gravel, ore, brimglass or flax, 12 of anything else) and carried in as soon
as a store has room. The same happens to what a smashed stockpile held, and to what a fallen
islander was carrying. Blocks that fall off a wall and logs lie where they came to rest until
someone carries them home. What lies where something is built is set down beside it, never in
a doorway, and a gate that is broken down drops its timbers beyond the gateway.
What matters most:

- Blocks need support. Stone hangs two cells out from something that reaches the ground, timber
  three. Any block can be taken up again, whatever rests on it: take away what holds a wall up
  and it falls, as loose bodies, on whoever is under it.
- The crew are souls the beacon's lamp has made. It makes a new one every morning, and one more
  for every cairn light that burns for the hold. One of the crew who dies is made again, by
  itself, over two full days, and is ready on the morning after, under the same name. A soul
  that is ready dances round the lamp as a small spirit of light. Click the beacon for its
  panel: only there do you see how the souls come on, and only there do you call them, out to
  work or back from the dead. The rock feeds thirty hands. The hold is lost when the beacon
  falls.
- Soldiers come in four trades, set in Defence (`O`). Each needs its arms from a bench, takes
  them from a weapon rack and changes into the clothes of the trade. Until the arms are there
  they work like everyone else, at the saw and the loom as well as the wall, and the Work panel
  counts them. So a hold whose every hand is set down as a soldier still makes the planks its
  bows need. The arms come first, though: once a rack holds some, whoever waits lets go of the
  work, takes what they carry to a store and fetches them, and with the arms in hand they leave
  the work.
- Archers and arbalists shoot at the nearest raider in plain sight, and loose from where they
  lean, so the arrow clears the wall they stand on. With nobody in plain sight they lean out
  over the wall's edge for what stands tight at its foot, on either side and along it. From
  behind a second row of wall they cannot.

  | Soldier | Arms | What they do |
  | --- | --- | --- |
  | Halberdier | Halberd and helm | Keeps raiders at the length of the shaft and knocks them back |
  | Knight | Sword, shield and full helm | Stands in plate that turns a third of every blow, though not of a fall |
  | Arbalist | Crossbow | Shoots seldom and hard, from furthest off |
  | Archer | Bow and quiver | Shoots often |
- A day is eight minutes of light and two of night. At night the unarmed go inside the tower,
  out of reach of what comes ashore. By day, once nothing that came out of the sea is left, the
  beacon mends itself and so do the crew's wounds: whoever was hurt in the night is whole again
  by the afternoon.
- The crew walks up stairs. Without them it has to jump, one level at a time, which costs time
  (more with a load). Nobody jumps two levels at once. A pit too deep to walk out of gets a
  ladder with the dig, but a ladder is slow: run stairs into deep quarries and up to wall tops.
- A builder sets a piece up to two cells above their feet. A wall laid out higher than that is
  built as far as they reach, and the rest waits for stairs beside it.
- Nobody is left where there is no walking out. A hand who finds no way home from where they
  stand - up on a wall whose way down was built up, shut in a yard that has no gate yet -
  climbs out: down the face of the wall, or up it and over, slowly and unhurt. Nobody climbs
  for choice: stairs and a gate are still what makes a hold work.
- The crew get in each other's way. Where two meet they keep to the right, and nobody walks
  into the back of whoever stops in front of them. Round someone standing in the way they go by
  the next cell over, and an idle hand steps aside when asked. Where there is no other way (a
  wall top, a stair, a bridge or a mine one cell wide) the one who has to get by waits a moment
  and then runs into the other, and both go down and tumble wherever they were heading. Not at
  an edge, though: on the rim of a pit, a ledge or a wall top with no parapet, and a step from
  one, nobody runs anybody down. The two pull up, wait longer, and squeeze past with care. A
  fall of two cells or more hurts, crew and raiders alike (nine for every cell past the first
  one and a half, of the 42 a hand can take). Wide walkways and a second stair still save time.
- A mine's roof has to be held up. Rock left standing within two cells holds it, and so does a
  post set under it. A roof with nothing to hang on creaks for twenty seconds and then comes
  down, on whoever stands under it (30 of the 42 a hand can take), and the ground above sinks
  into the hole. Leave pillars in a wide room, or prop it while it creaks.
- Raiders do not climb. They jump one cube up and use stairs: keep yours inside. What stands
  higher they break, and what lies deeper they fill: at a moat or a pit in their way they fetch
  cubes of ground and set them in until they can cross. One with a cube carries it as a pale
  clod of earth over its back. The first night is quiet, and the
  raids grow slowly: a raider is about one and a half times as tough on the twenty-first night
  as on the first.

  | Raider | What it does |
  | --- | --- |
  | Scuttler | Quick, weak and many: two on the second night and two more every night up to the seventh, then one more a night. Goes for the crew and gnaws at walls |
  | Breaker | One on the fourth night, two from the sixth, and one more every fourth night after the seventh. Slow and tough, with a club that takes stone apart |
  | Lobber | One on the fifth night, two from the seventh, and one more every fourth night after. Stays back and throws tar over the wall |
  | Maw | On the medal nights only: one on the seventh, two on the fourteenth, three on the twenty-first. Vast and slow; no ward slows it and no fall hurts it |
  | Warden | Two scuttlers and a breaker guard each drowned light, day and night, within its gloom; more come out to break a kindling ward |

- A wall alone only buys time. Leave a door or a gate for your own crew and add machines before
  the breakers come. A ballista needs one metal part from the fitter's bench and a catapult
  two. The ballista hits hard and takes about a quarter of a minute to wind back.
- Wards work only where light reaches. The beacon lights 14 cells around it, a relay lamp
  standing in light carries it 8 cells further (relays chain), and a lit cairn lights 9 cells
  of its island. A ward outside the light stands dark and does nothing.

  | Lamp | What it does |
  | --- | --- |
  | Relay lamp | Carries the light on |
  | Sear ward | Burns and slows every raider near it; a wall shades them from it |
  | Spark ward | Throws bolts fast at the nearest raider, then has to cool after a burst |
  | Mend ward | Heals the crew standing round it |
  | Kindling ward | Set within 3 cells of a cold cairn, wakes it in about three quarters of a minute |

  Each is made to order at the lamp bench, of one bar of iron and brimglass. A relay shows what
  it does: a thread of light runs to it from where it takes its light, and from it to every
  lamp it lights, with a mote moving the way the light goes.

- A drowned light is an enemy until you take it. One raider in ten of each night comes from
  each of the two, ashore where the island faces it, and sea-things stand the daylight near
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
| `build.ts` | Stone, the long stone two cells long, timber, rounded stone, pillars, stairs, the stair stone (a flight and a block in one), walled stairs, wooden stairs, corner stairs, the plank door, the double gate of timber bound with iron and the one all of iron (each a frame and leaves that swing), the pit ladder, bridge decks with their rails, the ropes and cleats they hang from, the bracket a lamp hangs on, whole and damaged, rubble |
| `masonry.ts` | The mason's kit of shaped stone, each piece built up from a few cut blocks: bay stones and round ends, loop stones, niches, parapets, merlons, copings, cap stones, corbels, crown pillars and piers, channel stones, ledges and bollards; and the carpenter's kit: posts, braced posts, beams, framed walls, windows, palisades, fences and shingled roofs with their corners, ridges and peaks; whole and damaged |
| `pieces.ts` | One whole piece of anything that can be built, as a thing to look at: `src/ui/thumbs.ts` draws the build bar's pictures from these, and the gallery shows them |
| `machines.ts` | The two-by-two stockpile, the weapon rack, sawhorse, loom, the furnace with what lies in its hopper and the bars on its plate, the four benches (lamp, armourer's, bowyer's and fitter's), ballista, catapult, powder keg, spikes, brazier, the five lamps, the cairn light (cold, lit and drowned) and the beacon |
| `goods.ts` | What lies in a store: each material as it stands in a two-by-two stockpile at every level of fullness (logs, blocks of stone, planks, bars of iron, metal parts, a crate of gravel and so on), the kerb that shows what a stockpile is kept for, and the loose heaps left on the ground |
| `folk.ts` | The crew, two cells tall: a body for each kind of work and for each of the four soldiers (the halberdier's coat and open helm, the knight's plate and full helm, the archer's hood, the arbalist's jack), limbs, tools, halberd, sword and shield, crossbow, bow, a load for each material, and what idle hands pass the time with: the stool, the pipe, the mouth organ and the whittled horse |
| `arms.ts` | Weapons and lamps as things that are kept: halberds, swords with their shields, crossbows and bows on a rack, lamps standing dark on a stockpile, and each of them lying loose where it fell |
| `tideborn.ts` | The four raiders, and the clod of earth one carries to fill a moat |
| `nature.ts` | Pines and rowans three logs tall, the round logs they fall into, flax, boulders, ore outcrops, brimglass vents, the rock that comes loose when its ground is dug away, lumps on bared lodes, turf, arrows, tar, thrown stone, the small spirit of light that is a soul by the lamp, the pennon that marks what you pointed at, and the pegs at the corners of a gather area |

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
| `src/sim` | The game itself: islands, mountains and what they are made of, mines, blocks and support, rope bridges, stores, places of work and the sharing out of hands, light, souls, crew, workshops, raiders, physics, and saving and loading (`save.ts`). No browser code, so it runs headless. |
| `src/art` | Every model, built in code (see Art above) |
| `src/render` | three.js scene, sky and water, terrain mesher, instanced blocks, units, particles, post-processing |
| `src/ui` | HUD, menus, mouse and keyboard, minimap |
| `src/audio` | Sound effects and music, all synthesised with WebAudio (no audio files) |
| `src/net` | Shared play on the player's side: sends orders, runs the turns the relay hands out, catches up after a late join |
| `server` | The relay for shared play (`relay.mjs`) and its WebSocket server (`ws.mjs`), on Node's own modules; `vite.config.ts` attaches it to the dev and preview servers, and `serve.mjs` serves it together with the built game for a deployment |
| `deploy` | What a host needs, as a small stand-in site that CI runs: the Caddy block that serves the game from a folder of a site (`Caddyfile`), the container with its limits and its closed network (`compose.yml`), and the note that goes on the `deploy` branch |
| `scripts` | `simtest.ts`, `savetest.ts`, `balance.ts`, `nettest.ts`, `relaytest.mjs`, `sitecheck.mjs`, and `hosttest.mjs` with the stand-in forge it uses |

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
