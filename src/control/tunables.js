// Live engine parameters the control bridge may change, with hard bounds. Pure data:
// the Vite server imports it to reject out-of-range values before they reach the game.
// `path` points into `settings`; the shipped default is read from DEFAULT_SETTINGS.
export const TUNABLES = {
  smoothing: { path: ['tracking', 'smoothing'], min: 0.25, max: 4,
    about: 'Body-tracking smoothing strength (x). Higher is steadier but slower to follow.' },
  gestureThreshold: { path: ['tracking', 'gestureThreshold'], min: 0.5, max: 2,
    about: 'Motion a pose gesture needs before it casts (x). Higher is harder to trigger.' },
  gestureCooldown: { path: ['tracking', 'gestureCooldown'], min: 0.25, max: 3,
    about: 'Pause after a pose cast before the next one (x).' },
  pathSmoothing: { path: ['input', 'smoothing'], min: 0, max: 0.95,
    about: 'Smoothing of drawn mouse/touch paths (0 to 0.95).' },
  timeScale: { path: ['global', 'timeScale'], min: 0.1, max: 2, about: 'Whole-game slow motion or fast forward (x).' },
  effectSpeed: { path: ['global', 'speed'], min: 0.25, max: 3, about: 'Travel speed of every bending effect (x).' },
  effectLifetime: { path: ['global', 'lifetime'], min: 0.25, max: 3, about: 'How long bending effects last (x).' },
  glow: { path: ['global', 'glow'], min: 0, max: 3, about: 'Emissive glow and bloom of effects (x).' },
  particles: { path: ['global', 'particleCount'], min: 0.1, max: 2, about: 'Particle count of effects (x).' },
  cameraShake: { path: ['global', 'cameraShake'], min: 0, max: 3, about: 'Camera shake on impacts (x).' },
  distortion: { path: ['global', 'distortion'], min: 0, max: 3, about: 'Heat shimmer and refraction (x).' }
};

export const CAMERA_SOURCES = ['s22', 's25'];

export function inRange(key, value) {
  const t = TUNABLES[key];
  return !!t && Number.isFinite(value) && value >= t.min && value <= t.max;
}
