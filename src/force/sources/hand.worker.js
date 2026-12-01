const packageUrl = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32';
const wasm = `${packageUrl}/wasm`;
const modelAssetPath = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
let model;
let files, PoseLandmarker, pose, poseError;

self.onmessage = async ({ data: { bitmap, at, withPose } }) => {
  try {
    if (!bitmap) {
      const { FilesetResolver, HandLandmarker } = self.exports;
      ({ PoseLandmarker } = self.exports);
      delete self.exports;
      files = await FilesetResolver.forVisionTasks(wasm);
      model = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath, delegate: 'CPU' }, runningMode: 'VIDEO', numHands: 2,
        canvas: new OffscreenCanvas(1, 1)
      });
      self.postMessage({ ready: true });
      return;
    }
    const result = model.detectForVideo(bitmap, at);
    let body;
    if (withPose && !poseError) {
      try {
        pose ??= await PoseLandmarker.createFromOptions(files, {
          baseOptions: {
            modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
            delegate: 'CPU'
          }, runningMode: 'VIDEO', numPoses: 1, canvas: new OffscreenCanvas(1, 1)
        });
        const detected = pose.detectForVideo(bitmap, at);
        const map = ({ x, y, z, visibility }) => [x, y, z, visibility];
        body = { world: detected.worldLandmarks[0]?.map(map), image: detected.landmarks[0]?.map(map) };
      } catch (error) {
        poseError = error.message || 'Pose model failed';
      }
    } else if (!withPose && pose) {
      pose.close();
      pose = null;
    }
    self.postMessage({ at, body, poseError: withPose ? poseError : null, hands: result.landmarks.map((hand, i) => ({
      side: result.handedness[i][0].categoryName,
      points: hand.map(({ x, y, z }) => [x, y, z])
    })) });
  } catch (error) {
    self.postMessage({ error: error.message });
  } finally {
    bitmap?.close();
  }
};
