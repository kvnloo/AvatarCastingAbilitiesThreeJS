// The four-nations intro sequence: one short form per element, authored here as joint-angle
// data in the spirit of the show's real martial-arts bases (tai chi for water, hung gar for
// earth, northern Shaolin for fire, bagua for air). Original drills; nothing traced from footage.
//
// Every bone is [elevation, azimuth] in degrees, facing the camera:
//   elevation 0 = hanging straight down, 90 = level, 180 = straight up
//   azimuth   0 = out to that body side, 90 = forward (toward the camera), 180 = across the body, -90 = back
// Bones: arm = shoulder→elbow, fore = elbow→wrist, thigh = hip→knee, shin = knee→ankle.
// L/R are the player's own left and right; the mirror view shows them selfie-style.

const ready = { thigh: [12, 60], shin: [10, -110] };
const horse = { thigh: [52, 30], shin: [10, 170] };
const chamber = { arm: [32, -100], fore: [84, 78] };

export const introForms = [
  {
    id: 'intro-water', element: 'water', name: 'Water · Commencement and cloud hands', basis: 'Tai chi (Yang style)',
    poses: [
      { label: 'Wuji stance', cue: 'Feet shoulder width, arms long, breathe in.', stance: 'Feet under shoulders · Knees soft', hand: 'open',
        L: { arm: [8, 20], fore: [10, 40], ...ready }, R: { arm: [8, 20], fore: [10, 40], ...ready } },
      { label: 'Raise the water', cue: 'Float both arms forward to shoulder height, elbows soft.', stance: 'Weight centered', hand: 'soft',
        L: { arm: [70, 80], fore: [84, 86], ...ready }, R: { arm: [70, 80], fore: [84, 86], ...ready } },
      { label: 'Sink and press', cue: 'Sink your knees and press the water down to your waist.', stance: 'Sit into both legs', hand: 'soft',
        L: { arm: [32, 70], fore: [80, 100], thigh: [32, 50], shin: [12, -130] }, R: { arm: [32, 70], fore: [80, 100], thigh: [32, 50], shin: [12, -130] } },
      { label: 'Cloud hands', cue: 'Left palm floats across your face, right palm sweeps low across your belly.', stance: 'Shift onto the left leg', hand: 'soft',
        L: { arm: [62, 110], fore: [105, 150], thigh: [22, 40], shin: [10, -130] }, R: { arm: [28, 70], fore: [62, 150], thigh: [16, 20], shin: [6, 180] } }
    ]
  },
  {
    id: 'intro-earth', element: 'earth', name: 'Earth · Horse stance and tiger claws', basis: 'Hung gar',
    poses: [
      { label: 'Sei ping ma', cue: 'Drop into a wide horse stance, fists chambered at your hips.', stance: 'Wide horse · Heels down', hand: 'open',
        L: { ...chamber, ...horse }, R: { ...chamber, ...horse } },
      { label: 'Double tiger claw', cue: 'Drive both claws straight out at chest height.', stance: 'Hold the horse', hand: 'soft',
        L: { arm: [78, 82], fore: [84, 92], ...horse }, R: { arm: [78, 82], fore: [84, 92], ...horse } },
      { label: 'Lift the boulder', cue: 'Elbows out at shoulder height, forearms rising: lift the rock.', stance: 'Hold the horse', hand: 'open',
        L: { arm: [84, 25], fore: [165, 60], ...horse }, R: { arm: [84, 25], fore: [165, 60], ...horse } },
      { label: 'Press it down', cue: 'Sink deeper and press both palms down and out.', stance: 'Deep horse', hand: 'open',
        L: { arm: [42, 40], fore: [48, 55], thigh: [62, 30], shin: [12, 175] }, R: { arm: [42, 40], fore: [48, 55], thigh: [62, 30], shin: [12, 175] } }
    ]
  },
  {
    id: 'intro-fire', element: 'fire', name: 'Fire · Bow stance and long fist', basis: 'Northern Shaolin',
    poses: [
      { label: 'Guard', cue: 'Left fist chambered, right forearm up in a guard.', stance: 'Small horse', hand: 'open',
        L: { ...chamber, thigh: [30, 30], shin: [8, 170] }, R: { arm: [52, 88], fore: [125, 100], thigh: [30, 30], shin: [8, 170] } },
      { label: 'Bow stance punch', cue: 'Step the left knee forward and drive the right fist straight out.', stance: 'Left bow stance · Back leg long', hand: 'open',
        L: { ...chamber, thigh: [42, 90], shin: [6, -90] }, R: { arm: [86, 90], fore: [87, 90], thigh: [24, -90], shin: [24, -90] } },
      { label: 'Long fist', cue: 'Open both arms long to the sides, fists level with your shoulders.', stance: 'Small horse', hand: 'open',
        L: { arm: [88, 4], fore: [88, 0], thigh: [30, 30], shin: [8, 170] }, R: { arm: [88, 4], fore: [88, 0], thigh: [30, 30], shin: [8, 170] } },
      { label: 'Rising flame', cue: 'Right fist rises overhead while the left fist punches forward.', stance: 'Stand tall · Knees soft', hand: 'open',
        L: { arm: [84, 88], fore: [86, 90], ...ready }, R: { arm: [160, 10], fore: [172, 20], ...ready } }
    ]
  },
  {
    id: 'intro-air', element: 'air', name: 'Air · Circle walk and palm change', basis: 'Baguazhang',
    poses: [
      { label: 'Dragon palm', cue: 'Left palm forward at eye height, right palm guarding under the left elbow.', stance: 'Knees bent, ready to walk the circle', hand: 'soft',
        L: { arm: [80, 118], fore: [96, 140], thigh: [18, 60], shin: [10, -110] }, R: { arm: [38, 125], fore: [82, 168], thigh: [18, 60], shin: [10, -110] } },
      { label: 'Coil', cue: 'Wrap the left arm low across your body; the right palm spirals up and out.', stance: 'Twist from the waist', hand: 'soft',
        L: { arm: [38, 160], fore: [118, 172], thigh: [18, 60], shin: [10, -110] }, R: { arm: [104, 40], fore: [150, 25], thigh: [18, 60], shin: [10, -110] } },
      { label: 'Palm change', cue: 'Both palms rise overhead in one spiral.', stance: 'Rise slightly', hand: 'open',
        L: { arm: [150, 30], fore: [170, 25], ...ready }, R: { arm: [150, 30], fore: [170, 25], ...ready } },
      { label: 'Gust', cue: 'Push both palms out and forward on the diagonals.', stance: 'Settle back down', hand: 'open',
        L: { arm: [80, 45], fore: [86, 42], thigh: [22, 40], shin: [10, -120] }, R: { arm: [80, 45], fore: [86, 42], thigh: [22, 40], shin: [10, -120] } }
    ]
  }
];
