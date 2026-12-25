const { applyCheck, summaryRules } = require('../meetingHeld');

const minutes = { summary: 'We agreed to ship.', keyPoints: ['a'], decisions: ['Ship'], topics: ['t'], nextSteps: ['n'], sections: [{ title: 's', items: ['i'] }] };

test('only an explicit false means no meeting', () => {
  for (const answer of [undefined, null, true, 'true', '', 'unsure', 0]) {
    expect(applyCheck({ ...minutes, meetingHeld: answer })).toEqual({ ...minutes, meetingHeld: true });
  }
  for (const answer of [false, 'false', ' False ']) {
    expect(applyCheck({ ...minutes, meetingHeld: answer })).toMatchObject({ meetingHeld: false, decisions: [], keyPoints: [], nextSteps: [], sections: [] });
  }
});

test('the summary says that no meeting took place, once', () => {
  expect(applyCheck({ meetingHeld: false, summary: 'A TV was on.' }).summary).toBe('No meeting took place. A TV was on.');
  expect(applyCheck({ meetingHeld: false, summary: 'No meeting took place; a TV was on.' }).summary).toBe('No meeting took place; a TV was on.');
  expect(applyCheck({ meetingHeld: false }).summary).toBe('No meeting took place.');
});

test('a person saying it was a meeting wins over the model', () => {
  expect(applyCheck({ ...minutes, meetingHeld: false }, { confirmed: true })).toEqual({ ...minutes, meetingHeld: true });
  expect(summaryRules({ confirmed: true })).not.toContain('meetingHeld');
  expect(summaryRules()).toContain('"meetingHeld"');
});
