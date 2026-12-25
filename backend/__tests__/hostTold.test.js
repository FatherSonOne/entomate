const hostTold = require('../services/hostTold');

const now = new Date('2026-12-25T12:00:00Z');
const key = 'abc@2026-12-28T15:00:00.000Z';

describe('hostTold', () => {
  test('marks one meeting and takes it back', () => {
    const marks = hostTold.mark({}, { eventKey: key, told: true }, now);
    expect(hostTold.toldAt(marks, { eventKey: key })).toBe(now.toISOString());
    expect(hostTold.toldAt(marks, { eventKey: 'other@2026-12-28T15:00:00.000Z' })).toBeNull();
    expect(hostTold.mark(marks, { eventKey: key, told: false }, now)).toEqual({});
  });

  test('a recurring meeting is told once for every week', () => {
    const marks = hostTold.mark({}, { eventKey: key, seriesId: 'weekly', told: true }, now);
    expect(Object.keys(marks)).toEqual(['series:weekly']);
    const nextWeek = { eventKey: 'abc2@2027-01-04T15:00:00.000Z', seriesId: 'weekly' };
    expect(hostTold.toldAt(marks, nextWeek)).toBe(now.toISOString());
    expect(hostTold.mark(marks, { ...nextWeek, told: false }, now)).toEqual({});
  });

  test('drops past meetings, old series and anything malformed', () => {
    expect(hostTold.normalize({
      'gone@2026-12-20T15:00:00.000Z': now.toISOString(),
      'series:old': '2026-01-01T00:00:00Z',
      'series:new': '2026-12-01T00:00:00Z',
      [key]: 42,
      constructor: now.toISOString(),
    }, now)).toEqual({ 'series:new': '2026-12-01T00:00:00Z' });
    expect(hostTold.normalize([], now)).toEqual({});
  });
});
