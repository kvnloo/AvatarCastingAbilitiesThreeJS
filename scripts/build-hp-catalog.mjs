import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sources = {};
const add = (id, medium, title, url = null) => { sources[id] = { medium, title, url }; };
const lex = (id, title, slug) => add(id, 'reference', `${title} | Harry Potter Lexicon`, `https://hp-lexicon.org/magic/${slug}`);
add('ps10', 'book', 'Harry Potter and the Philosopher’s Stone, chapter 10: Hallowe’en', 'https://hp-lexicon.org/source/the-harry-potter-novels/ps/ps10');
add('film1', 'film', 'Harry Potter and the Sorcerer’s Stone (2001), Flitwick’s Charms class');
lex('lumos','Wand-Lighting Charm','wand-lighting-charm'); lex('nox','Wand-Extinguishing Charm','wand-extinguishing-charm');
lex('accio','Summoning Charm','summoning-charm'); lex('wing','Levitation Charm','levitation-charm');
lex('expel','Disarming Charm','disarming-charm'); lex('stun','Stunning Spell','stunning-spell');
lex('shield','Shield Charm','shield-charm'); lex('fire','Fire-Making Spell','fire-making-spell');
lex('water','Water-Making Spell','water-making-spell'); lex('patronus','Patronus Charm','patronus-charm');
add('royal-water', 'reference', 'A few useful spells for summer | Wizarding World', 'https://www.harrypotter.com/ja/features/a-few-useful-spells-it-would-be-nice-to-have-for-summer');
add('lex-classes','reference','Charms curriculum | Harry Potter Lexicon','https://hp-lexicon.org/magic/charms');
add('list','reference','List of spells | Harry Potter Wiki, pinned revision','https://harrypotter.fandom.com/wiki/List_of_spells?oldid=1266011');
add('legacy','game','Hogwarts Legacy roster and unlock guide | Game8','https://game8.co/games/Hogwarts-Legacy/archives/401482');
add('wonder','game','Wonderbook: Book of Spells chapter list | Harry Potter Wiki','https://harrypotter.fandom.com/wiki/Wonderbook:_Book_of_Spells');
add('wonder-release','game','Wonderbook: Book of Spells launch | PlayStation','https://blog.playstation.com/2012/11/13/journey-into-the-world-of-wonderbook-book-of-spells-out-today/');
add('wonder-motion','game','Wonderbook: Book of Spells trophy guide | PlayStationTrophies','https://www.playstationtrophies.org/game/wonderbook-book-of-spells/guide/');
add('kinect','game','Harry Potter for Kinect roster | Harry Potter Wiki','https://harrypotter.fandom.com/wiki/Harry_Potter_for_Kinect');
add('unite','game','Wizards Unite launch trace list | iMore','https://www.imore.com/all-spells-you-can-cast-harry-potter-wizards-unite');
add('mystery','game','Hogwarts Mystery duelling list | Hogwarts Mystery Wiki','https://hogwarts-mystery.fandom.com/wiki/Duelling');
add('mystery2','game','Hogwarts Mystery year two lessons | BlueMoonGame','https://bluemoongame.com/harry-potter-hogwarts-mystery/guides/lessons/year-2/');
add('parks','park','Interactive wands and spell-casting in the Wizarding World | Orlando Informer','https://orlandoinformer.com/universal/interactive-wands/');
const ref = (source, locator) => locator ? {source, locator} : {source};
const ipa = (ipa, cue, source) => ({ipa, cue, evidence: source ? 'editorial-transcription' : 'editorial-coaching-target', citations: source ? [ref(source)] : []});
const motion = (points, description, source, status = source ? 'rendering' : 'practice') => ({status, description, points, citations: source ? [ref(source)] : []});
const year = (value, source, locator) => ({value, citations: [ref(source, locator)]});
const spells = [];
const idOf = name => name.toLowerCase().replaceAll(/[^a-z0-9]+/g,'-').replace(/-$/,'');
function row(name, incantation, effect, refs, options = {}) {
  spells.push({id: idOf(incantation ?? name), name, incantation, effect, citations: refs, pronunciations: [], motions: [], difficulty: null, yearTaught: null, ...options});
}
function starter(name, word, effect, source, pronunciations, motions, difficulty, yearTaught = null, other = []) {
  row(name, word, effect, [ref(source), ...other], {pronunciations, motions, difficulty, yearTaught});
}
starter('Wand-Lighting Charm','Lumos','Lights the wand tip.','lumos',[ipa('ˈluː.məʊs','LOO-mohs','lumos')],[motion([[.5,.8],[.5,.52],[.56,.33],[.7,.25]],'Lift and hook right.')],1);
starter('Wand-Extinguishing Charm','Nox','Extinguishes the wand light.','nox',[ipa('nɒks','NOKS'),ipa('nɑks','NAHKS')],[motion([[.65,.25],[.45,.43],[.37,.66],[.37,.8]],'Pull down and left.')],1);
starter('Levitation Charm','Wingardium Leviosa','Makes the target float.','wing',[ipa('wɪŋˈɡɑː.di.əm ˌlɛv.iˈəʊ.sə','win-GAR-dee-um lev-ee-OH-suh','wing'),ipa('wɪŋˈɡɑɹ.di.əm ˌlɛv.iˈoʊ.sə','win-GAR-dee-um lev-ee-OH-suh')],[motion([[.2,.52],[.34,.61],[.52,.62],[.68,.53],[.78,.32]],'Swish, then flick. The novel does not specify coordinates.','ps10')],2,year(1,'ps10','Flitwick’s first-year Charms class'),[ref('ps10'),ref('film1')]);
starter('Summoning Charm','Accio','Draws a named or intended target towards the caster.','accio',[ipa('ˈæk.si.əʊ','AK-see-oh','accio'),ipa('ˈæ.si.oʊ','AS-ee-oh','accio')],[motion([[.78,.33],[.64,.33],[.48,.42],[.47,.63],[.28,.65]],'Draw a hook towards the body.')],2);
starter('Disarming Charm','Expelliarmus','Disarms a target.','expel',[ipa('ɪkˌspɛl.iˈɑː.məs','ik-spel-ee-AH-muhs','expel'),ipa('ɪkˌspɛl.iˈɑɹ.məs','ik-spel-ee-AR-muhs','expel')],[motion([[.2,.72],[.46,.26],[.6,.48],[.8,.43]],'Slash upward, then flick across.')],3);
starter('Stunning Spell','Stupefy','Stuns the target with a red bolt.','stun',[ipa('ˈstuː.pə.faɪ','STOO-puh-fy'),ipa('ˈstjuː.pɪ.faɪ','STYOO-pih-fy')],[motion([[.25,.7],[.53,.7],[.4,.37],[.73,.37]],'Draw a quick angular step.')],2);
starter('Shield Charm','Protego','Creates a barrier that deflects some spells.','shield',[ipa('prəˈteɪ.ɡəʊ','pruh-TAY-goh')],[motion([[.22,.68],[.28,.39],[.5,.25],[.72,.39],[.78,.68]],'Draw an arch from left to right.')],2);
starter('Fire-Making Spell','Incendio','Conjures fire.','fire',[ipa('ɪnˈsɛn.di.əʊ','in-SEN-dee-oh')],[motion([[.26,.76],[.38,.48],[.49,.64],[.6,.26],[.73,.69]],'Draw two rising peaks.')],3,null,[ref('wonder-release','Spells mentioned at launch'),ref('parks','Diagon Alley: Flimflam’s Lanterns')]);
starter('Water-Making Spell','Aguamenti','Conjures water from the wand.','water',[ipa('ˌɑː.ɡwəˈmɛn.ti','ah-gwuh-MEN-tee','water')],[motion([[.2,.45],[.35,.3],[.5,.45],[.65,.61],[.8,.45]],'Draw a low wave.')],3,year(6,'lex-classes','Sixth Year'),[ref('royal-water')]);
starter('Patronus Charm','Expecto Patronum','Conjures a guardian that repels Dementors.','patronus',[ipa('ɛkˈspɛk.təʊ pəˈtrəʊ.nəm','ek-SPEK-toh puh-TROH-nuhm')],[motion([[.5,.22],[.7,.28],[.8,.48],[.7,.68],[.5,.76],[.3,.68],[.22,.48],[.32,.31],[.5,.37],[.55,.53]],'Draw a circle that curls inward.'),motion(Array.from({length: 49}, (_, i) => { const a = 2*Math.PI*i/8; return [Number((.5+.3*Math.cos(a)).toFixed(4)),Number((.5+.3*Math.sin(a)).toFixed(4))]; }),'Six loops approximate one documented Wonderbook practice motion. The guide does not establish start angle or direction.','wonder-motion','adaptation-rendering')],5,null,[ref('wonder-release')]);

