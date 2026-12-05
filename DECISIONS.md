# Night Shift Design & Architecture Decisions

1. **Northern Headland Lighthouse, Detectable Lateral Lanes & Narrow Breakwater Gate**
   - Placed the lighthouse at `(220, 74)` looking south across a `165°` bay toward a narrow `52 px` breakwater entrance at `(220, 424)`. Ships arrive off-channel exclusively from detectable lateral & upper-flank approaches (`y = 134..274`, `dist <= 355px`) with subtle arrival pings, navigation glints, and drift-danger pulses—never from the front/southern shore opposite the lighthouse.

2. **Timed Focus Burst & Distinct Signal Horn Roles**
   - Normal sweep (`370 px` reach) stops short of outer bay corners and scatters inside thick fog banks. **Focus** triggers a `3.2s` max timed spotlight burst (`585 px` reach, pierces mist, `2.15×` steering) that automatically snaps back to the normal beam and enters cooldown until recharged to `42%` (preventing permanent high-beam play). **Signal Horn** illuminates every hidden ship across darkness and fog for `3.2s` while arresting blind drift during simultaneous threats.

3. **Relay Channel Buoys & Skill Combo Loop**
   - Added 2–3 interactive diamond Channel Buoys in the mid-bay channels; sweeping the beam over a buoy ignites a `9.5s` amber beacon (`+50` pts, `58px` auto-guidance radius, mist clearing). Paired with Close-Call reef bonuses (`+60` pts), `1×`–`4×` combo multipliers, and SOS flare buoy-chain rewards.

4. **Daily Named Feature Updates, Oscillating Difficulty & Reddit Fleet Log**
   - Each UTC day deterministically selects a distinct named feature modifier (`DAILY_FEATURES`) and rotating beacon name (`DAILY_BEACON_NAMES`), while the daily difficulty curve oscillates up and down (`Calm Watch` to `Gale Warning`). `ResultCard` displays Harbor Ranks (`S`/`A`/`B`/`C`) and a Wordle-style Fleet Log (`▲`/`★`/`✕`) formatted for Reddit comments.

5. **Pre-Shift Keeper’s Briefing & Immediate Stakes**
   - Pauses the bay clock at `t = 0` on first entry (and whenever `?` is clicked) so players see the exact harbor goal and tool functions before ships sail. Watch mode enforces a wreck limit (`maxWrecks = 4–5`), ending the watch if too many vessels sink.

6. **Isolated Pure Simulation (`src/shared/`) & Signed Persistence**
   - Kept `config.ts`, `prng.ts`, `moderation.ts`, `sim.ts`, `bot.ts`, and `storm.ts` free of DOM and Express imports, backed by atomic `.data/night-shift-store.json` storage and HMAC-signed `HttpOnly` keeper cookies.
