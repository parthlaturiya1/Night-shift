# Night Shift (v1.0.0) — Complete Reddit Hackathon Submission Kit

Everything below is ready to copy-paste into your **Devpost / Reddit Hackathon submission**, **Subreddit setup**, **30-second demo video**, and **Devvit Web deployment**.

---

## 1. Devpost / Hackathon Submission Form (Copy & Paste)

- **Project Name**: `Night Shift`
- **Tagline (Elevator Pitch)**:
  > A sixty-second daily lighthouse watch for Reddit. Sweep your beam across rolling dark swells to guide ships past reefs, light a shared harbor shoreline, and vote on tomorrow’s storm name.
- **Demo URL**:
  > `https://ais-pre-jixz55wkqwuiuup72znjl7-916051737480.asia-northeast1.run.app`
- **Built With (Tags)**:
  `react`, `typescript`, `vite`, `tailwindcss`, `html5-canvas`, `web-audio-api`, `express`, `nodejs`, `reddit-devvit`

### Inspiration
Most daily web games (like Wordle or Connections) give everyone the same puzzle once a day, then end on a static grid. We wanted to build a **daily community ritual native to Reddit**—one where every player's 60-second lighthouse shift physically shapes tomorrow's storm for the entire subreddit. When ships wreck tonight, those exact coordinates spawn tomorrow's jagged reefs; when ships make it home, another window lights up along the shared town shoreline; and the subreddit's top-voted comment names tomorrow's gale.

### What It Does
- **One Shared 60-Second Daily Watch**: Every UTC midnight rolls a deterministic seeded storm shared by the entire community, complete with rotating daily weather/lens updates (*King Tide Surge*, *Courier Packet Run*, *Pea-Soup Drift*, *Fresh Fresnel Lens*, etc.), rotating channel beacons, and an oscillating difficulty curve (*Calm Watch* to *Gale Warning*).
- **Five Progressive Watches + Endless Deep Watch**: Alongside the daily scored shift, players can master Watches 1–5 (*Harbor Calm*, *Twin Currents*, *Blind Fog*, *Clipper Squall*, *The Black Reef*) and unlock endless *Deep Watch 6+*.
- **Tactical Lighthouse Controls**:
  - **Beam Sweep** (Mouse / Touch Drag / Arrow Keys): Steer ships past reefs toward the narrow breakwater gate. Anti-wiper lens gearing prevents rapid left-right cheese exploits by slowing the gears and stripping beam lock if whipped wildly.
  - **Focus Burst (`Space`)**: Fires a 3.2-second high-beam spotlight that cuts through dense sea fog and pulls drifting hulls `2.15×` faster, then automatically returns to normal beam to cool down.
  - **Signal Horn (`F`)**: Emits an acoustic pulse revealing every hidden ship across darkness and fog while arresting blind drift.
  - **Outer Relay Buoys & Ship Classes**: Sweep two distant channel buoys for brief 5.5s helper beacons (`+50 pts`), rescue priority golden flare ships for Focus refills (`+150 pts`), and balance easy Big freighters (`+50 pts`) against fast, hard-to-steer Small skiffs (`+250+ pts`).
- **Reddit Social Loop**:
  - Ends with a Harbor Rank (`S`/`A`/`B`/`C`), a Wordle-style **Fleet Log** (`▲` home · `★` flare · `✕` lost), and one-click **Copy for Reddit** + **Post to Reddit** buttons.
  - Players propose and vote on tomorrow's storm name directly from the result screen.

### How We Built It
- **Isolated Deterministic Engine (`src/shared/`)**: Zero DOM or server imports so the exact same 60 Hz fixed-timestep physics (`sim.ts`), seeded PRNG (`mulberry32`), and deterministic storm builder (`storm.ts`) run identically in the browser, on Express, and inside automated verification tests.
- **Guaranteed Fairness via Bot Verification (`src/shared/bot.ts`)**: Before any daily or Watch storm is served, a headless simulation bot with human-like 200 ms reaction delay runs 50 randomized trials and verifies an `>= 80%` save rate—so even community-driven crash reefs never create an unwinnable night.
- **Zero-Asset Canvas & Synthesized Audio**:
  - **Canvas 2D (`src/client/renderer.ts`)**: Night sky stars, multi-band perspective ocean swells, drifting wavelets, beam-lit water shimmers, volumetric `destination-out` beam cutout, animated sinking ships, and shared harbor skyline windows.
  - **Procedural Web Audio (`src/client/audio.ts`)**: Three multi-track synthesized coastal songs (*Harbor Lanterns*, *Midnight Channel*, *Squall Runner*) layered over soft harmonic choir voices and distinct SFX for hull-on-hull collisions, reef strikes, foghorns, buoys, and retries.
