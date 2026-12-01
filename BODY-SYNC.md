# Run body tracking

## Casting with the S22

1. Open the loopback Vite game in Chrome with `BODY_MJPEG_URL` configured. Stay in **Casting**. Full-body tracking starts on its own.
2. Face the S22 from about 3 m away. Keep your shoulders, hands, hips, and feet in frame. **Tracking you** appears when the game has a fresh pose. Select **Skeleton** to see what it detects.
3. Jab toward the camera with one arm for fire. Push both hands forward or pull both back from an extended position for water. Lift or stamp one foot for earth. Sweep one arm across your body at chest height for air.

Casting uses form names from the show catalog. For **Octopus Form**, raise both arms as you sweep them outward. For **Air Shield**, cross both forearms in front of your chest. For **Flame Ring**, sweep both arms outward and down. These are gameplay cues, not choreography measured from the show. Other catalog entries do not cast until they have their own recognition cues.

The skeleton preview contains no camera pixels. The game processes the feed locally and does not record it. If tracking drops, Aang returns to idle. Pointer casting still works. Starting the older hand camera, demo, or replay in **Sensor setup** pauses automatic body tracking until you stop it.

## Force mode

1. Run `npm ci` and `npm run dev`. Open the loopback URL printed by Vite in Chrome.
2. Select **Force**, then select an element. Click **Demo** to try two simulated hands, Muse head look, and phone aim without pairing a device.
3. Click **Record**, perform some gestures, and click **Save JSON**. Click **Replay** and select that file. Stop replay to use live sources again. A recording contains landmarks, orientations, and any active focus and heart data. It does not contain video, device IDs, or session codes. Keep it private if it contains personal data. Capture stops adding samples at 30,000.

Force defaults to **Auto**. Without live Muse EEG it shows **Hands-only**, which does not use heart rate, readiness, or calibration. Open a palm to lift the stone, then push the palm toward the camera to cast the selected element. Close your hand or lower it out of view to release the stone. Press **B** in Force to switch between Hands-only and EEG. To choose a specific input, open **Sensor setup → Force input** and select Auto, Hands-only, Muse, or Simulator (hold Space).

## Connect sensors

- **Hands:** Set `BODY_MJPEG_URL` to the operator-configured DroidCam MJPEG endpoint before starting Vite. The bottom-left S22 preview starts automatically and shows MediaPipe hand landmarks. Press **V** to hide or show the preview without turning tracking off. **Camera → Toggle** controls whether the hand tracker drives gameplay. The preview and trackers in the game share one loopback MJPEG connection. Keep other DroidCam clients closed. If the S22 drops, the game retries without opening the Mac camera or requesting camera access.
- **Muse head look:** Click **Muse IMU → Toggle** in Chrome. The diagnostic console reports the advertised name and the GATT characteristic layout. The adapter supports Gen2-style split IMU packets and the Athena multiplexed layout. Point your head straight ahead and click **Recenter**, or raise both open palms above shoulder height. Yaw can drift and needs recentering. A headset already held by an EEG client may reject a second connection. The independent **Force input → Muse** setting still uses the NeuroSkill proxy; this feature does not change the daemon or share its BLE session.
- **Phone:** Start Vite with a random `BODY_PHONE_CODE` of at least 16 characters (for example, generate one using `openssl rand -hex 16`). On a trusted network, put a trusted HTTPS reverse proxy in front of the loopback Vite server. Forward only the controller page, its Vite modules, and the WebSocket upgrade on `/body-phone`. Preserve the browser's `Host` header and explicitly allow the proxy hostname in Vite if needed. Do not forward `/neuro`, `/oura`, or `/body-camera`. On the phone, open `/body-phone.html`, enter the session code, and click **Start motion**. In the loopback game, click **Phone → Connect** and enter the same code. Aim forward and click **Recenter**. Phone motion needs a secure browser context; plain LAN HTTP is not sufficient. Use the dev server for live sensors; static builds have no relay or camera proxy.

Make an open palm larger in frame to **push**, smaller to **pull**, or move it up to **lift**. Thrust a closed fist toward the camera for **punch**. Gestures cast the selected element. In normal mode missing hands leave pointer aim available and missing Muse input returns to neutral; **Demo** supplies moving input only for sources without a fresh live sample. The phone can aim through camera gaps.

HUD times are local sample age, not sensor-to-TV latency. For camera input the clock starts when the browser reads the JPEG part. For BLE and WebSocket input it starts when the browser receives the event. Simulated and replay ages use local generation or scheduled playback timestamps. The TV path and physical latency budgets require hardware measurement.

## Verify in Chrome

```sh
npm test
npm run build
curl -fsSLo /tmp/right-hands.jpg https://storage.googleapis.com/mediapipe-assets/right_hands.jpg
node scripts/body-sync-smoke.mjs "$CHROME" /tmp/body-sync-smoke /tmp/right-hands.jpg
```

The optional JPEG is a recorded public test frame. The script sends it as multipart MJPEG through Vite, runs the actual MediaPipe model, and checks for 21 landmarks on each hand. It writes screenshots and a JSON receipt for the game, demo, and replay. The script does not open a physical camera or pair a sensor.
