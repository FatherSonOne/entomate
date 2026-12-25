const http = require('http');
const { fetchPublic, isPublicAddress } = require('../services/publicFetch');

test.each(['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1', '2002:7f00:1::', 'nonsense'])(
  '%s is not public', (ip) => expect(isPublicAddress(ip)).toBe(false));
test.each(['8.8.8.8', '172.32.0.1', '2606:4700::1111'])('%s is public', (ip) => expect(isPublicAddress(ip)).toBe(true));

test('refuses this machine by address, by name and in odd spellings, before connecting', async () => {
  const hit = jest.fn((req, res) => res.end('secret'));
  const server = http.createServer(hit);
  await new Promise((r) => { server.listen(0, r); });
  const { port } = server.address();
  try {
    for (const host of ['127.0.0.1', 'localhost', '2130706433', '0x7f.1', '[::1]', '[::ffff:127.0.0.1]']) {
      await expect(fetchPublic(`http://${host}:${port}/`)).rejects.toThrow('public web addresses');
    }
    await expect(fetchPublic('file:///etc/passwd')).rejects.toThrow('public web addresses');
    expect(hit).not.toHaveBeenCalled();
  } finally { server.close(); }
});
