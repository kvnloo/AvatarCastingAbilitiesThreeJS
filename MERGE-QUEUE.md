# Studio game merge queue

Owner: Kanban `t_b5b69b6a`. Live branch: `studio/live-5180-t_f3e200bb`. Kevin's Studio entry point: `http://127.0.0.1:5180/`.

| Priority | Feature | Card | Branch or pinned input | State | Proof or next gate |
| --- | --- | --- | --- | --- | --- |
| 1 | Body and hands drive Aang in Cast mode | `t_8308097c` | `studio/body-sync-t_f3e200bb` at `db9bd52` | merged | PR #12's pose core and rig hook are already live. At `2a62cc8`, 41 tests and an offline build passed. Chrome on :5180 mirrored an injected arm raise and cast Fire Blast. The physical S22-to-TV check is open. |
| 2 | Hands-only Force without EEG | `t_1f9691a3` | `studio/body-sync-t_f3e200bb` at `db9bd52` | merged | Already in live ancestry. On `de40d0d`, a synthetic palm lifted a stone and cast Fire without Space or Muse. The physical push and keyboard shortcut still need proof. |
| 3 | Full-body skeleton over the camera and low-light filter | `t_b5511ebe` | No candidate pinned | building | Live has a mirrored viewport and separate skeleton panel. It does not have the requested overlay and filter together. |
| 4 | Canon forms beyond the seven mapped | `t_8308097c`, catalog `t_5fac51c6` | `bending-dataset` PR #4 at `a065afc` (catalog only) | building | Live has the 82-move catalog and seven gesture mappings. The catalog alone does not make the other forms playable. |
| 5 | Tutorial screen | `t_606bcf1d` | No candidate pinned | building | The existing build card is ready to dispatch. No tested tutorial commit is queued for promotion. |
| 6 | Dream-loop round 2 or later | `t_4353dd3a` | No owner-selected candidate | building | Round 1 is already live at `d44db5c`. Keep later rounds out of live until Kevin picks one. |
| 7a | Harry Potter menu mode | `t_ff8be233` | `staging` at `aa88b487` (PR #7) | building | Merged to staging, not qualified as a single-mode promotion onto this live branch. |
| 7b | Star Wars menu mode | `t_ca63dbe9` | `starwars-mode` PR #6 at `2d07e98` | building | PR is open. Verify menu entry and return inside the same game before marking ready. |
| 8 | Mac Studio review dashboard at `/dashboard` | `t_aa7fa75c` | `264fb94` (sealed patch `740c9af0` rebased on `caaac4c`) | merged | Live at `264fb94`, same Vite PID 57788. Combined live tree with other workers' uncommitted edits: 121 tests passed, 0 failed; offline build passed. Headless Chrome on :5180 with a fixture camera: `/dashboard` titled Studio Review with real round-1/round-2 art, divider drag and arrow keys, fullscreen, mirrored S22 canvas and PiP open/close passed; `/` still loads the game with no page errors. Open: physical S22 pinch, cross-app PiP visibility, and a real approval mirror (observer not deployed). |

Already live before this queue: engine controls, playable scenes, immersive mode, sound and fullscreen defaults, the mirrored camera viewport, and the approved round-1 look. Baseline `de40d0d`: 41 tests passed, the build passed, and the existing Studio listener returned HTTP 200. Headless checks used synthetic input, not the S22. No feature was promoted while creating this queue.

## Promotion rules

1. Keep one game server on Studio port 5180. Do not start another dev or preview server, including from a smoke script. Use an offline build for candidate checks and headless Chrome against the existing listener for live smoke. In headless Chrome, intercept the camera request before navigation so it cannot take the S22 feed from the TV.
2. Promote only the highest-priority checked candidate. Pin its SHA, confirm its scope, and test the combined tree before touching the live checkout. A staging merge or a completed build card does not make a candidate ready. Do not merge a multi-feature staging branch wholesale.
3. Only the queue writes to the live branch. Feature work stays on separate branches. Kevin's approval is needed for `main`, not for this live branch.
4. After each feature merge, let Vite hot-reload on the same process. Exercise the feature in headless Chrome at the live URL, record the live SHA and observed result in this table, and send Kevin one Telegram note: `now live: <feature>`. For hardware features, record fixture and physical results separately. Do not claim physical acceptance from fixture input. If the smoke fails, stop promotion, preserve the failure, and restore the previous good behavior before taking another feature.

States: `building` means there is no qualified live candidate. `ready` means one exact candidate passed preflight. `merged` means the code is in the live branch but a required live check is still open. `live-verified` means the required checks passed at the live URL.
