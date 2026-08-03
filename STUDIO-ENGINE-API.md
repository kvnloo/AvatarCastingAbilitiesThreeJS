# Studio engine API

Open `http://127.0.0.1:5180/` on Studio. The first connected game tab receives commands. Send a native HTTP POST with one JSON command at a time. The bridge is part of Vite dev mode, not the production build.

```sh
curl -fsS --max-time 6 -H 'Content-Type: application/json' \
  --data-binary '{"command":"get_state"}' \
  http://127.0.0.1:5180/game-control/command
```

| Call | Arguments and result | Example body |
| --- | --- | --- |
| `get_state` | None. Returns scene, element, mode, available `scenes`, `modes`, and `moves`, active moves, sensors, targets, difficulty, training wheels, and immersive settings. | `{"command":"get_state"}` |
| `load_scene` | `id` from `get_state.scenes`. Loads the arena in Explore mode and returns `scene`. Select Watch or Duel in the picker to start a scripted fight. | `{"command":"load_scene","id":"final-agni-kai"}` |
| `set_element` | Debug override; normally his form picks the element. `element`: `fire`, `water`, `earth`, or `wind` (`air` maps to `wind`) pins it; `auto` returns to form detection. Returns `element` and `override`. `get_state.form` shows the detected element, confidence and scores. | `{"command":"set_element","element":"water"}` |
| `cast` | Exactly one of `move` from `get_state.moves` or `gesture` (`punch`, `push`, `pull`, `lift`). Optional `aim` has `x` and `y` from −1 to 1. Defaults to center. Returns move and element. | `{"command":"cast","move":"water-push","aim":{"x":0,"y":0}}` |
| `set_mode` | `mode` from `get_state.modes`. Accepted names are `cast`, `walk`, `force`, `dojo`, and `hp`. Unavailable modes return `mode_unavailable`. | `{"command":"set_mode","mode":"force"}` |
| `spawn` | `target`: `left`, `center`, or `right`. Adds a practice marker. Returns target and `spawned`. | `{"command":"spawn","target":"center"}` |
| `despawn` | `target`: `left`, `center`, or `right`. Removes a practice marker. Returns target and `spawned`. | `{"command":"despawn","target":"center"}` |
| `camera` | `preset`: `close`, `default`, or `wide`. Sets the in-game camera distance, not the S22. Returns preset and distance. | `{"command":"camera","preset":"wide"}` |
| `immersive` | `on`: boolean. Remote entry arms fullscreen and returns `user_activation_required` if inactive. Click or press a key in the game to enter. Remote exit works directly. | `{"command":"immersive","on":false}` |
| `set_difficulty` | `level`: `easy`, `normal`, or `hard`. Changes Force trial tolerance and hold time. Returns difficulty and trial. | `{"command":"set_difficulty","level":"hard"}` |
| `training_wheels` | `on`: boolean. Broadens Force trial tolerance and shortens hold time. Returns training wheels and trial. | `{"command":"training_wheels","on":true}` |
| `say` | `text`: nonblank string, at most 240 characters. Shows a caption for three seconds, without speech. Returns `displayed`. | `{"command":"say","text":"Ready to bend"}` |
| `toast` | `text`: nonblank string, at most 240 characters. Uses the same caption as `say`. Returns `displayed`. | `{"command":"toast","text":"Arena loaded"}` |
| `screenshot` | None. Returns `image` as a JPEG data URL, plus `width` and `height`. Captures the game canvas only. | `{"command":"screenshot"}` |
| `tune` | `key` from `get_state.tuning` and a numeric `value` inside its `min`/`max` (out of range is `400 invalid_command`). Applies on the next frame, no reload. Keys: `smoothing`, `gestureThreshold`, `gestureCooldown` (pose tracking ×), `pathSmoothing`, `timeScale`, `effectSpeed`, `effectLifetime`, `glow`, `particles`, `cameraShake`, `distortion`. Returns `before` and `value`. | `{"command":"tune","key":"smoothing","value":1.5}` |
| `tutorial` | `action`: `show`, `hide`, `next`, `reset`, `select` (`element` and/or `lesson`), `step` (`step`, 1-based), `set` (`precision` 0–100, `assist`). Returns `tutorial` state. | `{"command":"tutorial","action":"step","step":2}` |
| `set_camera` | `source`: `s22` or `s25`, if listed in `get_state.camera.available`. Swaps the body-tracking phone feed in place (one stream at a time). The S25 route needs `BODY_MJPEG_URL_S25` in the environment or `.env.local`. | `{"command":"set_camera","source":"s25"}` |
| `reset` | Optional `scope`: `effects` (default: clears effects and practice targets), `tuning` (all tunables to defaults) or `all`. | `{"command":"reset","scope":"tuning"}` |

To change scenes, send `get_state`, `load_scene`, and `set_element` in that order. Read `get_state` again to verify the changes. The HTTP command is `load_scene`, not `loadScene`. There is no reload command. If the bridge returns `503 no_game_tab`, open or refresh the existing game tab at the Studio URL.

Each response includes a request `id`. The bridge allows eight requests per second, one command in flight, and no offline queue. `409 game_busy` means another command is in flight. `504 game_timeout` means a reply did not arrive. Read state before retrying. The endpoint rejects browser-origin HTTP requests. Keep the Studio bridge on loopback.

**Esc** shows the controls and S22 preview. **V** toggles the preview without opening another camera connection. **I** or **Fullscreen** reenters immersive mode. Sound and immersive settings persist in the browser profile.

The optional Hermes skill lives at `integrations/hermes/bending-game/SKILL.md`. The Studio `tek` terminal can run these examples without installing it.
