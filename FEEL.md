# Bending and Force casts

Open the game through Vite in Studio Chrome. To use a camera or biosignal, open **Sensor setup**. Select **Demo** to check the controls without hardware. Select **Enable sound** to allow recorded foley. The **Sound credits** link lists the recording, author, edits, and license for every audio file. Press **G** to open the VFX editor. Reduced-motion preference disables camera shake and hit-stop.

| Element | Punch | Push | Lift | Pull |
| --- | --- | --- | --- | --- |
| Fire | Ember jab | Flame fan | Fire pillar | Ember recall |
| Water | Water dart | Tidal shove | Geyser | Water whip |
| Earth | Boulder shot | Slab shove | Stone pillar | Fault line |
| Air | Vortex ring | Gust fan | Dust funnel | Inrush |

The gesture classifier still returns its existing string. `BodySensors.update` passes optional `{ hand, speed }` as the third cast argument. Speed comes from timestamped landmark displacement and palm-scale change, not from a physical velocity calibration. Camera depth is a proxy and can be affected by wrist tilt. Focus and heart rate come from the current Force model; neither gates basic casts. `App.castGesture(gesture, aim)` still works without sensors. Drag a stroke in **Cast** to use the same four feedback phases without replacing the drawn path with a preset form. **Walk** still rides the drawn path without cast foley.

Each tracked hand has a soft glow. The glow brightens as a form starts, before the classifier commits the cast. Losing tracking or raising both palms to recenter fades the glow without releasing a cast.

## Record the casts

```sh
npm test
npm run build
node scripts/feel-record.mjs "$CHROME" /path/to/output
```

The script opens an isolated Chrome profile on the actual game entry point. It records the four scripted gestures for each element plus the recorded game audio. The JSON trace contains `[elapsedMs, frameIntervalMs, phase]` from the game loop during capture. This measures browser presentation under recorder load, not GPU pass duration or sensor-to-TV latency. These clips do not measure physical camera tracking, Muse or heart hardware, encoder artifacts, audio sync at the TV, or legibility at three metres.