- **Reddit Devvit-Ready Backend (`server.ts`, `devvit.json`, `src/server/store.ts`)**: Express backend with HMAC-signed cookies, `x-devvit-user-id` / `x-devvit-username` identity support, Reddit `frame-ancestors` CSP headers, and atomic persistence.

### Challenges We Ran Into
- **Preventing Exploits Without Hurting Feel**: An early beam-sweep exploit let players whip the lighthouse left and right continuously to keep every vessel locked at once. We replaced instant graze-locking with dwell-scaled helm charge plus Fresnel gear drag (`whipStress`), then tuned it against our 50-run fairness bot so legitimate fast target-switching still scores `>= 80%` while continuous whipping fails.
- **Balancing Reef Density with Playability**: Adding denser jagged rocks across Watches 1–5 and daily shifts made *Watch 5 (The Black Reef)* too punishing for automated fairness tests at first. Iterating rock clearances, breakwater mouth tolerance, and wreck thresholds restored full `>= 80%` fairness while keeping the game tense.
- **Zero-Latency Audio Under Browser Autoplay Policies**: Synthesizing three full songs and layered choir pads purely with Web Audio API nodes without clipping or memory leaks across restarts and tab switches.

### Accomplishments That We're Proud Of
- **10/10 Automated Verification Tests Passing**: Determinism, 7-day daily rotation, Watches 1–5 50-run fairness (`>= 80%`), anti-wiper exploit rejection, inverted small-vs-big ship scoring, Focus burst cooldown locking, and idle-failure checks all pass automatically.
- **True Community World-Building**: Every player's wrecks, saves, and storm names accumulate into the next night's shared bay.
- **Self-Contained & Instant**: Zero external audio files, zero third-party sprite sheets, crisp 60 fps mobile/desktop play.

