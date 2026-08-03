# Drive the game from Hermes

Start Vite with `npm run dev -- --port 5180 --strictPort` and open the game at `http://127.0.0.1:5180/` on the same machine. The first loaded local game tab receives commands. On the Studio that is the Avatar tab in Kevin's game window (`game-chrome`, CDP `127.0.0.1:9333`); to move control, reload or navigate that tab over CDP. Never close its tabs or quit that window, and don't open a second game tab elsewhere. The bridge is not included in the production build or Vite preview.

Copy `integrations/hermes/bending-game` into the skills directory of the Hermes profile running on the game host. Start a new chat or load `/bending-game`. z0live can delegate a game request into a chat on that profile; no voice service restart or new lane is required. An uninstalled skill is not available for automatic discovery in that chat.

```sh
curl -sS --max-time 6 -H 'Content-Type: application/json' \
  --data-binary '{"command":"get_state"}' http://127.0.0.1:5180/game-control/command
```

| `command` | Fields |
| --- | --- |
| `get_state` | None. Returns current mode, element, scene, available modes/scenes/moves, active moves, sensor status and training settings. |
| `set_element` | Debug override. The element normally comes from his form (`src/forms/classifier.js`). `element`: `fire`, `water`, `earth`, `wind` (`air` is an alias) pins one; `auto` returns to form detection. Also `?element=fire` in the URL. |
| `cast` | Exactly one of `move` (see `get_state.moves`) or `gesture` (`punch`, `push`, `pull`, `lift`). Optional `aim`: `{x,y}` in normalized screen coordinates, center by default. |
| `set_mode` | `mode`: `cast`, `walk`, `force`, `dojo`, or `hp`. Modes absent from the current game return `mode_unavailable`. |
| `load_scene` | `id` from `get_state.scenes` (the same catalog as the scene picker). Loads in Explore mode. An unknown ID returns HTTP 422 `unknown_scene` without changing the arena. |
| `spawn`, `despawn` | `target`: `left`, `center`, or `right`, a sandbox practice marker. |
| `camera` | `preset`: `close`, `default`, or `wide`. |
| `immersive` | `on`: boolean. Entry requires a local gesture; remote entry focuses Fullscreen and returns `user_activation_required`. Remote exit works directly. |
| `set_difficulty` | `level`: `easy`, `normal`, or `hard`. Changes tolerance and hold time of Force trials. |
| `training_wheels` | `on`: boolean. Widens Force trial tolerance and shortens hold time. |
| `say`, `toast` | `text`: caption, up to 240 characters. |
| `screenshot` | None. Returns a bounded JPEG data URL of the rendered game, without Chrome, HUD, or camera preview. |
| `tune` | `key` and bounded numeric `value`; see `get_state.tuning` and STUDIO-ENGINE-API.md. Live, no reload. |
| `tutorial` | `action`: `show`, `hide`, `next`, `reset`, `select`, `step`, `set`. |
| `scan` | `action`: `start` (body scan: frame, left/right, T-pose hold; saves the profile), `stop`. |
| `set_camera` | `source`: `s22` or `s25` (configured feeds only). |
| `reset` | Optional `scope`: `effects`, `tuning`, `all`. |

Hermes can also load these as MCP tools (`game_state`, `game_tune`, `game_command`, `game_screenshot`) from `integrations/mcp/game-control-mcp.mjs`, a dependency-free stdio server that only talks to the loopback bridge: `hermes mcp add bending-game --command node --args <repo>/integrations/mcp/game-control-mcp.mjs`.

The default bind is loopback. The HTTP endpoint rejects browser-origin requests. To accept native callers on a trusted LAN, bind Vite explicitly to a LAN address (or `--host 0.0.0.0` to retain loopback access) and provide a random `GAME_CONTROL_TOKEN` of at least 24 bytes. Remote callers must send it as `Authorization: Bearer …`. Keep the game tab on loopback. Use a protected connection if commands or the token could cross an untrusted network. Do not expose the dev server to the public Internet.

Vite logs one `[game-control]` JSON receipt per request. It includes time, request ID, command name, status and error, not captions, images, tokens or sensor readings. The bridge allows eight requests per second, one command awaiting a game reply, and no offline queue. `503 no_game_tab`, `409 game_busy`, and `504 game_timeout` are distinct. A timeout is not proof a command did not run.

On a fresh profile, sound and immersive mode are on. The page hides controls immediately and uses your first key press or click to enter browser fullscreen and unlock sound. Press **Esc** to show controls and change Sound or Volume. Use **I**, a double-click, or the **Fullscreen** button to turn immersive mode back on. Preferences live in `bending.audio` (`muted`, `volume`) and `bending.immersive` (`on` or `off`) in the game's origin. The entry hint lasts two seconds. Explicit `say` or `toast` commands can still show a temporary caption.

On the Studio the game runs in one dedicated kiosk window, profile "Bending Game Chrome", CDP `127.0.0.1:9333`, with the Avatar tab (:5180) and the civ tab (:5177). Use `game-chrome` for every launch: `game-chrome` makes sure the window and both tabs are up, and `game-chrome open URL` adds a tab to that same window. Don't start another Chrome on that profile or port. Agents' own Chromes use their own `--user-data-dir` and port.

Don't quit, close or kill this window, and don't send it Cmd+Q or Cmd+W. Chrome's Quit is mapped to Ctrl+Opt+Cmd+Q, and the launchd job `com.kvn.game-chrome` relaunches the window within seconds if it exits. To really stop it, run `launchctl bootout gui/$(id -u)/com.kvn.game-chrome` first. Source: kvnloo/home `tools/game-chrome/`.

The page still needs a local gesture to unlock Web Audio. The dedicated profile has its own game preferences and camera permissions.
