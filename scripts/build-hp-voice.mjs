import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtempSync } from 'node:fs';
import { spells } from '../src/hp/spells.js';
import { features, pcmWav } from '../src/hp/voice.js';

const work = mkdtempSync(join(tmpdir(), 'spell-voice-'));
const wasm = process.env.ESPEAK_MODULE ? (await import(process.env.ESPEAK_MODULE)).default : null;
const replayOnly = process.env.HP_SYNTHETIC_DIR;
const out = replayOnly ? pathToFileURL(resolve(replayOnly) + '/') : new URL('../test/fixtures/hp/', import.meta.url);
mkdirSync(out, { recursive: true });
const prompt = {
  lumos: 'loo moss', nox: 'knocks', 'wingardium-leviosa': 'wing guard ee um lev ee oh sah',
  accio: 'ack ee oh', expelliarmus: 'ex pell ee arm us', stupefy: 'stupefy', protego: 'pro tay go',
  incendio: 'in sen dee oh', aguamenti: 'ah gwah men tee', 'expecto-patronum': 'ex peck toe puh troh num'
};

// eSpeak NG only: the synthetic output is not an Apple voice or held-out human speech.
async function synth(text, variant) {
  const raw = join(work, 'raw.wav'), wav = join(work, '16k.wav');
  const args = ['-v', variant, '-s', '155', '-w'];
  if (wasm) {
    const instance = await wasm({ arguments: [...args, 'raw.wav', text] });
    writeFileSync(raw, instance.FS.readFile('raw.wav'));
  } else execFileSync(process.env.ESPEAK_NG || 'espeak-ng', [...args, raw, text]);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', raw, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
  return new Uint8Array(readFileSync(wav));
}

const bank = [];
for (const { id, cue } of replayOnly ? [] : spells) {
  const variants = [];
  for (const v of ['en-us', 'en-gb', 'en-us+f2', 'en-us+f4']) variants.push(features(pcmWav((await synth(prompt[id], v)).buffer)).vectors.map((row) => row.map((x) => +x.toFixed(4))));
  bank.push({ id, cue, variants });
}
if (!replayOnly) writeFileSync(new URL('../src/hp/voice-bank.json', import.meta.url), JSON.stringify(bank) + '\n');
for (const [id, text] of Object.entries(replayOnly ? prompt : { lumos: prompt.lumos, nox: prompt.nox, wingardium: prompt['wingardium-leviosa'],
  'missing-syllables': 'wing guard sah', 'background-speech': 'take a chair and put it over there' })) {
  writeFileSync(new URL(`${id}.wav`, out), await synth(text, 'en-us+f3'));
}