### What We Learned
- Deterministic, bot-verified procedural generation gives you the best of both worlds: authentic community unpredictability (wrecks creating tomorrow's reefs) without ever breaking fairness.
- Sub-second visual & audio cues (arrival pings, flare rings, collision crunch vs. reef thud, buoy bells) teach mechanics better than walls of tutorial text.

### What's Next for Night Shift
- Full `@devvit/web/server` Redis adapter swap for multi-instance subreddit scaling and live Reddit comment ingestion (`reddit.getComments()`) so subreddit commenters appear as ship hull names in real time.
- Weekly harbor recap digests posted automatically by the subreddit bot every Sunday UTC.

---

## 2. How to Add Night Shift to Reddit (Step-by-Step)

### Method A: Native Playable Reddit Post via Devvit Web (Best for Judging & Subreddit Play)
1. **Prerequisites**: Install Node.js 22+, then install and log in to the Reddit Devvit CLI:
   ```bash
   npm install -g devvit
   devvit login
   ```
2. **Create or pick your subreddit**: Create a subreddit you moderate (e.g., `r/NightShiftHarbor`). If you choose a different name, update `"subreddit"` inside `devvit.json`.
3. **Build the production bundle**:
   ```bash
   npm install
   npm run build
   ```
4. **Upload and launch a live playtest post**:
   ```bash
   npx devvit upload
   npx devvit playtest r/NightShiftHarbor
   ```
5. Open the Reddit post link printed by the CLI—the game runs directly inside the Reddit post on desktop and mobile.
   *(Note: Keep the app in playtest/unlisted mode during hackathon judging unless hackathon rules ask for public review.)*

### Method B: Instant Link Post (Fastest Share to Any Subreddit)
1. Create a **Link Post** in your subreddit (`r/NightShiftHarbor` or the hackathon showcase thread).
2. Set the URL to:
   `https://ais-pre-jixz55wkqwuiuup72znjl7-916051737480.asia-northeast1.run.app`
3. After finishing a 60-second run, click **Post to Reddit** (opens a pre-filled Reddit submission with your scorecard) or **Copy for Reddit** (copies your formatted Fleet Log `▲ ★ ✕` for comments).

---

## 3. Copy-Paste Subreddit Assets

- **Subreddit Name**: `r/NightShiftHarbor`
- **Subreddit Description**:
  > A sixty-second daily lighthouse watch. Sweep your beam across dark ocean swells to guide ships past jagged reefs, light the harbor shoreline, and name tomorrow's storm.
- **Subreddit Rules**:
  1. Keep proposed storm names between 3 and 28 characters (no links, mentions, or all-caps shouting).
  2. One scored daily watch per UTC night; use Watches 1–5 and Practice mode any time.
  3. Share your Fleet Log (`▲ ★ ✕`) and top crash region in the daily thread to warn tomorrow's keepers.

### Pinned Post (`How Night Shift works — Controls & Daily Loop`)
> **Welcome to Night Shift.** You have 60 seconds before dawn to bring tonight's fleet safely through the breakwater.
>
> **Controls**
> - **Steer Beam**: Move your mouse, drag anywhere on the water, or press `A`/`D` (`←`/`→`). Don't whip wildly left-and-right or the lens gearing drags!
> - **Focus Burst (`Space` / Right-Click)**: Fires a 3.2s high-beam spotlight that cuts through dense fog and steers `2×` faster, then cools down. Save golden **flare** ships for a +40% instant Focus recharge.
> - **Signal Horn (`F`)**: Reveals every hidden vessel across the entire bay and freezes blind drift.
> - **Outer Relay Buoys**: Sweep the two small `BUOY` markers on the far flanks for temporary 5.5s safe light (+50 pts).
> - **Ship Values**: Big freighters hold steady (`+50` pts); small fast skiffs drift hard and take sharp aim (`+250+` pts).
>
> Every ship you save lights a harbor window. Every wreck marks tomorrow's rocks. Drop your Fleet Log below and vote on tomorrow's storm name!

### Daily Post Template
- **Title**: `Night [N]: [Storm Name] — Daily Lighthouse Watch`
- **Body**:
  > Tonight's watch is open for the next 24h UTC. Wind up the lamp, guide the fleet past tonight's reefs, paste your Fleet Log (`▲ ★ ✕`) in the comments, and tell fellow keepers where ships are wrecking!

---

## 4. 30–60 Second Hackathon Demo Video Shotlist

Record silent-friendly (or with the in-game music unmuted!) at 1080p:
1. **`0:00–0:06` — Title & Living Bay**: Start on the Splash screen showing the storm title over the animated dark swells and sweeping beam; show the daily feature banner and Watches 1–5; click **Wind up the lamp**.
2. **`0:06–0:15` — Core Steering**: Briefly show the *Keeper's Briefing*, click **Light the lamp**, sweep the beam onto incoming East/West vessels, show the golden harbor guidance path, animated water shimmer inside the beam, and the first ship entering the piers (`+100`, harbor window lights up).
3. **`0:15–0:24` — Focus, Horn & Buoys**: Hit `F` (Horn) to ping hidden vessels in fog, hit `Space` (Focus) to burn through fog and save a golden SOS flare ship, and sweep an outer `BUOY` marker (`+50 buoy`).
4. **`0:24–0:34` — Stakes & Reefs**: Show Watch 3/4/5 or high-action mid-shift dodging dense jagged rocks (`+60 close`) and capturing a fast small skiff (`+250+`).
5. **`0:34–0:45` — Community Result Card**: Show the Result Card with Harbor Rank, lit harbor skyline windows, Fleet Log (`▲ ★ ✕`), **Post to Reddit**, and submitting/voting inside **Name tomorrow's storm**.

### Recommended 4 Screenshots for Devpost
1. **Title Screen**: Daily storm title, nightly feature update, difficulty trend, and Watches 1–5 over the animated sea.
2. **Active Watch**: Sweeping lighthouse beam with water crest shimmer, golden course line, ship hull names, Focus countdown, and Horn dock.
3. **High-Action Storm**: Dense reefs, fog bank being cut by Focus beam, lit Channel Buoy tether line, and SOS flare ring.
4. **Result & Reddit Loop**: Harbor Rank S/A, lit harbor shoreline strip, Fleet Log (`▲ ★ ✕`), **Post to Reddit**, and **Name tomorrow's storm** voting list.
