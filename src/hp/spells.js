import catalog from '../../data/hp/spells.json' with { type: 'json' };

const targets = {
  lumos: 'Light the wand', nox: 'Snuff the light', 'wingardium-leviosa': 'Lift the feather',
  accio: 'Summon the crate', expelliarmus: 'Disarm the training dummy', stupefy: 'Stun the sentinel',
  protego: 'Block the incoming orb', incendio: 'Ignite the brazier', aguamenti: 'Douse the brazier',
  'expecto-patronum': 'Drive back the mist'
};
export const spells = Object.entries(targets).map(([id, target]) => {
  const entry = catalog.spells.find((spell) => spell.id === id);
  const motion = entry.motions.find((m) => m.status === 'practice') ?? entry.motions[0];
  return { id, target, name: entry.incantation, cue: entry.pronunciations[0].cue, points: motion.points, motion: motion.description };
});
