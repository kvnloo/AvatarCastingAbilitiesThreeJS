const { PoseLandmarker } = self.exports;
// Full, not lite: on his S22 frames lite rates heels/toes ~0.6 visible (under the leg and foot gates, so legs
// and feet never tracked) and reports a confident phantom body in the empty room; full gives 0.93-0.97 and
// rarely sees one there (9 of 50 frames, weak limbs). Speed is about the same here (~50 ms/frame incl. decode).
const modelAssetPath = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
let model;

self.onmessage = async ({ data: { bitmap, at, files } }) => {
  try {
    if (!bitmap) {
      model = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath, delegate: 'CPU' }, runningMode: 'VIDEO', numPoses: 1,
        canvas: new OffscreenCanvas(1, 1)
      });
      self.postMessage({ ready: true });
      return;
    }
    const { landmarks, worldLandmarks } = model.detectForVideo(bitmap, at);
    self.postMessage({ at, image: landmarks[0], world: worldLandmarks[0], aspect: bitmap.width / bitmap.height });
  } catch (error) {
    self.postMessage({ error: error.message });
  } finally {
    bitmap?.close();
  }
};
