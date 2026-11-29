const { buildChanges, reviewTranscript } = require('../services/recapReview');

const draftId = '0089853c-6976-4230-9127-0d077a20d787';
const source = {
  position: 2, atMs: 24_000, speaker: 'Alex', eventId: 'corrected-owner',
  text: 'Priya will send the rollout checklist on December 4, 2026.', repaired: true,
};
const meeting = { summary: 'Jordan will send the checklist on December 3.', decisions: ['Send the rollout checklist December 3.'] };
const draft = {
  id: draftId, text: 'Send the rollout checklist', owner: 'Jordan', dueDate: '2026-12-03',
  source: { id: source.eventId },
};

describe('recap review proposals', () => {
  test('builds independently cited summary, decision, and owner and deadline changes', () => {
    const changes = buildChanges(meeting, {
      summary: { text: 'Priya will send the checklist on December 4.', sourceLine: 2 },
      decisions: [{ text: 'Send the rollout checklist December 4.', sourceLine: 2, replaceDecision: 1 }],
      actions: [{ text: draft.text, owner: 'Priya', dueDate: '2026-12-04', draftId, sourceLine: 2 }],
    }, [source], [draft], []);
    expect(changes).toMatchObject([
      { kind: 'summary', status: 'pending', before: meeting.summary, source },
      { kind: 'decision', status: 'pending', before: meeting.decisions[0], decisionIndex: 0, source },
      {
        kind: 'action', status: 'pending', draftId, source,
        before: { owner: 'Jordan', dueDate: '2026-12-03' },
        after: { owner: 'Priya', dueDate: '2026-12-04' },
      },
    ]);
    expect(new Set(changes.map(change => change.id)).size).toBe(3);
  });

  test('filters unsupported citations, duplicate tasks, and mismatched draft IDs', () => {
    const proposals = {
      summary: { text: 'Unsupported', sourceLine: 99 },
      decisions: [{ text: 'Changed', sourceLine: 2, replaceDecision: 12 }],
      actions: [
        { text: 'Send the rollout checklist!', sourceLine: 2, owner: 'Priya' },
        { text: 'Another task', sourceLine: 2, draftId: 'unknown' },
        { text: 'Inspect rollout logs', sourceLine: 2, dueDate: '2026-02-31' },
      ],
    };
    const changes = buildChanges(meeting, proposals, [source], [], [{ task_description: draft.text }]);
    expect(changes).toMatchObject([{ kind: 'action', after: { text: 'Inspect rollout logs', dueDate: null } }]);
    expect(buildChanges(meeting, { ...proposals, actions: [proposals.actions[2]] },
      [source], [{ ...draft, taskId: draftId }], [])).toEqual([]);
  });

  test('keeps early repaired transcript lines and their exact positions in a long meeting', () => {
    const transcript_segments = Array.from({ length: 400 }, (_, i) => ({
      atMs: i * 100, eventId: `source-${i}`, speaker: 'Alex', text: `Line ${i}`,
    }));
    const lines = reviewTranscript({ transcript_segments, recording_job: { recapRepairPositions: [2, 201] } });
    expect(lines).toHaveLength(240);
    expect(lines.filter(line => line.repaired).map(line => [line.position, line.eventId])).toEqual([
      [2, 'source-1'], [201, 'source-200'],
    ]);
  });
});
