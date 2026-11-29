const { createHash } = require('node:crypto');
const { proposeRepairs, cleanedExcerpt, repairCitationRevisions } = require('../services/transcriptRepair');

describe('native room transcript repair', () => {
  test('keeps overlapping turns distinct and leaves lines outside the selection alone', () => {
    const old = [
      { atMs: 8000, endMs: 10_000, eventId: 'host', speaker: 'Host', text: 'Deploy the gray build' },
      { atMs: 8000, endMs: 10_500, eventId: 'guest', speaker: 'Guest', text: 'I will check the back up' },
      { atMs: 18_000, endMs: 20_000, eventId: 'return', speaker: 'Speaker 2', text: 'I rejoined the room' },
      { atMs: 21_000, endMs: 22_000, eventId: 'outside', speaker: 'Host', text: 'Good by' },
    ];
    const heard = [
      { atMs: 8000, endMs: 10_200, speaker: 'Guest', text: 'I will check the backup' },
      { atMs: 8000, endMs: 10_000, speaker: 'Host', text: 'Deploy the green build' },
      { atMs: 18_100, endMs: 19_800, speaker: 'Guest', text: 'I rejoined the room' },
      { atMs: 21_000, endMs: 22_000, speaker: 'Host', text: 'Goodbye' },
    ];
    const fixes = proposeRepairs(old, heard, 7000, 20_000);
    expect(fixes.map(fix => [fix.expected.eventId, fix.speaker, fix.text])).toEqual([
      ['host', 'Host', 'Deploy the green build'],
      ['guest', 'Guest', 'I will check the backup'],
      ['return', 'Guest', 'I rejoined the room'],
    ]);
    expect(fixes.map(fix => fix.position)).toEqual([1, 2, 3]);
  });

  test('keeps prior search citations for in-place text corrections and expires them when lines move', () => {
    const line = { atMs: 540, endMs: 901, eventId: 'x', text: 'old', speaker: 'Host' };
    const signature = createHash('sha256').update(JSON.stringify([[540, 901, 'x']])).digest('hex');
    const job = { transcriptRepairCitations: { signature, revisions: ['previous-revision'] } };
    expect(repairCitationRevisions(job, [{ ...line, text: 'corrected', speaker: 'Guest' }])).toEqual(['previous-revision']);
    expect(repairCitationRevisions(job, [{ ...line, atMs: 600 }])).toEqual([]);
    expect(repairCitationRevisions(job, [])).toEqual([]);
  });

  test('matches a finalized live caption to speech ending shortly before its timestamp', () => {
    const line = { atMs: 7000, eventId: 'caption', speaker: 'Guest', text: 'I can do the back up' };
    const heard = [{ atMs: 4100, endMs: 6200, speaker: 'Guest', text: 'I can do the backup' }];
    expect(proposeRepairs([line], heard, 4000, 8000)).toMatchObject([
      { position: 1, expected: { atMs: 7000, eventId: 'caption' }, text: 'I can do the backup' },
    ]);
  });

  test('subtracts the delayed reference from the target excerpt and preserves its own speech', () => {
    const decoded = new Map([
      ['p1', new Float32Array(8000).fill(0.5)],
      ['p2', new Float32Array(8000).fill(0.325)],
    ]);
    const edits = [{ source: 'p1', target: 'p2', startMs: 200, endMs: 800, delaySamples: 80, gain: 0.5 }];
    const target = cleanedExcerpt('p2', decoded, edits, 0, 300, 900);
    expect(target[0]).toBeCloseTo(0.1);
    expect(target.at(-1)).toBeCloseTo(0.325);
    expect(decoded.get('p2')[2400]).toBeCloseTo(0.325);
    expect(cleanedExcerpt('p1', decoded, edits, 0, 300, 900)[0]).toBeCloseTo(0.5);
  });
});
