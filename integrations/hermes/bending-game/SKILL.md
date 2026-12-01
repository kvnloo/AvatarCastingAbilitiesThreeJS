---
name: bending-game
description: Use when the player asks to inspect or control the running Bending Sandbox game.
---

# Bending game

Run game commands on the same host as Vite and the game tab. Use the terminal to POST exactly one JSON command at a time. Use the player's game URL; the Studio game normally listens on loopback port 5180. If the caller specifies a test port, use that port instead. Do not try unrelated hosts or ports.

```sh
curl -sS --max-time 6 -H 'Content-Type: application/json' \
  --data-binary '{"command":"get_state"}' http://127.0.0.1:5180/game-control/command
```

Examples:

| Ask | JSON command |
| --- | --- |
| Switch to water | `{"command":"set_element","element":"water"}` |
| Cast a water push | `{"command":"cast","move":"water-push"}` |
| Cast a punch at screen center | `{"command":"cast","gesture":"punch","aim":{"x":0,"y":0}}` |
| Switch to Force mode | `{"command":"set_mode","mode":"force"}` |
| Show me the Agni Kai | Read `get_state.scenes`; use `{"command":"load_scene","id":"..."}` only with an ID the game reports. |
| Make it harder | Read state, then raise `easy` to `normal` or `normal` to `hard` with `{"command":"set_difficulty","level":"hard"}`. Difficulty affects Force trials. |
| Enable training wheels | `{"command":"training_wheels","on":true}` |
| Go fullscreen | `{"command":"immersive","on":true}` |
| Put a caption on screen | `{"command":"say","text":"Ready to bend"}` |

Never put raw user text into shell syntax. Use JSON escaping and shell quoting, or write the JSON to a scratch file and pass it to curl with `--data-binary @path`.

Only confirm a change after a successful game receipt. If the server reports `user_activation_required`, the browser has focused the Fullscreen button; ask the player to press Enter or click it. If a scene or mode is unavailable on this revision, say so. If a cast times out, inspect state before considering another cast; the first might already have happened. Do not print screenshot data or sensor details into a voice reply.