const games = {
  'hogwarts-legacy': { status:'reference-roster', source:'legacy', entries:[] },
  wonderbook: { status:'partial', source:'wonder', entries:[] },
  kinect: { status:'partial', source:'kinect', entries:[] },
  'wizards-unite': { status:'launch-sample', source:'unite', entries:[] },
  'hogwarts-mystery': { status:'partial', source:'mystery', entries:[] }
};
function game(gameId, name, effect, { spoken = name, locator, source = games[gameId].source, role = 'player' } = {}) {
  const id = idOf(spoken ?? name);
  if (!spells.some(spell => spell.id === id)) row(name, spoken, effect, [ref(source,locator)]);
  games[gameId].entries.push({spellId:id, role, citations:[ref(source,locator)]});
}
const legacy = [
  ['Basic Cast','Basic magic attack.',null], ['Revelio','Reveals nearby objects and secrets.'], ['Protego'], ['Stupefy'], ['Ancient Magic','Applies a high-power attack.',null], ['Ancient Magic Throw','Throws nearby objects with magic.',null], ['Petrificus Totalus','Temporarily immobilizes a target.'], ['Alohomora','Unlocks locks.'],
  ['Arresto Momentum','Slows targets.'], ['Glacius','Freezes targets.'], ['Levioso','Lifts targets.'], ['Transformation','Transforms targets into other forms.',null],
  ['Accio'], ['Depulso','Pushes targets away.'], ['Descendo','Drives the target downward.'], ['Flipendo','Flips or knocks back a target.'],
  ['Confringo','Blasts a target at range.'], ['Diffindo','Cuts the target.'], ['Expelliarmus'], ['Bombarda','Creates an explosion.'], ['Incendio'], ['Disillusionment','Camouflages the caster.',null], ['Lumos'], ['Reparo','Repairs broken objects.'], ['Wingardium Leviosa'],
  ['Conjuring Spell','Places an object in the Room of Requirement.',null], ['Altering Spell','Changes the placed object.',null], ['Evanesco','Vanishes an object.'], ['Avada Kedavra','Kills the target in the story.'], ['Crucio','Causes intense pain in the story.'], ['Imperio','Controls the target in the story.'],
  ['Beast Feed','Feeds a beast.',null], ['Beast Petting Brush','Grooms a beast.',null], ['Nab-Sack','Collects a beast in a magical bag.',null]
];
for (const [name,effect,spoken] of legacy) game('hogwarts-legacy',name,effect,{spoken:spoken === null ? null : name, locator:name, role:spoken === null ? 'ui-action' : 'player'});
for (const [name, effect, chapter] of [
  ['Wingardium Leviosa',null,1],['Aguamenti',null,1],['Lumos',null,1],['Alohomora',null,1],
  ['Incendio',null,2],['Avis','Conjures birds.',2],['Aparecium','Reveals invisible writing.',2],['Engorgio','Enlarges the target.',2],['Reducio','Shrinks the target.',2],
  ['Defodio','Gouges earth or stone.',3],['Reparo',null,3],['Scourgify','Cleans the target.',3],['Protego',null,3],
  ['Accio',null,4],['Diffindo',null,4],['Impedimenta','Slows or stops a target.',4],['Duro','Hardens the target.',4],
  ['Expelliarmus',null,5],['Reducto','Blasts solid obstacles apart.',5],['Stupefy',null,5],['Expecto Patronum',null,5],
]) game('wonderbook',name,effect,{locator:`Chapter ${chapter}`});
for (const [name,effect,role] of [['Wingardium Leviosa'],['Expecto Patronum'],['Stupefy'],['Protego'],['Immobulus','Immobilizes the target.'],['Incendio'],['Expelliarmus'],['Levicorpus','Suspends a target by the ankle.'],['Crucio',null,'appearance'],['Avada Kedavra',null,'appearance']]) game('kinect',name,effect,{role});
for (const [name,effect] of [['Accio'],['Aguamenti'],['Alohomora'],['Arresto Momentum'],['Bombarda'],['Diffindo'],['Ebublio','Traps a target in a bubble.'],['Expecto Patronum'],['Finite','Ends an ongoing spell effect.'],['Flipendo'],['Incendio'],['Meteolojinx Recanto','Counters weather-changing magic.'],['Riddikulus','Changes a Boggart into a funny form.']]) game('wizards-unite',name,effect);
for (const [name,effect,locator,spoken] of [['Expelliarmus',null,'Y1C4'],['Incendio',null,'Y2C6'],['Depulso',null,'Y3C4'],['Confringo',null,'Y4C4'],['Stupefy',null,'Y5C9'],['Relashio','Forces a release.','Fred friendship reward'],['Obscuro','Covers the target’s eyes.','Spring 2019 event'],['Leek Jinx','Produces leeks from the target’s ears.','Spring 2019 event',null],['Bat-Bogey Hex','Turns bogeys into bat-like attackers.','Halloween 2019 event',null]]) game('hogwarts-mystery', name,effect,{locator,spoken:spoken === null ? null : name});
for (const name of ['Engorgio','Reducio','Reparo','Revelio']) game('hogwarts-mystery',name,null,{source:'mystery2',locator:'Year 2 lessons'});
game('hogwarts-mystery','Reparifarge','Reverses faulty Transfiguration.',{source:'mystery2',locator:'Year 2 lessons'});
game('hogwarts-mystery','Softening Charm','Softens a hard target.',{spoken:null,source:'mystery2',locator:'Year 2 lessons'});
for (const [name, word, effect, locator] of [
  ['Memory Charm','Obliviate','Erases memories.','Obliviate'],['Tickling Charm','Rictusempra','Tickles the target.','Rictusempra'],['Leg-Locker Curse','Locomotor Mortis','Locks the target’s legs together.','Locomotor Mortis'],['Snake Summons Spell','Serpensortia','Conjures a snake.','Serpensortia'],['Freezing Spell','Glacius','Freezes the target with cold air.','Glacius'],['Movement Charm','Locomotor','Moves a target.','Locomotor'],['Cantis','Cantis','Makes the target sing.','Cantis'],['Aberto','Aberto','Opens doors.','Aberto'],['Anapneo','Anapneo','Clears a blocked airway.','Anapneo'],['Sealing Spell',null,'Seals parchment with a touch.','sealing spell'],
]) if (!spells.some(r => r.id === idOf(word ?? name))) row(name,word,effect,[ref('list',locator)]);
add('seal','reference','Sealing spell | Harry Potter Lexicon','https://www.hp-lexicon.org/magic/sealing-spell/');
spells.find(s=>s.id==='sealing-spell').citations = [ref('seal')];
lex('sectum','Sectumsempra','sectumsempra');
lex('sectum-counter','Sectumsempra Countercurse','sectumsempra-countercurse');
lex('lock','Locking Spell','door-locking-spell');
lex('snitch','Snitch Jinx','snitch-jinx');
lex('boggart','Boggart Banishing Spell','boggart-banishing-spell');
lex('airway','Anapneo','anapneo');
add('hbp14','book','Harry Potter and the Half-Blood Prince, chapter 14: Felix Felicis','https://hp-lexicon.org/source/the-harry-potter-novels/hbp/hbp14');
add('hbp24','book','Harry Potter and the Half-Blood Prince, chapter 24: Sectumsempra');
add('film6','film','Harry Potter and the Half-Blood Prince (2009), bathroom duel and countercurse');
row('Sectumsempra','Sectumsempra','Inflicts severe cuts on a target.',[ref('sectum'),ref('hbp24'),ref('film6')]);
row('Sectumsempra countercurse',null,'Closes wounds caused by Sectumsempra.',[ref('sectum-counter'),ref('hbp24')]);
row('Vulnera Sanentur','Vulnera Sanentur','Heals wounds caused by Sectumsempra in the film.',[ref('film6','Snape treats Draco')]);
row('Locking Spell','Colloportus','Seals a door.',[ref('lock')]);
row('Snitch Jinx',null,'Marks a signatory who betrays the group.',[ref('snitch')]);
row('Oppugno','Oppugno','Directs conjured birds to attack a target.',[ref('hbp14','Hermione directs birds at Ron')]);
spells.find(s=>s.id==='riddikulus').citations.push(ref('boggart'));
spells.find(s=>s.id==='anapneo').citations.push(ref('airway','Half-Blood Prince, chapter 7'));

