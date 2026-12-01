import { AdditiveBlending, CanvasTexture, MathUtils, Sprite, SpriteMaterial, Vector3 } from 'three';
import { LAYER } from '../core/Layers.js';

export class HandWisps {
  constructor(scene) {
    this.scene = scene;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.24, 'rgba(255,255,255,0.7)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 64, 64);
    this.texture = new CanvasTexture(canvas);
    this.target = new Vector3();
    this.sprites = new Map(['Left', 'Right'].map(side => {
      const sprite = new Sprite(new SpriteMaterial({ map: this.texture, transparent: true, depthWrite: false,
        opacity: 0, blending: AdditiveBlending }));
      sprite.layers.set(LAYER.VFX);
      scene.add(sprite);
      return [side, sprite];
    }));
  }

  update(hands, anchor, color, dt, reducedMotion) {
    const follow = 1 - Math.exp(-dt / 0.09);
    for (const [side, sprite] of this.sprites) {
      const hand = hands.find(hand => hand.side === side);
      if (hand) {
        anchor(hand, this.target);
        if (!sprite.visible || reducedMotion) sprite.position.copy(this.target);
        else sprite.position.lerp(this.target, follow);
        sprite.material.color.set(color);
      }
      const opacity = !hand ? 0 : hand.winding ? 0.76 : 0.27;
      sprite.material.opacity = MathUtils.lerp(sprite.material.opacity, opacity, follow);
      sprite.visible = sprite.material.opacity > 0.025;
      sprite.scale.setScalar(0.23 + 0.48 * sprite.material.opacity);
    }
  }

  dispose() {
    for (const sprite of this.sprites.values()) {
      this.scene.remove(sprite);
      sprite.material.dispose();
    }
    this.texture.dispose();
  }
}