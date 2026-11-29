const { searchUserGuide } = require('../services/entoAi/userGuide');
const { version } = require('../content/user-guide.json');

describe('Ask Entomate guide search', () => {
  test.each([
    ['calendar bot auto join', 'upcoming', 'up-autojoin'],
    ['save a private clip', 'recording-playback', 'recap-clips'],
    ['export the meeting recap as Word', 'meeting-details', 'md-share'],
    ['check possible speaker echo', 'meetings', 'mtg-mic-check'],
    ['keyboard shortcuts', 'keyboard-shortcuts', null],
  ])('finds the documented instructions for %s', (query, sectionId, anchor) => {
    const result = searchUserGuide(query);
    expect(result.version).toBe(version);
    expect(result.guidePassages[0]).toMatchObject({ sectionId, anchor });
    expect(result.guidePassages[0].content.length).toBeGreaterThan(0);
    expect(result.total).toBeLessThanOrEqual(4);
  });

  test('finds Appearance from logo terms and workspace instructions from invite terms', () => {
    expect(searchUserGuide('Where do I change my loading screen logo?').guidePassages)
      .toContainEqual(expect.objectContaining({ sectionId: 'settings', anchor: 'set-appearance' }));
    expect(searchUserGuide('invite a teammate').guidePassages)
      .toContainEqual(expect.objectContaining({ sectionId: 'organizations' }));
  });

  test.each(['How do I?', 'infinite polygon rendering'])('returns no guide evidence for %s', (query) => {
    expect(searchUserGuide(query)).toEqual({ version, total: 0, guidePassages: [] });
  });
});
