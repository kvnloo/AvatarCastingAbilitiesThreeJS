import { TUNABLES, CAMERA_SOURCES, inRange } from './tunables.js';

const oneOf = (...values) => (value) => values.includes(value);
const id = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
const bool = (value) => typeof value === 'boolean';
const text = (value) => typeof value === 'string' && value.length <= 240 && !!value.trim();
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const axis = (n) => Number.isFinite(n) && n >= -1 && n <= 1;
const aim = (v) => record(v) && Object.keys(v).length === 2 && axis(v.x) && axis(v.y);

export const gestures = ['punch', 'push', 'pull', 'lift'];
const layouts = {
  get_state: {},
  set_element: { element: oneOf('fire', 'water', 'earth', 'wind', 'air') },
  cast: { 'move?': id, 'gesture?': oneOf(...gestures), 'aim?': aim },
  set_mode: { mode: oneOf('cast', 'walk', 'force', 'dojo', 'hp', 'tutorial') },
  load_scene: { id },
  spawn: { target: id },
  despawn: { target: id },
  camera: { preset: oneOf('close', 'default', 'wide') },
  immersive: { on: bool },
  set_difficulty: { level: oneOf('easy', 'normal', 'hard') },
  training_wheels: { on: bool },
  say: { text },
  toast: { text },
  screenshot: {},
  tune: { key: oneOf(...Object.keys(TUNABLES)), value: Number.isFinite },
  tutorial: {
    action: oneOf('show', 'hide', 'next', 'reset', 'select', 'step', 'set'),
    'element?': oneOf('intro', 'water', 'earth', 'fire', 'air', 'energy'),
    'lesson?': id,
    'step?': (n) => Number.isInteger(n) && n >= 1 && n <= 32,
    'precision?': (n) => Number.isInteger(n) && n >= 0 && n <= 100,
    'assist?': bool
  },
  scan: { action: oneOf('start', 'stop') },
  set_camera: { source: oneOf(...CAMERA_SOURCES) },
  reset: { 'scope?': oneOf('effects', 'tuning', 'all') }
};

export function validCommand(value) {
  if (!record(value) || typeof value.command !== 'string' || !Object.hasOwn(layouts, value.command)) return false;
  const layout = layouts[value.command];
  if (!Object.keys(value).every((key) => key === 'command' || (!key.endsWith('?') &&
    (Object.hasOwn(layout, key) || Object.hasOwn(layout, `${key}?`))))) return false;
  for (const [field, validate] of Object.entries(layout)) {
    const optional = field.endsWith('?');
    const key = optional ? field.slice(0, -1) : field;
    if (!(optional && !Object.hasOwn(value, key)) && !validate(value[key])) return false;
  }
  if (value.command === 'tune') return inRange(value.key, value.value);
  return value.command !== 'cast' || Object.hasOwn(value, 'move') !== Object.hasOwn(value, 'gesture');
}
