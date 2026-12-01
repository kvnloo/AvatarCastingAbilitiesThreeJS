# Star Wars Dojo

Select **Dojo** from the game mode bar. Open **Controller & training** to connect a Wii Remote, activate the camera, or run a replay. The Dojo uses its own arena and never dispatches the bending cast callback. The original **Force** mode still lifts stones.

## Controls

- Mouse and keyboard: aim with the pointer. Press J, K, or L to cut. Hold Shift to guard. Hold and release U to push, I to pull, or O to grab and drop. Hold O, press U, then release both to throw. Press R or Escape to cancel. Mouse orientation is a visual aim aid, not real motion tracking.
- Wii Remote: B guards. Minus recenters. Hold A plus D-pad Up or Down, then release A to push or pull. Start A plus Right to grab, press Up before releasing to throw, or release A without Up to drop. Point at a working IR bar or use the selected camera hand to aim Force.
- Nunchuk: Z charges; tilt to choose push or pull. C holds cargo; a forward tilt before release selects throw. Keep the other hand visible if using camera aim. Use the wrist strap, clear the play area and use compact gestures.
- Camera without Remote: line up the off-hand with cargo, then move an open palm toward or away from the camera to push or pull. Close the hand to grab. Open to drop, or move forward and open to throw. The camera is not a gyro substitute.
- Replay: the gesture and gyro examples contain synthetic normalized Wii reports. The **Simulate** button runs the gesture samples under a distinct simulation label. Recorded and simulated inputs do not trigger physical rumble or earn practice credit.

MotionPlus means integrated orientation about a fixed grip, not measured 3D position. Aim and heading can drift. Recenter from a neutral pose. A basic Remote uses acceleration to choose one of three authored cuts. The view shows which branch actually receives samples. The difficulty slider changes recognition confidence and the parry window; training wheels widen contact and aim allowances and show a ghost. Local assisted and unassisted reps are counted separately. If fresh calibrated Muse EEG is present through the existing NeuroSkill `FocusModel`, it can add up to 30% power. Lost or unavailable EEG does not block a cast.

## Authored movement

Six saber actions have six independent authored trajectories: right cut, left cut, overhead, guard, parry, and bolt return. These are procedural pose sequences, not imported animation clip assets. A MotionPlus cut follows input instead. Push, pull, and grab/drop/throw move the cargo with different physical responses. The droid cycles between waiting, telegraph, attack, and recovery. Only one droid owns an attack at a time.

Start with three solo lessons. Land the three gesture cuts or three separately scored tracked cuts. Block, parry, and return a bolt in the defense lesson. Push, pull, and throw the crate in the cargo lesson. Each lesson unlocks the next. The game remembers assisted and unassisted clears separately. Sim and replay run the mixed demo without earning unlocks. Choose **Practice from lesson 1** to repeat the lessons without erasing past clears.

The Dojo adapts behavior documented in the read-only Temple Guard review in [research PR #2](https://github.com/kvnloo/AvatarCastingAbilitiesThreeJS/pull/2), at revision `ce47849f66e46ebf1b5e1b25a040325bd740b921`. `Rules.js` adapts the move table (`moves.ts`), filled two-triangle sweep (`spatialContact.ts`), beat runner (`enemyPatterns.ts`), and bounded cargo impulse (`force.ts`). `Lessons.js` adapts prerequisites and the separate progress record (`skillTree.ts`). `Arena.js` and `Dojo.js` adapt the training target, contact cues, and separate blade endpoints (`trainingDummy.ts`, `feedback.ts`, `pike.ts`). The working-copy sweep had local changes and the pattern runner was untracked. The public fork uses independently written JavaScript and contains no private module text, assets, or oscillator audio.

## Linux bridge design (not implemented)

In Bluetooth range, pair the controller through BlueZ and confirm `hid-wiimote` has bound. A reviewed local adapter would read the parsed kernel interfaces with libxwiimote or evdev, not parse Bluetooth frames in the browser. The adapter should negotiate independently for core, accel, IR, MotionPlus, Nunchuk and force feedback. Normalize into the same `wiimote` fields that `WiimoteReports.js` validates: core button mask, accel in g, gyro in rad/s, normalized IR points, and Nunchuk C/Z, stick and accel. Optional channels are `null`; IR enabled without a visible point is `[]`. Set receiving time in the browser. Use a new authorized same-origin session patterned on `server/body-sync.js`; require the configured code, validate the origin, bound sample size and rate, and reject stale session ids. Do not forward device addresses, general HID outputs, camera data, or EEG. Initially keep the bridge input-only; any later rumble path should be explicitly limited and clear on disconnect. The mouse, simulation and replay paths need no bridge.

## Verification

Run `npm test` and `npm run build`. Serve the built app with `npm run preview -- --host 127.0.0.1`. Run `node scripts/record-dojo.mjs http://127.0.0.1:4173/ <capture-directory>` with Chrome and FFmpeg installed. The script opens the Dojo from the mode bar and records the gesture and gyro replays. `result.json` maps each move to its first video frame and timestamp. The recorder checks ordinary block, parry, bolt return, both Force directions, grab, drop, throw, and a missing-extension drop with no throw. The fixed-step clip has no audio and does not measure live frame rate, Bluetooth latency, motion-to-photon latency, or TV streaming. Do not infer hardware support from the synthetic replay.

Bench work still needed: OS pairing and Chrome picker/open on original and TR controllers, report and calibration reads, idle drift, gesture thresholds and axis calibration, sensor bar tracking and loss, direct and pass-through Nunchuk, extension hotplug, disconnect/reconnect, physical rumble and timeout, camera plus Remote, Muse EEG, Linux Bluetooth range/relay, and the TV stream.
