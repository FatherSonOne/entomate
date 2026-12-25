const { matchOptOuts } = require('../services/optOutMatch');

const call = (...names) => names.map((name, i) => ({ id: i + 1, name }));
const run = (email, people, choices) => {
  const m = matchOptOuts([email], people, choices);
  return { out: people.filter(m.isOptedOut).map((p) => p.name), unmatched: m.unmatched };
};

test.each([
  ['jane.doe@x.test', ['Jane Doe', 'Jane Smith'], ['Jane Doe']],
  ['jdoe@x.test', ['Jane Doe', 'Bo'], ['Jane Doe']],
  ['jane@x.test', ['Jane Smith', 'Bo'], ['Jane Smith']],
  ['zoe.muller@x.test', ['Zoë Müller', 'Bo'], ['Zoë Müller']],
])('%s is recognised', (email, names, out) => {
  expect(run(email, call(...names))).toEqual({ out, unmatched: [] });
});

test.each([
  ['jane@x.test', ['Jane Smith', 'Jane Doe']], // two Janes
  ['jane.doe@x.test', ['Jane S']], // only part of the name
  ['info@x.test', ['Info Desk']], // a shared inbox
  ['golddigger@x.test', ['Ann Lee']],
])('%s is never guessed', (email, names) => {
  expect(run(email, call(...names))).toEqual({ out: [], unmatched: [email] });
});

test('an email from the call wins, and the same person rejoining stays removed', () => {
  expect(run('a@x.test', [{ id: 1, name: 'Q', email: 'A@x.test' }, { id: 2, name: 'Bo', email: 'b@x.test' }])).toEqual({ out: ['Q'], unmatched: [] });
  expect(run('jane.doe@x.test', call('Jane Doe', 'Bo', 'Jane Doe')).out).toEqual(['Jane Doe', 'Jane Doe']);
});

test('nobody with that email in a call where everyone has one: they were not there', () => {
  expect(run('a@x.test', [{ id: 1, name: 'Bo', email: 'b@x.test' }])).toEqual({ out: [], unmatched: [] });
});
