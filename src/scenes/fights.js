const wiki = 'https://avatar.fandom.com/wiki/';
const move = (id, gesture, style = gesture) => ({ id, element: id.startsWith('air-') ? 'wind' : id.split('-')[0], gesture, style });
const beat = (title, attack, response, seconds = 3.5) => ({ title, attack, response, seconds });

export const fights = [
  {
    id: 'final-agni-kai', arena: 'palace', name: 'The Final Agni Kai', hero: 'Zuko', rival: 'Azula',
    colors: [0xbd4431, 0x324f9a], source: wiki + 'Comet-Enhanced_Agni_Kai',
    beats: [
      beat('Blue fire crosses the courtyard', move('fire-blast', 'push'), move('fire-wall', 'lift')),
      beat('Two comets collide', move('fire-flame-ring', 'pull'), move('fire-blast', 'push')),
      beat('The lightning feint', move('fire-lightning-generate', 'punch', 'lightning'), move('fire-lightning-redirect', 'pull', 'lightning'), 4.4)
    ]
  },
  {
    id: 'avatar-aang', arena: 'coast', name: 'Aang vs. the Phoenix King', hero: 'Aang', rival: 'Ozai',
    colors: [0xec9c39, 0x872e24], source: wiki + 'Sozin%27s_Comet,_Part_4:_Avatar_Aang',
    beats: [
      beat('Comet fire batters the rock shelter', move('fire-mouth-flame', 'push'), move('earth-dome', 'lift', 'guard')),
      beat('The Avatar rises', move('fire-blast', 'punch'), move('air-sphere', 'lift', 'guard')),
      beat('Aang turns the tide', move('fire-propulsion', 'lift'), move('water-whip', 'pull'))
    ]
  },
  {
    id: 'siege-of-the-north', arena: 'north', name: 'Siege of the North', hero: 'Katara', rival: 'Zuko',
    colors: [0x429dce, 0x9e4230], source: wiki + 'The_Siege_of_the_North,_Part_2',
    beats: [
      beat('Zuko strikes beside the Spirit Oasis', move('fire-blast', 'punch'), move('water-whip', 'pull')),
      beat('The ice closes in', move('fire-wall', 'lift'), move('water-freeze', 'lift', 'guard')),
      beat('The moonlit counter', move('fire-blast', 'push'), move('water-wave', 'push'))
    ]
  },
  {
    id: 'katara-vs-pakku', arena: 'north', name: 'Katara vs. Pakku', hero: 'Katara', rival: 'Pakku',
    colors: [0x357bab, 0x355c78], source: wiki + 'The_Waterbending_Master',
    beats: [
      beat('The master tests Katara’s guard', move('water-stream', 'punch'), move('water-ice-wall', 'lift', 'guard')),
      beat('The ice discs', move('water-freeze', 'punch'), move('water-whip', 'pull')),
      beat('The courtyard floods', move('water-water-column', 'lift'), move('water-wave', 'push'))
    ]
  },
  {
    id: 'earth-rumble', arena: 'rumble', name: 'Earth Rumble VI', hero: 'Toph', rival: 'The Boulder',
    colors: [0x72953a, 0xac764b], source: wiki + 'The_Blind_Bandit',
    beats: [
      beat('The Boulder stamps down', move('earth-pillar', 'lift'), move('earth-seismic-sense', 'pull', 'guard')),
      beat('Toph raises the floor', move('earth-rock-projectile', 'punch'), move('earth-wall', 'lift', 'guard')),
      beat('Ring-out', move('earth-move-rock', 'pull'), move('earth-launch', 'push'))
    ]
  },
  {
    id: 'catacombs', arena: 'catacombs', name: 'Crossroads of Destiny', hero: 'Katara', rival: 'Zuko',
    colors: [0x2d8faa, 0xb3402f], source: wiki + 'The_Crossroads_of_Destiny',
    beats: [
      beat('Fire and water over the channel', move('fire-whip', 'pull'), move('water-whip', 'pull')),
      beat('The fire blade closes the distance', move('fire-blade', 'punch'), move('water-octopus', 'lift', 'guard')),
      beat('A wave opens the escape route', move('fire-blast', 'push'), move('water-wave', 'push'))
    ]
  }
];

export const getFight = (id) => fights.find((fight) => fight.id === id);
