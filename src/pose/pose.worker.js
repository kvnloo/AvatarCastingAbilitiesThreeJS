const { PoseLandmarker } = self.exports;
const modelAssetPath = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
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
