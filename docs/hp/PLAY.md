# Play Harry Potter mode

1. Start the game with `npm run dev` and open its loopback URL in Chrome. Select **Harry Potter** in the mode bar.
2. Pick a spell. Select **Watch motion**, then trace the gold path in the scene. Use a mouse or touch to try the wand drill without hardware.
3. Open **Wand, mic & precision**. Select **Enable mic** for the words and casting drills. Select **Use camera** to track a physical wand. For the S22 feed, use the existing `BODY_MJPEG_URL` setup in [Body Sync](../../BODY-SYNC.md). If that feed is unavailable, the mode tries the local webcam.
4. Point the tip near the middle of the frame and move it slightly until the preview shows a tracked dot. A bright tip needs lighting and optics that expose the reflection to the camera. For a plain dark wand, use a bright, uncluttered background and keep the shaft visible. Try a removable cyan marker if the shaft blends in. Use the tracker menu if auto picks the wrong candidate.
5. Select **Begin** (or press Space while focus is outside a control), draw the stroke, and say the words. For camera input, select **Finish stroke** or press Space again as soon as the gesture ends. Pointer release ends a pointer stroke. Escape cancels the attempt.

Training wheels show the path and allow more variation in both scores. Precision raises both thresholds without bypassing either signal. The optional Muse gate uses the existing NeuroSkill bridge and resting baseline. It rejects missing, moving, or stale readings rather than substituting simulated focus. Keep your head still and calibrate before arming.

## Replay and recording

**Replay practice files** takes a version-1 wand recording and a mono, 16 kHz, 16-bit PCM WAV up to 4.5 seconds. Replayed files are labeled in the lesson. For a two-channel replay, align the beginning of the files so the incantation ends within the gesture window. **Record wand run** captures only the first 4.2 seconds of wand samples. Save it with the same button. Microphone PCM never leaves Chrome and is not included in recordings.

## What the scores mean

Motion uses ordered arc-length comparison, so reversing a stroke does not pass. The local voice worker compares acoustic features with a small eSpeak NG reference bank and gives approximate time ranges and stress feedback per syllable. The scores are coaching hints, not a reliable test of accent or speaker identity. They need calibration with consented human recordings. This implementation keeps the recognizer in a resident browser worker rather than adding the design's loopback inference service. No microphone endpoint or new LAN bridge is exposed.

A monocular camera maps the tip onto the 2D casting area; it does not estimate metric depth. The bright tip tracker checks motion and continuity but has no control of the S22's illuminator. It cannot distinguish IR from other moving bright glints or tell which kind of wand you own. Use the preview to confirm the selected tip.

## Verify the build

Run `npm test` and `npm run build`. To regenerate the synthetic test WAVs and acoustic bank, run `node scripts/build-hp-voice.mjs` with eSpeak NG and FFmpeg installed. The fixture voice (`en-us+f3`) is absent from the reference bank. The WAVs are machine-generated examples, not human recordings or accuracy evidence.

For the Chrome clip, start `npm run dev -- --port 5179 --strictPort`. Run `node scripts/hp-replay-clip.mjs /path/to/evidence` with `playwright-core` and FFmpeg installed. Set `CHROME_PATH` if Chrome is not in the macOS Applications folder. The recording shows a wrong gesture, a clean retry, all eight syllable scores, and the Leviosa cast. The script checks the phone-width layout and sibling modes after recording.

For all ten spells, set `HP_SYNTHETIC_DIR` to a scratch directory. Run `node scripts/build-hp-voice.mjs` first, then the recording script with the same environment variable. This generates synthetic WAVs without changing the reference bank. The clip's wand paths also come from fixtures.

File replay estimates the last voiced frame and keeps at most 180 ms of trailing silence. Its timing receipt separates end-to-submission time from worker inference and reports end-to-verdict time. Replay does not test live microphone endpointing or TV transport.
