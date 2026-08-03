import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export async function addTrellisPreview(app) {
  const { scene: model } = await new GLTFLoader().loadAsync('./models/aang-trellis.glb');
  const bounds = new Box3().setFromObject(model);
  const size = bounds.getSize(new Vector3());
  if (bounds.isEmpty() || !Number.isFinite(size.length()) || size.y <= 0) {
    throw new Error('Aang TRELLIS model has no usable bounds');
  }
  const center = bounds.getCenter(new Vector3());
  const scale = 1.65 / size.y;
  const at = app.character.position;
  const forward = app.character.forwardAxis.clone().applyQuaternion(app.character.root.quaternion);
  const right = new Vector3(forward.z, 0, -forward.x).normalize();
  model.name = 'aang-trellis-preview';
  model.scale.multiplyScalar(scale);
  model.position.set(at.x - center.x * scale, -bounds.min.y * scale, at.z - center.z * scale);
  model.position.addScaledVector(right, 2.1);
  model.traverse((node) => {
    if (node.isMesh) node.castShadow = node.receiveShadow = true;
  });
  app.scene.add(model);
  app.renderer.gl.shadowMap.needsUpdate = true;
  return model;
}
