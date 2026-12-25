const { applyCheck, summaryRules } = require('../meetingHeld');

const minutes = { summary: 'We agreed to ship.', keyPoints: ['a'], decisions: ['Ship'], topics: ['t'], nextSteps: ['n'], sections: [{ title: 's', items: ['i'] }] };

test('only a clear answer means no meeting', () => {
  for (const recordingOf of [undefined, null, '', 'unsure', 'meeting', 'personal_conversation', 'presentation_or_dictation']) {
    expect(applyCheck({ ...minutes, recordingOf })).toMatchObject({ ...minutes, meetingHeld: true });
  }
  for (const recordingOf of ['waiting_or_background', ' Media_or_test ']) {
    expect(applyCheck({ ...minutes, recordingOf })).toMatchObject({ meetingHeld: false, decisions: [], keyPoints: [], nextSteps: [], sections: [] });
  }
});

test('the summary says that no meeting took place, once', () => {
  const recordingOf = 'media_or_test';
  expect(applyCheck({ recordingOf, summary: 'A TV was on.' }).summary).toBe('No meeting took place. A TV was on.');
  expect(applyCheck({ recordingOf, summary: 'No meeting took place; a TV was on.' }).summary).toBe('No meeting took place; a TV was on.');
  expect(applyCheck({ recordingOf }).summary).toBe('No meeting took place.');
});

test('a person saying it was a meeting wins over the model', () => {
  expect(applyCheck({ ...minutes, recordingOf: 'waiting_or_background' }, { confirmed: true })).toMatchObject({ ...minutes, meetingHeld: true });
  expect(summaryRules({ confirmed: true })).not.toContain('recordingOf');
  expect(summaryRules()).toContain('"recordingOf"');
});
