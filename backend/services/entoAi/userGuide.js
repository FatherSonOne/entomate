const { version, sections, shortcuts } = require('../../content/user-guide.json');

const MAX_RESULTS = 4;
const STOP_WORDS = new Set('a an and are as be can could do does for from get how i in into is it me my of on or please should that the their this to use using want what when where which who will with would you your entomate'.split(' '));

function terms(text) {
  const normalized = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\blogos vision\b/g, 'logosvision');
  return (normalized.match(/[a-z0-9]+/g) || [])
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
    .map((word) => word.replace(/([^suia])s$/, '$1'));
}

function passage(section, topic, anchor, content) {
  const title = topic.title;
  const heading = terms(title).join(' ');
  return {
    entry: { sectionId: section.id, sectionTitle: section.title, anchor, title, content },
    heading,
    titleTerms: new Set(terms(title)),
    sectionTerms: new Set(terms(section.title)),
    contentTerms: new Set(terms(content.join(' '))),
  };
}

const index = sections.flatMap((section) => {
  const overview = [section.summary, ...(section.steps || []), ...(section.tips || [])];
  if (section.id === 'keyboard-shortcuts') {
    overview.push(...shortcuts.map(({ keys, label }) => `${keys.join(' + ')} — ${label}`));
  }
  return [
    passage(section, section, null, overview),
    ...(section.subsections || []).map((topic) => passage(section, topic, topic.id,
      [topic.description, ...topic.steps, topic.note].filter(Boolean))),
    ...(section.useCases || []).map((topic) => passage(section, topic, `q-${topic.id}`, topic.steps)),
  ];
});

const termCounts = new Map();
for (const { titleTerms, contentTerms } of index) {
  for (const word of new Set([...titleTerms, ...contentTerms])) termCounts.set(word, (termCounts.get(word) || 0) + 1);
}

function searchUserGuide(query) {
  const words = [...new Set(terms(query))].filter((word) => termCounts.has(word));
  if (!words.length) return { version, total: 0, guidePassages: [] };
  const phrase = words.join(' ');
  const weights = new Map(words.map((word) => [word, Math.log1p(index.length / termCounts.get(word))]));
  const ranked = index.map((source) => {
    let matches = 0;
    let score = 0;
    for (const word of words) {
      const weight = source.titleTerms.has(word) ? 1.5 : source.contentTerms.has(word) ? 1 : 0;
      if (weight) matches += 1;
      score += (weight || (source.sectionTerms.has(word) ? 0.2 : 0)) * weights.get(word);
    }
    if (matches && source.heading && ` ${phrase} `.includes(` ${source.heading} `)) score += 2;
    return { entry: source.entry, matches, score: score + Math.max(0, matches - 1) };
  }).filter(({ matches }) => matches > 0)
    .sort((a, b) => b.score - a.score);

  const guidePassages = ranked.slice(0, MAX_RESULTS).map(({ entry }) => entry);
  return { version, total: guidePassages.length, guidePassages };
}

function findUserGuidePassage(topic) {
  const { sectionId, anchor } = topic || {};
  const chapter = index.filter(({ entry }) => entry.sectionId === sectionId);
  return chapter.find(({ entry }) => entry.anchor === anchor)?.entry || chapter[0]?.entry || null;
}

module.exports = { searchUserGuide, findUserGuidePassage };
