const packageUrl = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32';
const wasm = `${packageUrl}/wasm`;
const modelAssetPath = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
let model;

self.onmessage = async ({ data: { bitmap, at } }) => {
  try {
    if (!bitmap) {
      const { FilesetResolver, HandLandmarker } = self.exports;
      delete self.exports;
      const files = await FilesetResolver.forVisionTasks(wasm);
      model = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath, delegate: 'CPU' }, runningMode: 'VIDEO', numHands: 2,
        canvas: new OffscreenCanvas(1, 1)
      });
      self.postMessage({ ready: true });
      return;
    }
    const result = model.detectForVideo(bitmap, at);
    // Since tasks-vision 0.10.5 handedness names the subject's own hand on an
    // unmirrored frame (mediapipe#6376), like pose 15 = left wrist. The S22 frame is
    // unmirrored (only the preview CSS flips it), so 'Left' is the player's left: no swap.
    self.postMessage({ at, hands: result.landmarks.map((hand, i) => ({
      side: result.handedness[i][0].categoryName,
      points: hand.map(({ x, y, z }) => [x, y, z])
    })) });
  } catch (error) {
    self.postMessage({ error: error.message });
  } finally {
    bitmap?.close();
  }
};