// Reconcile this index as a source, not as an inventory of the eight films.
const adaptationIndex = 'https://www.hp-lexicon.org/magic/spells-films-games/';
const adaptationEvidence = [];
for (const [title, anchor, medium, scene, effect] of [
  ['Alarte Ascendare', 'alarte_ascendare', 'film', 'Chamber of Secrets, Duelling Club', 'Throws the target upward.'],
  ['Arania Exumai', 'arania_exumai', 'film', 'Chamber of Secrets, Acromantula attack', 'Repels spiders.'],
  ['Arresto Momentum', 'arresto_momentum', 'film', 'Prisoner of Azkaban, Quidditch fall', 'Slows a fall.'],
  ['Ascendio', 'ascendio', 'film', 'Goblet of Fire, second task', 'Propels the caster upward.'],
  ['Avifors', 'avifors', 'game', 'Chamber of Secrets game, non-PC versions as described by the index', 'Animates bird statues.'],
  ['Bracchium Emendo', 'bracchium_emendo', 'film', 'Chamber of Secrets, Lockhart treats Harry’s broken arm', 'Attempts to heal a broken arm.'],
  ['Carpe Retractum', 'carpe_retractum', 'game', 'Prisoner of Azkaban game', 'Pulls a target or pulls the caster towards it.'],
  ['Cistem Aperio', 'cistem_aperio', 'film', 'Chamber of Secrets, Riddle’s diary memory; the index labels this as a game appearance', 'Opens the crate holding Aragog.'],
  ['Depulso', 'depulso', 'game', 'Prisoner of Azkaban game', 'Pushes levers or switches in this adaptation.'],
  ['Draconifors', 'draconifors', 'game', 'Prisoner of Azkaban game', 'Animates dragon statues.'],
  ['Everte Statum', 'everte_statum', 'film', 'Chamber of Secrets, Duelling Club', 'Throws a duelling opponent backward.'],
  ['Fera Verto', 'fera_verto', 'film', 'Chamber of Secrets, Transfiguration lesson; subtitle spelling reported as Vera Verto', 'Transfigures an animal into a goblet.'],
  ['Flipendo', 'flipendo', 'game', 'Philosopher’s Stone and Chamber of Secrets games', 'Knocks back targets and activates switches.'],
  ['Glacius', 'glacius', 'game', 'Prisoner of Azkaban game', 'Freezes targets.'],
  ['Immobulus', 'immobulus', 'film', 'Chamber of Secrets, Cornish pixies; the book does not give this incantation', 'Stops targets in place.'],
  ['Lacarnum Inflamarae', 'lacarnum_inflamarae', 'film', 'Philosopher’s Stone, Quidditch match', 'Ignites robes.'],
  ['Lapifors', 'lapifors', 'game', 'Prisoner of Azkaban game', 'Animates rabbit statues.'],
  ['Lumos Duo', 'lumos_duo', 'game', 'Prisoner of Azkaban game', 'Focuses light from the wand.'],
  ['Lumos Maxima', 'lumos_maxima', 'film', 'Prisoner of Azkaban, opening scene', 'Makes a bright light.'],
  ['Lumos Solem', 'lumos_solem', 'film', 'Philosopher’s Stone, Devil’s Snare', 'Produces a bright flash that repels Devil’s Snare.'],
  ['Oculus Reparo', 'oculus_reparo', 'film', 'Philosopher’s Stone, Hogwarts Express', 'Repairs spectacles.'],
  ['Periculum', 'periculum', 'film', 'Goblet of Fire, third task', 'Sends up distress sparks.'],
  ['Skurge', 'skurge', 'game', 'Chamber of Secrets game', 'Clears ectoplasm.'],
  ['Snufflifors', 'snufflifors', 'game', 'Prisoner of Azkaban game', 'Transfigures small books into mice.'],
  ['Spongify', 'spongify', 'game', 'Chamber of Secrets game', 'Turns an in-game pad into a springboard.'],
  ['Verdemillius', 'verdemillius', 'game', 'Philosopher’s Stone PlayStation game and Prisoner of Azkaban Game Boy game', 'Reveals platforms in one version and strikes with green lightning in another.'],
  ['Vipera Evanesca', 'vipera_evanesca', 'film', 'Chamber of Secrets, Duelling Club', 'Vanishes a snake.'],
]) {
  add(`adaptation-${idOf(title)}`, 'reference', `${title} | Harry Potter Lexicon`, `${adaptationIndex}#${anchor}`);
  const source = `adaptation-${idOf(title)}`;
  const spellId = idOf(title);
  const citation = ref(source, scene);
  const existing = spells.find(s => s.id === spellId);
  if (existing) existing.citations.push(citation);
  else row(title, title, effect, [citation]);
  adaptationEvidence.push({ anchor, medium, spellId, citation });
}
for (const anchor of ['baubillius', 'epoximise', 'evanesce', 'fumos', 'illegibilus', 'incarcifors', 'rose_growth', 'titillando', 'transmogrify', 'vermillius']) {
  adaptationEvidence.push({ anchor, medium: 'out-of-scope', reason: 'This heading cites a trading card; it does not establish an appearance in the requested media.' });
}
adaptationEvidence.push({ anchor: 'vera_verto', medium: 'alias', spellId: 'fera-verto' });
add('cistem-transcript', 'reference', 'Chamber of Secrets film transcript | Warner Bros. Wiki', 'https://warnerbros.fandom.com/wiki/Harry_Potter_and_the_Chamber_of_Secrets_(film)/Transcript');
spells.find(s => s.id === 'cistem-aperio').citations.push(ref('cistem-transcript', 'Riddle opens Hagrid’s crate in the diary memory'));

