# Run body sync in Force mode

1. Run `npm ci` and `npm run dev`. Open the loopback URL printed by Vite in Chrome.
2. Select **Force**, then select an element. Click **Demo** to try two simulated hands, Muse head look, and phone aim without pairing a device.
3. Click **Record**, perform some gestures, and click **Save JSON**. Click **Replay** and select that file. Stop replay to use live sources again. A recording contains landmarks, orientations, and any active focus and heart data. It does not contain video, device IDs, or session codes. Keep it private if it contains personal data. Capture stops adding samples at 30,000.

## Connect sensors

- **Hands:** Set `BODY_MJPEG_URL` to the operator-configured DroidCam MJPEG endpoint before starting Vite. Click **Camera → Toggle**. Vite fetches the configured URL and the browser runs MediaPipe on the frames. DroidCam can accept only one reader on some setups. Do not take an endpoint in use by another reader. With no stream or after a stream failure, the game tries the local camera. The Vite MJPEG bridge is loopback-only.
- **Muse focus and head look:** On the Chrome loopback page, click **EEG → Use Muse** and select your headset. EEG and head motion share one Bluetooth connection. If you paired using **Muse IMU → Toggle**, **Use Muse** reuses that connection. The game detects Gen2 or Athena by its GATT layout and requests `p21` for EEG and motion without PPG. Sit still for the resting calibration. The scores are relative band-power estimates for gameplay, not attention measurements. The browser does not upload raw EEG. To switch back to Space-bar focus without disconnecting head look, click **Use sim**. To drop the Bluetooth connection, click **Muse IMU → Toggle**. Point your head straight ahead and click **Recenter** if yaw drifts.
- **Optional NeuroSkill:** Start Vite with `NEUROSKILL_URL` set to the daemon's trusted HTTP(S) origin. Set `NEUROSKILL_TOKEN_FILE` to the local token file if the daemon requires authentication. Select **NeuroSkill** in the editor's **EEG source** dropdown. Disconnect direct Muse Bluetooth first if the daemon needs the same headset. Vite enables the loopback WebSocket bridge only after the daemon identifies itself at `/v1/version`. If the HUD says `not installed`, check the URL and token file, then restart Vite. If a verified connection drops, reselect the source to reconnect.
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
