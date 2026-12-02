/**
 * The arena look: every number the dream loop hill-climbs. Plain data, so a
 * hot-swap merges new values into the running game without a reload.
 * SceneDirector.applyLighting reads it every frame. Each accepted dream-loop
 * win rewrites this file in one commit (see ~/.local/state/dream-loop/).
 */
export const look = {
  "sun": 2.276,
  "sunElevation": 0.6,
  "hemi": 1.028,
  "ambient": 0.49,
  "rim": 1.226,
  "rimColor": "#9ec2ff",
  "env": 0.23,
  "fogNear": 21.382,
  "fogFar": 67,
  "roughness": 0.62,
  "metalness": 0,
  "glow": 0.698,
  "post": {
    "exposure": 1.05,
    "bloomStrength": 0.205,
    "bloomRadius": 0.853,
    "bloomThreshold": 0.79,
    "vignette": 0.691,
    "contrast": 1.12,
    "saturation": 0.977,
    "temperature": 0.02,
    "lift": -0.01,
    "gain": 1.0
  }
};
