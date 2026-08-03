# Run Studio Review

Use the existing Studio Vite process on `127.0.0.1:5180`. Do not start a second dev server. Go to `http://127.0.0.1:5180/dashboard`. **Full screen** uses Chrome's Fullscreen API. The game stays at `/`.

Select **Compare**, **Dream images**, **Compare sheets**, or **Approvals**. Use the mouse, touch, or arrow keys to move the compare divider. To use your hand, select **Start S22**, open your thumb and index finger near the divider, pinch, and drag. Open your fingers to release. Switching apps, losing tracking, or switching reviews releases the divider.

Select **Float camera** in desktop Chrome to move the same mirrored view and skeleton into an always-on-top picture-in-picture window. Closing it returns the view to the page. **Stop S22** closes both views, the feed subscription, and the tracker. The browser uses the existing HTTP S22 feed and draws its own canvas. It requests no macOS Camera, Screen Recording, Accessibility, Input Monitoring, or Automation permission. Chrome requires a click to open the window. Keeping it visible over native full-screen Spaces requires a separate Mac verification.

## Publish a review

Set `STUDIO_REVIEW_DIR` only if you need a different root. The default is `~/.local/share/studio-review`. Keep the directory private and outside the Vite workspace. Put original PNG files in `art/`. Publish `art.json` by atomic rename after the images are in place. Example:

```json
[
  {"kind":"compare","title":"Aang round 1","before":"baseline.png","after":"round1.png","beforeLabel":"Baseline","afterLabel":"Round 1"},
  {"kind":"image","title":"Aang round 1","file":"round1.png"},
  {"kind":"sheet","title":"Round 1 compare sheet","file":"compare-r01.png"}
]
```

Publish matched before and after frames. The browser fits originals to the viewport and never requires a thumbnail. This is a second view of the generation. Keep sending the existing Telegram copy.

## Mirror owner approvals

Deploy `integrations/hermes/studio-review` as an optional user plugin in the actual owner gateway profile. Enable `studio-review` with that profile's supported Hermes plugin command. Set `STUDIO_REVIEW_SESSIONS` to the exact, newline-separated owner session keys in the gateway environment. Use the same review directory as Vite. No session entries means no mirrored prompts. Reload only at a safe window for the live call. The observer writes short-lived, force-redacted copies to `approvals/` and removes them on resolution. There is no browser action endpoint. Verify one actual benign prompt and its disappearance on the owner's normal voice or Telegram resolution. Do not create or resolve an approval inside the dashboard.

## Roll back

Revert the dashboard change through the existing Studio merge queue. Disable the optional observer and clear its session allowlist at the next safe gateway reload. Keep prior image and Telegram delivery paths unchanged. No TV-app install or input switching is involved.

## Later window-manager integration

See `t_4f95b1a9`. Reuse the landmark stream and model explicit `grab(target)`, `move(delta)`, `release`, and `cancel` intents. First run an intent-only preview and confirm the false-grab rate on the Studio. Then opt in to moving one explicit window via the selected window manager's semantic IPC, not synthetic mouse events. Require a visible arming mode, a bounded allowed action list, a kill switch, and cancellation on tracking or mode loss. No SIP changes. If the selected manager requires macOS Accessibility, make that one separate consent request for the named helper. This dashboard neither checks for nor requests Accessibility, and never injects OS input.
