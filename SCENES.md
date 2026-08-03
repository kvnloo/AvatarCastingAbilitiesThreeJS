# Avatar scenes

The game opens in the Royal Palace Courtyard. Use the **Avatar / Scenes** picker to change fights. **Explore** gives you the existing draw-to-cast sandbox and orbit controls in that arena. **Watch** plays the scripted exchange once. **Duel** puts you in the hero role and scores one counter per beat. Use the four gesture buttons, Z / X / V / B, or tracked gestures. With training wheels off, use 1–4 to select the correct element. Higher precision narrows the response window. Press **Duel** again for a rematch.

## Scene reference

The [catalog](data/bending/moves.json) supplies move IDs. [The fight registry](src/scenes/fights.js) gives each beat’s ordered attack, counter, duration and animation. These are shortened, playable adaptations. Some counters combine moments or use adjacent catalog moves for effects. They are not episode transcripts or exact depictions of every technique.

| Scene and source | Arena and lighting | Opponent | Beat order |
| --- | --- | --- | --- |
| [Final Agni Kai](https://avatar.fandom.com/wiki/Comet-Enhanced_Agni_Kai) | Sunset palace, layered roofs, tiled square and braziers | Azula | `fire-blast` / `fire-wall`, `fire-flame-ring` / `fire-blast`, `fire-lightning-generate` / `fire-lightning-redirect` |
| [Aang vs. the Phoenix King](https://avatar.fandom.com/wiki/Sozin%27s_Comet,_Part_4:_Avatar_Aang) | Wulong Forest offshore pillars, amber sunlight, surf and loose rocks | Ozai | `fire-mouth-flame` / `earth-dome`, `fire-blast` / `air-sphere`, `fire-propulsion` / `water-whip` |
| [Siege of the North](https://avatar.fandom.com/wiki/The_Siege_of_the_North,_Part_2) | Moonlit ice city, bridges and bendable canals | Zuko | `fire-blast` / `water-whip`, `fire-wall` / `water-freeze`, `fire-blast` / `water-wave` |
| [Katara vs. Pakku](https://avatar.fandom.com/wiki/The_Waterbending_Master) | Same moonlit city, on the central practice plaza | Pakku | `water-stream` / `water-ice-wall`, `water-freeze` / `water-whip`, `water-water-column` / `water-wave` |
| [Earth Rumble VI](https://avatar.fandom.com/wiki/The_Blind_Bandit) | Torchlit dirt ring, terraced stands and loose rocks | The Boulder | `earth-pillar` / `earth-seismic-sense`, `earth-rock-projectile` / `earth-wall`, `earth-move-rock` / `earth-launch` |
| [Crossroads of Destiny](https://avatar.fandom.com/wiki/The_Crossroads_of_Destiny) | Ba Sing Se’s jade-lit crystal cavern and channel | Zuko | `fire-whip` / `water-whip`, `fire-blade` / `water-octopus`, `fire-blast` / `water-wave` |

## Browser hook

After boot, `window.load_scene('earth-rumble', 'duel')` returns `true`. The second argument accepts `explore` (default), `watch` or `duel`. An unknown ID or mode returns `false` and does not change the scene. The hook is local to the game tab. It does not expose a service, alter Hermes settings or register a Hermes tool.

## Art and sound

Arena geometry, costumes, props, sky shaders and ambient motion are original procedural art from `src/scenes/`, under this repository’s MIT license. No show footage, models, stills or audio ship with these scenes. The wiki links supply reference text only. Explore mode retains the base game’s player asset and HDR. Casts reuse the feel pass’s foley. See [foley credits](public/audio/credits.html). No new audio assets were added for these arenas.
