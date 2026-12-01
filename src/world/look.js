/**
 * The arena look: every number the dream loop hill-climbs. Plain data, so a
 * hot-swap merges new values into the running game without a reload.
 * SceneDirector.applyLighting reads it every frame. Each accepted dream-loop
 * win rewrites this file in one commit (see ~/.local/state/dream-loop/).
 */
export const look = {
  "sun": 2.276,
  "sunElevation": 0.6,
  "hemi": 1.1,
  "ambient": 0.48,
  "rim": 1.226,
  "rimColor": "#9ec2ff",
  "env": 0.261,
  "fogNear": 21.382,
  "fogFar": 67,
  "roughness": 0.744,
  "metalness": 0,
  "glow": 0.698,
  "post": {
    "exposure": 1.05,
    "bloomStrength": 0.488,
    "bloomRadius": 0.853,
    "bloomThreshold": 0.79,
    "vignette": 0.572,
    "contrast": 1.12,
    "saturation": 0.977,
    "temperature": 0.02,
    "lift": -0.008,
    "gain": 1.0
  }
};
