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

Force defaults to **Auto**. Auto uses live EEG from a paired Muse or a configured NeuroSkill daemon when one is streaming; otherwise it shows **Hands-only**, which does not use heart rate, readiness, or calibration. Open a palm to lift the stone, then push the palm toward the camera to cast the selected element. Close your hand or lower it out of view to release the stone. Press **B** in Force to switch between Hands-only and EEG. To choose a specific input, open **Sensor setup → Force input** and select Auto, Hands-only, Muse, NeuroSkill, or Simulator (hold Space).

## Connect sensors

- **Hands:** Set `BODY_MJPEG_URL` to the operator-configured DroidCam MJPEG endpoint before starting Vite. The bottom-left S22 preview starts automatically and shows MediaPipe hand landmarks. Press **V** to hide or show it, including in immersive mode, without turning tracking off. **Camera → Toggle** controls whether the hand tracker drives gameplay. The preview and trackers in the game share one loopback MJPEG connection. Keep other camera clients and game tabs closed. If the S22 drops, the game retries without opening the Mac camera or requesting camera access. If no S22 feed is configured, there is no S22 preview and **Camera → Toggle** opens the local camera on request. The Vite MJPEG bridge is loopback-only.
- **Muse focus and head look:** On the Chrome loopback page, open **Sensor setup → Force input**, select **Muse**, and select your headset. EEG and head motion share one Bluetooth connection. If you paired using **Muse IMU → Toggle**, **Muse** reuses that connection. The game detects Gen2 or Athena by its GATT layout and requests `p21` for EEG and motion without PPG. Sit still for the resting calibration. The scores are relative band-power estimates for gameplay, not attention measurements. The browser does not upload raw EEG. To switch back to Space-bar focus without disconnecting head look, select **Simulator**. To drop the Bluetooth connection, click **Muse IMU → Toggle**. Point your head straight ahead and click **Recenter** if yaw drifts.
- **Optional NeuroSkill:** Start Vite with `NEUROSKILL_URL` set to the daemon's trusted HTTP(S) origin. Set `NEUROSKILL_TOKEN_FILE` to the local token file if the daemon requires authentication. Select **NeuroSkill** in **Force input**. Disconnect direct Muse Bluetooth first if the daemon needs the same headset. Vite enables the loopback WebSocket bridge only after the daemon identifies itself at `/v1/version`. If the HUD says `not installed`, check the URL and token file, then restart Vite. If a verified connection drops, reselect the source to reconnect.
- **Phone:** Start Vite with a random `BODY_PHONE_CODE` of at least 16 characters (for example, generate one using `openssl rand -hex 16`). On a trusted network, put a trusted HTTPS reverse proxy in front of the loopback Vite server. Forward only the controller page, its Vite modules, and the WebSocket upgrade on `/body-phone`. Preserve the browser's `Host` header and explicitly allow the proxy hostname in Vite if needed. Do not forward `/neuro`, `/oura`, or `/body-camera`. On the phone, open `/body-phone.html`, enter the session code, and click **Start motion**. In the loopback game, click **Phone → Connect** and enter the same code. Aim forward and click **Recenter**. Phone motion needs a secure browser context; plain LAN HTTP is not sufficient. Use the dev server for live sensors; static builds have no relay or camera proxy.

Make an open palm larger in frame to **push**, smaller to **pull**, or move it up to **lift**. Thrust a closed fist toward the camera for **punch**. Gestures cast the selected element. In normal mode missing hands leave pointer aim available and missing Muse input returns to neutral; **Demo** supplies moving input only for sources without a fresh live sample. The phone can aim through camera gaps.

HUD times are local sample age, not sensor-to-TV latency. For camera input the clock starts when the browser reads the JPEG part. For BLE and WebSocket input it starts when the browser receives the event. Simulated and replay ages use local generation or scheduled playback timestamps. The TV path and physical latency budgets require hardware measurement.

## Verify in Chrome

```sh
npm test
npm run build
curl -fsSLo /tmp/right-hands.jpg https://storage.googleapis.com/mediapipe-assets/right_hands.jpg
npm run test:camera -- "$CHROME" /tmp/body-sync-smoke /tmp/right-hands.jpg
```

Run the camera check before promoting a scenes build. The JPEG is a public test frame. The script sends it through Vite, verifies visible landmarks, switches arenas, toggles the preview, and interrupts the feed to check recovery. It writes screenshots and a JSON receipt. It does not connect to the S22 or open the local camera.
