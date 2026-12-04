import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const bendingDir = new URL('../data/bending/', import.meta.url);
export const load = (file) => JSON.parse(readFileSync(new URL(file, bendingDir), 'utf8'));
const titles = {
  atla: 'Avatar: The Last Airbender (animated)', korra: 'The Legend of Korra', netflix: 'Avatar: The Last Airbender (Netflix)',
  havens: 'Avatar: Seven Havens', 'film-2010': 'The Last Airbender (2010 film)', 'film-aang': 'Avatar Aang: The Last Airbender (2026 film)',
};
const elements = ['water', 'earth', 'fire', 'air', 'energy'];
export const episodeCounts = { atla: [20, 20, 21], korra: [12, 14, 13, 13], netflix: [8, 7], havens: [13] };

export function episodeTable(moves) {
  const indexed = new Set(moves.flatMap(({ appearances }) => appearances
    .filter(({ status, season }) => status === 'source-supported' && season !== null)
    .map(({ series, season, episode }) => `${series}:${season}:${episode}`)));
  const rows = Object.entries(episodeCounts).flatMap(([series, seasons]) => seasons.map((count, index) => {
    const season = index + 1;
    const missing = Array.from({ length: count }, (_, i) => i + 1)
      .filter((episode) => !indexed.has(`${series}:${season}:${episode}`));
    return `| ${titles[series]} | ${season} | ${count - missing.length} / ${count} | ${missing.join(', ') || 'None'} |`;
  }));
  return ['| Work | Season | Indexed / released | Episodes without a supported row |', '| --- | ---: | ---: | --- |', ...rows].join('\n');
}

export function coverageTable(moves) {
  const counts = Object.fromEntries(Object.keys(titles).map((series) => [series, Object.fromEntries(elements.map((element) => [element, { ids: new Set(), scenes: 0 }]))]));
  for (const { id, element, appearances } of moves) {
    for (const { series, status } of appearances) {
      if (status !== 'source-supported') continue;
      const cell = counts[series][element];
      cell.ids.add(id);
      cell.scenes++;
    }
  }
  return [
    '| Work | Water | Earth | Fire | Air | Energy |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...Object.entries(titles).map(([series, title]) => `| ${title} | ${elements.map((element) => {
      const { ids, scenes } = counts[series][element];
      return `${ids.size} / ${scenes}`;
    }).join(' | ')} |`),
  ].join('\n');
}

export const coverageReport = (moves) => `${coverageTable(moves)}\n\n${episodeTable(moves)}`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const table = coverageReport(load('moves.json'));
  if (process.argv.includes('--write')) {
    const file = new URL('RESEARCH.md', bendingDir);
    const doc = readFileSync(file, 'utf8');
    const section = /(?<=<!-- coverage:start -->\n)[\s\S]*?(?=<!-- coverage:end -->)/;
    if (!section.test(doc)) throw new Error('Missing coverage markers');
    writeFileSync(file, doc.replace(section, () => `${table}\n`));
  } else {
    console.log(table);
  }
}
