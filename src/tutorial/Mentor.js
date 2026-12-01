import { PerspectiveCamera, Quaternion, Vector3 } from 'three';

const limbs = ['Arm', 'ForeArm', 'UpLeg', 'Leg'];
const children = ['ForeArm', 'Hand', 'Leg', 'Foot'];
const links = [[11,13], [13,15], [23,25], [25,27]];

export class Mentor {
  constructor(character) {
    this.character = character;
    this.camera = new PerspectiveCamera(34, 1, .05, 100);
    this.parentRotation = new Quaternion();
    this.delta = new Quaternion();
    this.position = new Vector3();
    this.direction = new Vector3();
    this.axis = new Vector3();
  }

  enter() {
    this.previous = { facing: this.character.facing, y: this.character.position.y };
    this.character.setFacing(this.character.forwardAxis.z >= 0 ? 0 : Math.PI);
  }

  /** Hand the rig to live tracking: undo the demo's floor offset and face the camera. */
  ground() {
    if (!this.previous) return;
    this.character.position.y = this.previous.y;
    this.character.setFacing(this.character.forwardAxis.z >= 0 ? 0 : Math.PI);
  }

  leave() {
    if (!this.previous) return;
    this.character.setFacing(this.previous.facing);
    this.character.position.y = this.previous.y;
    this.previous = null;
  }

  apply(points) {
    if (!points || !this.character.model) return;
    if (!this.bones) {
      const bones = new Map();
      this.character.model.traverse(node => {
        if (node.isBone) bones.set(node.name.split(':').at(-1).replace(/^mixamorig/, ''), node);
      });
      this.bones = ['Left', 'Right'].flatMap((side, i) => limbs.flatMap((part, k) => {
        const bone = bones.get(side + part), child = bones.get(side + children[k]);
        if (!bone || !child) return [];
        const [a, b] = links[k];
        return [{ bone, child, a: a + i, b: b + i }];
      }));
      this.shoulders = [bones.get('LeftArm'), bones.get('RightArm')];
    }
    const [left, right] = this.shoulders;
    if (left && right) {
      left.getWorldPosition(this.axis).sub(right.getWorldPosition(this.position));
      this.character.setFacing(this.character.facing + Math.atan2(this.axis.z, this.axis.x));
    }
    for (const { bone, child, a, b } of this.bones) {
      const p = points[a], q = points[b];
      this.direction.set(q[0] - p[0], p[1] - q[1], p[2] - q[2]).normalize();
      child.getWorldPosition(this.axis).sub(bone.getWorldPosition(this.position)).normalize();
      bone.parent.getWorldQuaternion(this.parentRotation).invert();
      this.axis.applyQuaternion(this.parentRotation);
      this.direction.applyQuaternion(this.parentRotation);
      bone.quaternion.premultiply(this.delta.setFromUnitVectors(this.axis, this.direction));
    }
    let floor = Infinity;
    for (const { child, b } of this.bones) {
      if (b === 27 || b === 28) floor = Math.min(floor, child.getWorldPosition(this.position).y);
    }
    if (Number.isFinite(floor)) this.character.position.y += .095 - floor;
  }

  render(gl, scene, rect) {
    const w = gl.domElement.clientWidth, h = gl.domElement.clientHeight;
    const left = Math.max(0, rect.left), right = Math.min(w, rect.right);
    const top = Math.max(0, rect.top), bottom = Math.min(h, rect.bottom);
    if (right <= left || bottom <= top || rect.width < 1 || rect.height < 1) return;
    const { x, z } = this.character.position;
    const distance = 4.0 * Math.max(1, rect.height / rect.width * .87);
    this.camera.position.set(x + .34, 1.12, z + distance);
    this.camera.lookAt(x, .90, z);
    this.camera.aspect = rect.width / rect.height;
    this.camera.updateProjectionMatrix();
    gl.setViewport(rect.left, h - rect.bottom, rect.width, rect.height);
    gl.setScissor(left, h - bottom, right - left, bottom - top);
    gl.setScissorTest(true);
    gl.render(scene, this.camera);
    gl.setScissorTest(false);
    gl.setViewport(0, 0, w, h);
  }
}
