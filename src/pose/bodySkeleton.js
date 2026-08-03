// The 12 body joints drawn on the S22 preview and driven on the avatar rig
// (MediaPipe Pose landmark indices; left/right are the person's own sides).
export const BODY_JOINTS = {
  11: 'left shoulder', 12: 'right shoulder', 13: 'left elbow', 14: 'right elbow',
  15: 'left wrist', 16: 'right wrist', 23: 'left hip', 24: 'right hip',
  25: 'left knee', 26: 'right knee', 27: 'left ankle', 28: 'right ankle'
};

export const BODY_LINKS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]
];

const MIN_VISIBILITY = 0.5;
const shown = (point) => point && (point.visibility ?? 1) >= MIN_VISIBILITY;

/** Visible joints and bones from 33 normalized image landmarks. */
export function bodySkeleton(image) {
  if (image?.length !== 33) return { joints: [], links: [] };
  const joints = Object.entries(BODY_JOINTS).flatMap(([index, name]) => {
    const point = image[index];
    return shown(point) ? [{ index: Number(index), name, x: point.x, y: point.y }] : [];
  });
  const links = BODY_LINKS.filter(([a, b]) => shown(image[a]) && shown(image[b]));
  return { joints, links };
}