for (const [name, incantation, effect, slug, locator] of [
  ['Episkey', 'Episkey', 'Repairs an injury.', 'episkey', 'Half-Blood Prince, chapter 8'],
  ['Muffliato', 'Muffliato', 'Masks nearby conversation with a buzz.', 'muffliato', 'Half-Blood Prince, chapter 12'],
  ['Salvio Hexia', 'Salvio Hexia', 'Part of a group of campsite wards. Its individual effect is unspecified.', 'salvio-hexia', 'Deathly Hallows, chapter 14'],
  ['Fidelius Charm', null, 'Hides a secret in a Secret-Keeper.', 'fidelius-charm', 'Prisoner of Azkaban, chapter 10'],
  ['Prior Incantato', 'Prior Incantato', 'Makes a wand reveal its prior spell.', 'reverse-spell-effect', 'Goblet of Fire, chapter 9; distinct from the twin-core effect'],
  ['Deletrius', 'Deletrius', 'Dispels the image of a prior spell.', 'deletrius', 'Goblet of Fire, chapter 9'],
  ['Impervius', 'Impervius', 'Makes a target repel water.', 'impervius', 'Prisoner of Azkaban, chapter 9'],
  ['Sonorus', 'Sonorus', 'Amplifies the caster’s voice.', 'sonorus', 'Goblet of Fire, chapter 8'],
  ['Quietus', 'Quietus', 'Returns an amplified voice to normal.', 'quietus', 'Goblet of Fire, chapter 8'],
]) {
  const source = `novel-${idOf(name)}`;
  lex(source, name, slug);
  row(name, incantation, effect, [ref(source, locator)]);
}

const dataset = {
  version: 1,
  coverage: 'partial',
  motionSpace: 'normalized-xy-y-down',
  sources,
  spells: spells.sort((a, b) => a.id.localeCompare(b.id, 'en')),
  gameAppendix: games,
  reconciliation: { adaptationIndex, entries: adaptationEvidence.sort((a, b) => a.anchor.localeCompare(b.anchor, 'en')) },
};
const directory = fileURLToPath(new URL('../data/hp/', import.meta.url));
mkdirSync(directory, { recursive: true });
writeFileSync(new URL('../data/hp/spells.json', import.meta.url), JSON.stringify(dataset, null, 2) + '\n');
