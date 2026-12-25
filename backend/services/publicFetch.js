/**
 * fetch() for addresses a user typed into an automation: public internet only.
 *
 * Without this, an automation could read services on the server's own network
 * (localhost, the cloud metadata address, private ranges). The address is
 * checked where the connection is made (the DNS lookup), so a name that changes
 * its answer between a check and the request cannot slip through, and every
 * redirect is checked again.
 */

'use strict';

const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');

const MAX_REDIRECTS = 5;
const MAX_BYTES = 10 * 1024 * 1024;

const blocked = new net.BlockList();
for (const [base, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(base, bits, 'ipv4');
// Global IPv6 is 2000::/3; everything outside it is local, mapped or reserved.
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
// These carry an IPv4 address inside (6to4, Teredo), or are documentation only.
for (const [base, bits] of [['2002::', 16], ['2001::', 32], ['2001:db8::', 32]]) blocked.addSubnet(base, bits, 'ipv6');

function isPublicAddress(ip) {
  const family = net.isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) return globalV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
  return false;
}

const refused = () => Object.assign(new Error('Automations can only call public web addresses.'), { code: 'ADDRESS_NOT_PUBLIC' });

function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) return callback(refused());
    return options.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family);
  });
}

function requestOnce(url, { method, headers, body, signal }) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // An address typed as an address never reaches the DNS lookup.
  if (net.isIP(host) && !isPublicAddress(host)) return Promise.reject(refused());
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(url, { method, headers, signal, lookup: publicLookup }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) { req.destroy(new Error('The response is too large (over 10 MB).')); return; }
        chunks.push(chunk);
      });
      res.on('error', reject);
      res.on('end', () => {
        const out = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) out.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
        const noBody = [204, 205, 304].includes(res.statusCode);
        resolve(new Response(noBody ? null : Buffer.concat(chunks), {
          status: res.statusCode, statusText: res.statusMessage, headers: out,
        }));
      });
    });
    req.on('error', reject);
    if (body !== undefined && body !== null) req.write(body);
    req.end();
  });
}

/**
 * @param {string} address
 * @param {{ method?: string, headers?: Record<string, string>, body?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<Response>}
 */
async function fetchPublic(address, { method = 'GET', headers = {}, body, signal } = {}) {
  let url = new URL(address);
  // Bodies are read as sent, so ask for no compression.
  let opts = { method, headers: { ...headers, 'Accept-Encoding': 'identity' }, body, signal };
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!['http:', 'https:'].includes(url.protocol)) throw refused();
    const res = await requestOnce(url, opts);
    const location = [301, 302, 303, 307, 308].includes(res.status) ? res.headers.get('location') : null;
    if (!location) return res;
    const next = new URL(location, url);
    // Same rules as fetch(): credentials stay with the site they were meant for.
    if (next.origin !== url.origin) {
      const kept = Object.entries(opts.headers).filter(([k]) => !/^(authorization|cookie|proxy-authorization|x-api-key)$/i.test(k));
      opts = { ...opts, headers: Object.fromEntries(kept) };
    }
    if (res.status === 303 || ([301, 302].includes(res.status) && opts.method === 'POST')) {
      const kept = Object.entries(opts.headers).filter(([k]) => !/^content-/i.test(k));
      opts = { ...opts, method: opts.method === 'HEAD' ? 'HEAD' : 'GET', body: undefined, headers: Object.fromEntries(kept) };
    }
    url = next;
  }
  throw new Error('Too many redirects.');
}

module.exports = { fetchPublic, isPublicAddress };
