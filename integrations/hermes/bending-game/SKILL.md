---
name: bending-game
description: Use when the player asks to inspect, tune or control the running Bending Sandbox game.
---

# Bending game

Run game commands on the same host as Vite and the game tab. If the `bending-game` MCP tools (`game_state`, `game_tune`, `game_command`, `game_screenshot`) are loaded, use them. Otherwise use the terminal to POST exactly one JSON command at a time. Use the player's game URL; the Studio game normally listens on loopback port 5180. If the caller specifies a test port, use that port instead. Do not try unrelated hosts or ports.

```sh
curl -sS --max-time 6 -H 'Content-Type: application/json' \
  --data-binary '{"command":"get_state"}' http://127.0.0.1:5180/game-control/command
```

Every change applies live in the open game tab. Never reload the page, restart Vite, or open another camera client.

## Live tuning

`get_state.tuning` lists every tunable with `value`, `default`, `min`, `max` and `about`. Set one with `{"command":"tune","key":"<key>","value":<number>}`. Out-of-range values are rejected with `invalid_command`, so read state first and stay inside the bounds.

| Key | Range | Meaning |
| --- | --- | --- |
| `smoothing` | 0.25–4 (×, default 1) | Body-tracking smoothing. Higher is steadier but lags more. |
| `gestureThreshold` | 0.5–2 (×) | Motion a pose gesture needs before it casts. Higher is harder. |
| `gestureCooldown` | 0.25–3 (×) | Pause after a pose cast. |
| `pathSmoothing` | 0–0.95 | Smoothing of drawn mouse/touch paths. |
| `timeScale` | 0.1–2 (×) | Slow motion or fast forward. |
| `effectSpeed`, `effectLifetime` | 0.25–3 (×) | Speed and duration of bending effects. |
| `glow`, `cameraShake`, `distortion` | 0–3 (×) | Effect glow, impact shake, heat shimmer. |
| `particles` | 0.1–2 (×) | Particle count. |

For relative asks, multiply the current value: "stronger" or "more" by about 1.5, "much stronger" by 2, "a bit" by 1.2, "less" by the inverse, then clamp to the bounds. "Back to normal" is the `default`.

## Commands

| Ask | JSON command |
| --- | --- |
| Make the smoothing stronger | Read `tuning.smoothing.value`, then e.g. `{"command":"tune","key":"smoothing","value":1.5}` |
| Switch to the earth scene / show me the Agni Kai | Read `get_state.scenes`; `{"command":"load_scene","id":"..."}` only with an ID the game reports (earth: `earth-rumble`). |
| Pin water (debug; normally his form picks it) | `{"command":"set_element","element":"water"}` · back to form detection: `{"command":"set_element","element":"auto"}` |
| Cast a water push | `{"command":"cast","move":"water-push"}` |
| Cast a punch at screen center | `{"command":"cast","gesture":"punch","aim":{"x":0,"y":0}}` |
| Switch to Force mode | `{"command":"set_mode","mode":"force"}` |
| Use the S25 camera | `{"command":"set_camera","source":"s25"}`, only a source in `get_state.camera.available` |
| Body scan (re-run calibration) | `{"command":"scan","action":"start"}` / `{"command":"scan","action":"stop"}`; result in `game_state.scan.profile` |
| Show / hide the tutorial | `{"command":"tutorial","action":"show"}` / `{"command":"tutorial","action":"hide"}` |
| Next lesson, fire lessons, one lesson | `{"command":"tutorial","action":"next"}`, `{"command":"tutorial","action":"select","element":"fire"}`, `{"command":"tutorial","action":"select","lesson":"<id from tutorial.lessons>"}` |
| Go to step 3 | `{"command":"tutorial","action":"step","step":3}` (1-based, at most `tutorial.steps`) |
| Stricter tutorial / assist off | `{"command":"tutorial","action":"set","precision":80}`, `{"command":"tutorial","action":"set","assist":false}` |
| Spawn a target | `{"command":"spawn","target":"center"}` (`left`, `center`, `right`) |
| Clear effects / reset tuning / both | `{"command":"reset"}`, `{"command":"reset","scope":"tuning"}`, `{"command":"reset","scope":"all"}` |
| Make it harder | Read state, then raise `easy` to `normal` or `normal` to `hard` with `{"command":"set_difficulty","level":"hard"}`. Difficulty affects Force trials. |
| Enable training wheels | `{"command":"training_wheels","on":true}` |
| Wider in-game view | `{"command":"camera","preset":"wide"}` (`close`, `default`, `wide`) |
| Go fullscreen | `{"command":"immersive","on":true}` |
| Put a caption on screen | `{"command":"say","text":"Ready to bend"}` |

Never put raw user text into shell syntax. Use JSON escaping and shell quoting, or write the JSON to a scratch file and pass it to curl with `--data-binary @path`.

Only confirm a change after a successful game receipt, and say the new value plainly ("smoothing is now 1.5x, up from 1"). If the server reports `user_activation_required`, the browser has armed fullscreen; ask the player to press any key or click the game. If a scene, mode, lesson or camera is unavailable on this revision, say so. If a cast times out, inspect state before considering another cast; the first might already have happened. Do not print screenshot data or sensor details into a voice reply.
