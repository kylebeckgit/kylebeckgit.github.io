// Shared browser-side Zebra 3 .h2p read/write support.
// Zero-dependency: DataView / Uint8Array only. Used by Wavetable Bridge now and
// Spline & Curve Studio (MSEGs) next.
//
// File layout:
//   text header (#AM, #cm sections, Key=Value)
//   $$$$<nbytes>
//   u-he text-compressed binary blob + checksum
//   \n\0\0

const CBMA = [0x63, 0x62, 0x4d, 0x41]; // "cbMA"
const AU_MAGIC = 'A::U';
const AU_PAYLOAD = 9328;
const AU_CHUNK = 16 + AU_PAYLOAD;
const POINT_STRIDE = 36;
const POINT_CAPACITY = 256;
const OSC_SLOTS = 16;
const MSEG_SLOTS = 8;
const OSC_CRVPOS_BYTES = OSC_SLOTS * 8;
const MSEG_CRVPOS_BYTES = MSEG_SLOTS * 8;
const MAX_SYNTH_POINTS = 128;

const TOKEN8 = 'qrstuvwxyz';
const TOKEN2 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const OSC_GEO_RE = /^(?:OGeo1|O([1-4])Geo1)$/i;
const MSEG_GEO_RE = /^(?:MGeo1|M([1-4])Geo1)$/i;

const MORPH_NAMES = [
  'Crossfade',
  'Point By Point',
  'Closest X',
  'Closest X & Y',
  'Peaks And Valleys',
];

// Factory Oscillator "-- INIT --" from Zebra 3.0.2, 4086 bytes.
const INIT_OSC_H2P_B64 = 'I0FNPVplYnJhMwojVmVycz0xCiNFbmRpYW49bGl0dGxlCiNubT00MgojbXM9bm9uZQojbXM9TW9kV2hsCiNtcz1QaXRjaFcKI21zPUN0cmxBCiNtcz1DdHJsQgojbXM9Q3RybEMKI21zPUN0cmxECiNtcz1LZXlGb2xsb3cKI21zPUdhdGUKI21zPVRyaWdnZXIKI21zPVZlbG9jaXR5CiNtcz1SZWxlYXNlCiNtcz1Ib2xkIFBlZGFsCiNtcz1QcmVzc3VyZQojbXM9Q29uc3RhbnQKI21zPVJhbmRvbQojbXM9QWx0ZXJuYXRlCiNtcz1Nb2ROb2lzZQojbXM9TEZPIDEKI21zPUxGTyAyCiNtcz1MRk8gMwojbXM9TEZPIDQKI21zPU1TRUcgMQojbXM9TVNFRyAyCiNtcz1NU0VHIDMKI21zPU1TRUcgNAojbXM9RW52ZWxvcGUgMQojbXM9RW52ZWxvcGUgMgojbXM9RW52ZWxvcGUgMwojbXM9RW52ZWxvcGUgNAojbXM9TW9kTWF0aCAxCiNtcz1Nb2RNYXRoIDIKI21zPU1vZE1hdGggMwojbXM9TW9kTWF0aCA0CiNtcz1NYXBwZXIgMQojbXM9TWFwcGVyIDIKI21zPU1hcHBlciAzCiNtcz1NYXBwZXIgNAojbXM9UGl0Y2ggMQojbXM9UGl0Y2ggMgojbXM9UGl0Y2ggMwojbXM9UGl0Y2ggNAojbnY9OQojbXY9R2F0ZQojbXY9TVNFRyAxCiNtdj1NU0VHIDIKI212PU1TRUcgMwojbXY9TVNFRyA0CiNtdj1FbnZlbG9wZSAxCiNtdj1FbnZlbG9wZSAyCiNtdj1FbnZlbG9wZSAzCiNtdj1FbnZlbG9wZSA0CiNjbT1Pc2MKUFNyYz0zOApQaXRjaD0wLjAwClBpTVNyYz0wClBpTURwdD0wLjAwClBvcz0yMC4wMApQb3NTcmM9MApQb3NEcHQ9MC4wMApWb2w9NTAuMDAKUGFuPTAuMDAKV2lkdGg9NTAuMDAKUGxvdFNyYz0xCkRvbWFpbj0wClNvdXJjZT0wClJlbmRlcj0wClJlc289MQpWb2ljZXM9MQpEZXR1bmU9MC4wMApIcm1uY3M9OApTcGVjTW9kPTAKU3BlY0Rpcz0wLjAwClNwZWNTcmM9MApTcGVjRHB0PTAuMDAKU3BlY05vcz0wLjAwClJlcFNlZWQ9MC4wMApIcm1Sbmc9MApTcGVjQ3J2PTAKU3BlY01yZj0wLjAwCkNsdXN0ZXI9MC4wMApQaHNSc3Q9MApDcnZNYXRoPTEKUGhhc09mZj0wLjAwCkRDQmxvY2s9MQojY209T0dlbzEKQ3VydmUxPTAKQ3VydmUyPTEKQ3VydmUzPTIKQ3VydmU0PTMKQ3VydmU1PTQKQ3VydmU2PTUKQ3VydmU3PTYKQ3VydmU4PTcKQ3VydmU5PTgKQ3VydmUxMD05CkN1cnZlMTE9MTAKQ3VydmUxMj0xMQpDdXJ2ZTEzPTEyCkN1cnZlMTQ9MTMKQ3VydmUxNT0xNApDdXJ2ZTE2PTE1Ckd1aWRlMT0xNgpHdWlkZTI9MTcKR3VpZGUzPTE4CkNydlBvcz0xOQojY209T3NjRlgxCkZYPTAKVmFsdWU9MC4wMApTb3VyY2U9MApEZXB0aD0wLjAwCkVtcGhzcz0wLjAwCk1vcnBoPTAuMDAKQ3VydmU9MApUcmlnZ2VyPTAKQ2VudGVyPTAuMDAKRmlsdGVyPTAKUG9sYXJ0eT0wCldyYXBpdHk9MApYZmVyPTAKT3ZlcnRuZT0wClpvb21UeXA9MApEeEluZGV4PTAKTWFwVHlwZT0wClRuZVR5cGU9MApEWERpcj0wCkJ5cGFzcz0wCiNjbT1Pc2NGWDIKRlg9MApWYWx1ZT0wLjAwClNvdXJjZT0wCkRlcHRoPTAuMDAKRW1waHNzPTAuMDAKTW9ycGg9MC4wMApDdXJ2ZT0wClRyaWdnZXI9MApDZW50ZXI9MC4wMApGaWx0ZXI9MApQb2xhcnR5PTAKV3JhcGl0eT0wClhmZXI9MApPdmVydG5lPTAKWm9vbVR5cD0wCkR4SW5kZXg9MApNYXBUeXBlPTAKVG5lVHlwZT0wCkRYRGlyPTAKQnlwYXNzPTAKCgoKLy8gU2VjdGlvbiBmb3IgdWdseSBjb21wcmVzc2VkIGJpbmFyeSBEYXRhCi8vIERPTidUIFRPVUNIIFRISVMKCiQkJCQxNzc2ODAKP2FhYWFhYWRwOmFhYWFpYWRwOmtsa2tra2RvOmFiYWFhYWFhOmhhY2VhYWFhOmFlYWFhYWFhOmdkZ2NlbmViOgplYmRrZGtmZjpjZWFhYWFhYTphYWFiYWFhYTphYTpkcDpkbzphYzprazpjazpjYTpjbzpoYTphYjpobjprbDpwCnA6YmU6aGw6a2U6ZG46YWQ6Z2Y6aGY6bW46ZGQ6bW06ZWQ6aGM6aGchd3VBM3J4dHVBM3lBN3Z6QTNhaGdpQUIKVVcxUVYyQmNuaWlvbENjbmlpb2xDQTd0cXJiaWxrZWFCYmpsa2VhQmlia2lsY0NLa2lsY0NBOUpBcUEzZWxuaQpjbUJlbm5pY21CaWJqY2lhQ2lhamNpYUNBOURBcmFoZ2lBQm9ob25wb0NvaG9ucG9DczFPTkhDUElLQkRBUkE5CjA3MlhUWVpTR2RiZGdBMjN2cTFBMjdNM3d1QTNyeHR1QTN5QTdhZkEyekEzbGlubXBvUUxFRkJrZ0VGQnMxckEKM3RBM2dqY2VnYUJxMXMxT05IQ1BJS0JBMUpBcWdqY2VnYUJMRUZCTEVGQnMxQTlEQXFsaW5tcG9RTEVGQkxFRgpCa2hFMUNzQTlSQXJsaW5tcG9RTEVGQmtnRUZCczFyQTNEQWFlQTkwMzZYVFlaU0dkY0EyNHZBMWlhQ0ExZWFCCkExOURBNk0zd3VBM3J4dHVBM3lBN3Z6QTNxVVcxUVYyQnMxQTd0QTFpYUNyTEVGQkxFRkJrbUUxQ2tvRTFDQTkKSkEyZWFCQTNFMUZCTEVGQmtwRTFDc0E5REFycWttRUZCTEVGQnMxT05IQ1BJS0JEQVJBOTA3MlhUWVpTR2RiZApnQTIzdkEzNU0zd3VBM3J4dHVBM3lBM3R2ekEzZ2pjZWdhQnExa21FMUNrb0UxQ0E3dHBlZmtsYmRqZ2pjZWdhCkJMRUZCTEVGQnMxQTlKQXBlZmtsYmRqbGlubXBvUUxFRkJMRUZCa2lFMUNraUUxQ0E5REFybGlubXBvUUUxRkIKRTFGQnMxQTdEQVJBOTEwNHZBMzVNM3d1QTNyeHR1QTN5QTdhZkEyekEzcWVhaWRIQnFpYXBqa2NDcU9OSENQSQpLQnRBMWlhQ3JpYXBqY2NCcnBrYW1sa0NBMTNKQTJpYUNyaWRwamNjQnJwa2FtbGtDQTEzREEyZWFCQTNpZHBqCmNjQnJwaWFtbGtDQTEzUkFycWVhaWRIQnFpYXBqa2NDcU9OSENQSUtCREFhZUE5MDcyamtqamJqQkEyM0RBNk0KM3d1QTNyeHR1QTN5QTN0YWdBMnpBM2xla2NiYkNMRUZCTEVGQmVpaWJqYkNnZW9oaWpDQTd0cXJnZ2JjYW1CbApwR2JjQnMxQTlKQXExTEVGQkxFRkJnaW1hbmlDa2ZnblVDQTlEQTJHQkExZWFCaWVpb2RoQmZmZmhkbEJzMUE5ClJBMkdCQTNxcmthRGlhQ0FrZ2hiQ0E5YWVBckExZWFCQWVwZGxCcGFma0NCczFBN0RBYWZBOTAzMnZBMWlhQ0EKMzFNM3d1QTNyeHR1QTN5QTdSQTJ6QTdVVzFRVjJCcTFBN3RVVzFDcnEzT05IQ1BJS0JBMUpBckEzcTFzMXJBMwpEQURBOTEwOFhUWVpTR2RoQTI0dkEzNU0zd3VBM3J4dHVBM3lBN1JBMnpBN1VXMVFWMkJxMUE3dG9wb28xQ3JxCjNPTkhDUElLQkExSkFyQTNxMXMxckEzREFEQTkxMDhYVFlaU0dkaUEyNHZBMzVNM3d1QTNyeHR1QTN5QTdSQTIKekE3VVcxUVYyQnExQTd0aWppaWFpQnJxM09OSENQSUtCQTFKQXJBM3ExczFyQTNEQURBOTEwOFhUWVpTR2RqQQoyNHZBMzVNM3d1QTNyeHR1QTN5QTdSQTJ6QTdVVzFRVjJCcTFBN3Rqa2pqYmpCcnEzT05IQ1BJS0JBMUpBckEzCnExczFyQTNEQURBOTEwOFhUWVpTR2RiZGFBMjN2QTM1TTN3dUEzcnh0dUEzeUE3UkEyekE3VVcxUVYyQnExQTcKdExFRkJycTNPTkhDUElLQkExSkFyQTNxMXMxckEzREFEQTkxMDhYVFlaU0dkYjFBMjN2QTM1TTN3dUEzcnh0dQpBM3lBN1JBMnpBN1VXMVFWMkJxMUE3dGxtbGxkbEJycTNPTkhDUElLQkExSkFyQTNxMXMxckEzREFEQTkxMDhYClRZWlNHZGJkY0EyM3ZBMzVNM3d1QTNyeHR1QTN5QTdSQTJ6QTdVVzFRVjJCcTFBN3RVV2VtQnJxM09OSENQSUsKQkExSkFyQTNxMXMxckEzREFEQTkxMDhYVFlaU0dkYlZBMjN2QTM1TTN3dUEzcnh0dUEzeUE3UkEyekE3VVcxUQpWMkJxMUE3dG5vbm5mbkJycTNPTkhDUElLQkExSkFyQTNxMXMxckEzREFEQTkxMDhYVFlaU0dkYmRlQTIzdkEzCjVNM3d1QTNyeHR1QTN5QTdSQTJ6QTdVVzFRVjJCcTFBN3RvcG9vZ29CcnEzT05IQ1BJS0JBMUpBckEzcTFzMXIKQTNEQURBOTEwOFhUWVpTR2RiZGZBMjN2QTM1TTN3dUEzcnh0dUEzeUE3REEyekE3VVcxUVYyQnExQTd0cjFxMQpzMU9OSENQSUtCREFKQTkxNDRYVFlaU0dkYmRnQTIzdkEzNU0zd3VBM3J4dHVBM3lBN0RBMnpBM3JxM09OSENQCklLQmNiQTJyQTNxMXMxckEzREFKQTkxNDRlaFRnamdlU0dkYkEyNHZBMzVNM3d1QTNyeHR1QTN5QTdEQTJ6QTMKcnEzT05IQ1BJS0JjYkEyckEzcTFzMXJBM0RBSkE5MTQ0ZWhUZ2pnZVNHZGNBMjR2QTM1TTN3dUEzcnh0dUEzeQpBN0RBMnpBM3JxM09OSENQSUtCY2JBMnJBM3ExczFyQTNEQUpBOTE0NGVoVGdqZ2VTR1ZBMjR2QTM1TTN3aWFBCjZyQTFrYWViUkE0a2FlY3RBMUdlY3RBMW1pZWN0QTFJZWN0QTN0QTFtYWVhQTVvYWVhQTZlYkE1YmFlYkE1R2UKYkE1ZGFlYkE1ZWFlYkE1ZmFlYkE1Z2FlYkE1SWViQTM9MTkxMjcyCgAA';

function fail(message) {
  throw new Error(message);
}

function asBytes(input) {
  if (!input) return new Uint8Array(0);
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (typeof input === 'string') return latin1ToBytes(input);
  fail('Expected binary .h2p data.');
}

function latin1ToBytes(text) {
  const raw = String(text || '');
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i) & 0xff;
  return out;
}

function bytesToLatin1(bytes) {
  const src = asBytes(bytes);
  let out = '';
  const step = 0x2000;
  for (let i = 0; i < src.length; i += step) {
    const slice = src.subarray(i, Math.min(src.length, i + step));
    out += String.fromCharCode.apply(null, slice);
  }
  return out;
}

function decodeBase64(b64) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function findMarker(bytes, marker) {
  const m0 = marker.charCodeAt(0);
  const m1 = marker.charCodeAt(1);
  const m2 = marker.charCodeAt(2);
  const m3 = marker.charCodeAt(3);
  for (let i = 0; i <= bytes.length - 4; i += 1) {
    if (bytes[i] === m0 && bytes[i + 1] === m1 && bytes[i + 2] === m2 && bytes[i + 3] === m3) return i;
  }
  return -1;
}

function isDigit(code) {
  return code >= 48 && code <= 57;
}

function checksumOf(text) {
  let sum = 0;
  for (let i = 0; i < text.length; i += 1) sum += text.charCodeAt(i);
  return sum;
}

function nibbleChar(n) {
  return String.fromCharCode(97 + (n & 15));
}

function bytesToNibbles(bytes) {
  let h = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const x = bytes[i];
    h += nibbleChar(x >> 4) + nibbleChar(x & 15);
  }
  return h;
}

function nibblesToBytes(h, nbytes) {
  if (h.length !== nbytes * 2) {
    fail(`Decoded nibble stream length ${h.length / 2} does not match declared size ${nbytes}.`);
  }
  const out = new Uint8Array(nbytes);
  for (let i = 0; i < nbytes; i += 1) {
    const a = h.charCodeAt(i * 2) - 97;
    const b = h.charCodeAt(i * 2 + 1) - 97;
    if (a < 0 || a > 15 || b < 0 || b > 15) fail('Compressed .h2p blob contains an invalid nibble.');
    out[i] = (a << 4) | b;
  }
  return out;
}

function buildDictionaries(words) {
  const w8 = words.filter((w) => w.length === 8);
  const w2 = words.filter((w) => w.length === 2);
  const decodeMap = Object.create(null);
  const t8 = Object.create(null);
  const t2 = Object.create(null);
  for (let i = 0; i < w8.length && i < TOKEN8.length; i += 1) {
    decodeMap[TOKEN8[i]] = w8[i];
    t8[w8[i]] = TOKEN8[i];
  }
  for (let i = 0; i < w2.length && i < TOKEN2.length; i += 1) {
    decodeMap[TOKEN2[i]] = w2[i];
    t2[w2[i]] = TOKEN2[i];
  }
  return { decodeMap, t8, t2, t8has: new Set(Object.keys(t8)) };
}

function decodeCompressedBody(encoded) {
  if (!encoded.startsWith('?')) fail('Compressed .h2p blob is missing the dictionary header.');
  const bang = encoded.indexOf('!');
  if (bang < 1) fail('Compressed .h2p blob is missing the dictionary terminator.');
  const words = encoded.slice(1, bang).split(':');
  const data = encoded.slice(bang + 1);
  const { decodeMap } = buildDictionaries(words);
  let h = '';
  let prev = '';
  let j = 0;
  while (j < data.length) {
    const c = data[j];
    if (c >= '0' && c <= '9') {
      let k = j;
      while (k < data.length && data[k] >= '0' && data[k] <= '9') k += 1;
      const count = parseInt(data.slice(j, k), 10);
      if (!prev) fail('Compressed .h2p blob has a repeat count before any token.');
      h += prev.repeat(count);
      j = k;
      continue;
    }
    if (decodeMap[c]) {
      prev = decodeMap[c];
      h += prev;
      j += 1;
      continue;
    }
    prev = data.slice(j, j + 2);
    if (prev.length < 2) fail('Compressed .h2p blob ended inside a nibble pair.');
    h += prev;
    j += 2;
  }
  return { words, h };
}

function encodeCompressedBody(bytes, words) {
  const h = bytesToNibbles(bytes);
  const { t8, t2, t8has } = buildDictionaries(words);
  let encoded = '';
  let i = 0;
  while (i < h.length) {
    let u;
    let tok;
    if (i % 8 === 0 && t8[h.slice(i, i + 8)]) {
      u = h.slice(i, i + 8);
      tok = t8[u];
    } else {
      u = h.slice(i, i + 2);
      tok = t2[u] ?? u;
    }
    let r = 0;
    i += u.length;
    while (
      i < h.length
      && h.slice(i, i + u.length) === u
      && !(u.length === 2 && i % 8 === 0 && t8has.has(h.slice(i, i + 8)))
    ) {
      r += 1;
      i += u.length;
    }
    encoded += tok + (r ? String(r) : '');
  }
  const s = `?${words.join(':')}!${encoded}`;
  const ck = checksumOf(s);
  const full = `${s}=${ck}`;
  const lines = [];
  for (let n = 0; n < full.length; n += 64) lines.push(full.slice(n, n + 64));
  if (s.length % 64 === 0) lines.push('');
  return {
    words,
    section: `$$$$${bytes.length}\n${lines.join('\n')}\n\x00\x00`,
    checksum: ck,
    stream: s,
  };
}

function parseBlobSection(bytes) {
  const marker = findMarker(bytes, '$$$$');
  if (marker < 0) fail('This file is not a Zebra 3 .h2p preset with a compressed data section.');
  const headerBytes = bytes.subarray(0, marker);
  let p = marker + 4;
  let num = '';
  while (p < bytes.length && isDigit(bytes[p])) {
    num += String.fromCharCode(bytes[p]);
    p += 1;
  }
  if (!num) fail('Compressed .h2p section is missing its byte count.');
  const nbytes = Number(num);
  let rest = '';
  for (let i = p; i < bytes.length; i += 1) {
    const c = bytes[i];
    if (c === 0 || c === 9 || c === 10 || c === 13 || c === 32) continue;
    rest += String.fromCharCode(c);
  }
  const eq = rest.lastIndexOf('=');
  if (eq < 1) fail('Compressed .h2p section is missing its checksum.');
  const encoded = rest.slice(0, eq);
  const declared = Number(rest.slice(eq + 1));
  if (!Number.isFinite(declared)) fail('Compressed .h2p checksum is not a number.');
  const actual = checksumOf(encoded);
  if (declared !== actual) {
    fail(`Compressed .h2p checksum mismatch (file ${declared}, computed ${actual}).`);
  }
  const { words, h } = decodeCompressedBody(encoded);
  const blob = nibblesToBytes(h, nbytes);
  return {
    headerBytes,
    headerText: bytesToLatin1(headerBytes),
    nbytes,
    words,
    blob,
    checksum: declared,
    encoded,
  };
}

function isCbma(bytes, offset) {
  return offset + 4 <= bytes.length
    && bytes[offset] === CBMA[0]
    && bytes[offset + 1] === CBMA[1]
    && bytes[offset + 2] === CBMA[2]
    && bytes[offset + 3] === CBMA[3];
}

function parseChunks(blob) {
  const chunks = [];
  let offset = 0;
  while (offset + 16 <= blob.length && isCbma(blob, offset)) {
    const view = new DataView(blob.buffer, blob.byteOffset + offset, 16);
    const payloadSize = view.getUint32(4, true);
    const end = offset + 16 + payloadSize;
    if (end > blob.length) fail('A cbMA chunk extends past the end of the .h2p blob.');
    chunks.push({
      index: chunks.length,
      offset,
      payloadSize,
      header: blob.subarray(offset, offset + 16),
      payload: blob.subarray(offset + 16, end),
    });
    offset = end;
  }
  return { chunks, trailing: blob.subarray(offset) };
}

function parseHeaderSections(headerText) {
  const sections = [];
  let current = { name: '', pairs: Object.create(null), lines: [] };
  const lines = String(headerText || '').split('\n');
  for (const line of lines) {
    const cm = line.match(/^[ \t]*#cm\s*=\s*([^\s\r]+)/i);
    if (cm) {
      if (current.name || current.lines.length) sections.push(current);
      current = { name: cm[1], pairs: Object.create(null), lines: [line] };
      continue;
    }
    current.lines.push(line);
    const kv = line.match(/^([A-Za-z][A-Za-z0-9]*)\s*=\s*(.*)$/);
    if (kv) current.pairs[kv[1]] = kv[2].replace(/\r$/, '');
  }
  if (current.name || current.lines.length) sections.push(current);
  return sections;
}

function geoKind(name) {
  const label = String(name || '');
  if (OSC_GEO_RE.test(label)) return 'osc';
  if (MSEG_GEO_RE.test(label)) return 'mseg';
  return null;
}

function geoSlotCount(name) {
  return geoKind(name) === 'mseg' ? MSEG_SLOTS : OSC_SLOTS;
}

function friendlyGeoName(name) {
  const label = String(name || '');
  const oscN = label.match(/^O([1-4])Geo1$/i);
  if (oscN) return `Osc ${oscN[1]}`;
  if (/^OGeo1$/i.test(label)) return 'Oscillator';
  const msegN = label.match(/^M([1-4])Geo1$/i);
  if (msegN) return `MSEG ${msegN[1]}`;
  if (/^MGeo1$/i.test(label)) return 'MSEG';
  return label || 'Curve set';
}

function chunkIndexOf(section, key) {
  const raw = section?.pairs?.[key];
  if (raw == null || raw === '') return -1;
  const n = Number(raw);
  return Number.isInteger(n) ? n : -1;
}

function readAsciiName(bytes) {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end -= 1;
  return bytesToLatin1(bytes.subarray(0, end));
}

function writeAsciiName(target, offset, name) {
  const raw = String(name || '').slice(0, 32);
  for (let i = 0; i < 32; i += 1) target[offset + i] = i < raw.length ? raw.charCodeAt(i) & 0xff : 0;
}

export function parseAuCurve(payload) {
  const bytes = asBytes(payload);
  if (bytes.length < AU_PAYLOAD) fail('Curve chunk is shorter than the A::U payload.');
  if (bytesToLatin1(bytes.subarray(0, 4)) !== AU_MAGIC) fail('Curve chunk is missing the A::U header.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const npoints = view.getUint32(28, true);
  if (npoints < 2 || npoints > POINT_CAPACITY) fail(`Curve point count ${npoints} is out of range.`);
  const points = [];
  for (let i = 0; i < npoints; i += 1) {
    const o = 36 + i * POINT_STRIDE;
    points.push({
      x: view.getFloat32(o, true),
      y: view.getFloat32(o + 4, true),
      inX: view.getFloat32(o + 8, true),
      inY: view.getFloat32(o + 12, true),
      outX: view.getFloat32(o + 16, true),
      outY: view.getFloat32(o + 20, true),
      meta0: view.getFloat32(o + 24, true),
      meta1: view.getFloat32(o + 28, true),
      flags: view.getUint16(o + 32, true),
      pointIndex: view.getUint16(o + 34, true),
    });
  }
  const tail = bytes.subarray(36 + POINT_CAPACITY * POINT_STRIDE);
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  return {
    version: view.getUint32(4, true),
    size: view.getUint32(8, true),
    recordSize: view.getUint32(16, true),
    flag: view.getUint32(24, true),
    npoints,
    capacity: view.getUint32(32, true),
    points,
    name: readAsciiName(tail.subarray(0, 32)),
    morphType: tailView.getUint32(32, true),
    easeIn: tailView.getFloat32(36, true),
    easeOut: tailView.getFloat32(40, true),
    tail: tail.slice(),
    payload: bytes.slice(0, AU_PAYLOAD),
  };
}

export function writeAuCurve(curve, templatePayload = null) {
  let src;
  if (templatePayload) {
    const raw = asBytes(templatePayload);
    src = new Uint8Array(AU_PAYLOAD);
    src.set(raw.subarray(0, Math.min(raw.length, AU_PAYLOAD)));
  } else {
    src = new Uint8Array(AU_PAYLOAD);
  }
  const out = src;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const points = curve.points || [];
  const npoints = Math.max(2, Math.min(POINT_CAPACITY, points.length));
  out[0] = 0x41; out[1] = 0x3a; out[2] = 0x3a; out[3] = 0x55;
  view.setUint32(4, 1, true);
  view.setUint32(8, AU_PAYLOAD, true);
  view.setUint32(12, 0, true);
  view.setUint32(16, POINT_STRIDE, true);
  view.setUint32(20, 0, true);
  view.setUint32(24, curve.flag == null ? 0 : curve.flag >>> 0, true);
  view.setUint32(28, npoints, true);
  view.setUint32(32, POINT_CAPACITY, true);
  for (let i = 0; i < POINT_CAPACITY; i += 1) {
    const o = 36 + i * POINT_STRIDE;
    if (i >= npoints) {
      out.fill(0, o, o + POINT_STRIDE);
      continue;
    }
    const p = points[i];
    view.setFloat32(o, p.x, true);
    view.setFloat32(o + 4, p.y, true);
    view.setFloat32(o + 8, p.inX, true);
    view.setFloat32(o + 12, p.inY, true);
    view.setFloat32(o + 16, p.outX, true);
    view.setFloat32(o + 20, p.outY, true);
    view.setFloat32(o + 24, p.meta0 || 0, true);
    view.setFloat32(o + 28, p.meta1 || 0, true);
    const flags = p.flags != null ? p.flags : (i === 0 ? 1 : (i === npoints - 1 ? 2 : 0));
    view.setUint16(o + 32, flags, true);
    view.setUint16(o + 34, p.pointIndex != null ? p.pointIndex : i, true);
  }
  const tailOff = 36 + POINT_CAPACITY * POINT_STRIDE;
  if (!templatePayload) {
    out.fill(0, tailOff, AU_PAYLOAD);
    view.setUint32(AU_PAYLOAD - 4, 0xffffffff, true);
  }
  writeAsciiName(out, tailOff, curve.name || 'Curve 1');
  view.setUint32(tailOff + 32, curve.morphType == null ? 4 : curve.morphType >>> 0, true);
  view.setFloat32(tailOff + 36, curve.easeIn == null ? 0 : curve.easeIn, true);
  view.setFloat32(tailOff + 40, curve.easeOut == null ? 0 : curve.easeOut, true);
  return out;
}

export function parseCrvPos(payload, slotCount) {
  const bytes = asBytes(payload);
  const slotsN = slotCount || Math.floor(bytes.length / 8);
  if (bytes.length < slotsN * 8) fail('CrvPos chunk is shorter than the expected slot table.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const slots = [];
  for (let i = 0; i < slotsN; i += 1) {
    slots.push({
      index: i,
      position: view.getFloat32(i * 8, true),
      state: view.getUint32(i * 8 + 4, true),
    });
  }
  return slots;
}

export function writeCrvPos(slots) {
  const out = new Uint8Array(slots.length * 8);
  const view = new DataView(out.buffer);
  for (let i = 0; i < slots.length; i += 1) {
    view.setFloat32(i * 8, slots[i].position, true);
    view.setUint32(i * 8 + 4, slots[i].state >>> 0, true);
  }
  return out;
}

export function activeCrvPosSlots(slots) {
  return (slots || [])
    .filter((s) => s.state === 1 || s.state === 3)
    .slice()
    .sort((a, b) => a.position - b.position || a.index - b.index);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

export function auCurveToSegments(curve, { kind = 'osc' } = {}) {
  const points = curve?.points || [];
  if (points.length < 2) return [];
  const scaleX = kind === 'mseg' ? 100 : 100;
  const segments = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const x0 = a.x * scaleX;
    const y0 = (1 - a.y) * 100;
    const x1 = b.x * scaleX;
    const y1 = (1 - b.y) * 100;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const outX = clamp01(a.outX);
    const inX = clamp01(b.inX);
    segments.push({
      x0,
      y0,
      cx1: x0 + outX * dx,
      cy1: y0 + a.outY * dy,
      cx2: x0 + inX * dx,
      cy2: y0 + b.inY * dy,
      x1,
      y1,
    });
  }
  return segments;
}

function sampleFrame(frame, phase) {
  const n = frame.length;
  if (n < 2) return frame[0] || 0;
  const x = Math.max(0, Math.min(1, phase)) * (n - 1);
  const i0 = Math.floor(x);
  const i1 = Math.min(n - 1, i0 + 1);
  const t = x - i0;
  return frame[i0] * (1 - t) + frame[i1] * t;
}

export function waveformToAuCurve(frame, {
  name = 'Curve 1',
  morphType = 4,
  easeIn = 0,
  easeOut = 0,
  maxPoints = MAX_SYNTH_POINTS,
  templatePayload = null,
} = {}) {
  const samples = frame || [];
  const n = Math.max(2, Math.min(MAX_SYNTH_POINTS, Math.round(maxPoints) || MAX_SYNTH_POINTS));
  const points = [];
  for (let i = 0; i < n; i += 1) {
    const x = n === 1 ? 0 : i / (n - 1);
    const y = clamp01((sampleFrame(samples, x) + 1) / 2);
    points.push({
      x,
      y,
      inX: 2 / 3,
      inY: 2 / 3,
      outX: 1 / 3,
      outY: 1 / 3,
      meta0: 0,
      meta1: 0,
      flags: i === 0 ? 1 : (i === n - 1 ? 2 : 0),
      pointIndex: i,
    });
  }
  return writeAuCurve({
    flag: 0,
    points,
    name,
    morphType,
    easeIn,
    easeOut,
  }, templatePayload);
}

function morphName(id) {
  return MORPH_NAMES[id] || 'Peaks And Valleys';
}

function cloneDoc(doc) {
  return parseH2p(encodeH2p(doc));
}

export function looksLikeH2p(input) {
  const bytes = asBytes(input);
  if (bytes.length < 8) return false;
  const text = bytesToLatin1(bytes.subarray(0, Math.min(bytes.length, 256)));
  return /#AM\s*=/.test(text) || findMarker(bytes, '$$$$') >= 0;
}

export function looksLikeBinaryH2p(input) {
  const bytes = asBytes(input);
  return findMarker(bytes, '$$$$') >= 0 && looksLikeH2p(bytes);
}

export function parseH2p(input, { verifyChecksum = true } = {}) {
  const bytes = asBytes(input);
  if (!bytes.length) fail('That .h2p file is empty.');
  const parsed = parseBlobSection(bytes);
  if (!verifyChecksum) {
    // parseBlobSection already verifies; option kept for callers that want the same path.
  }
  const { chunks, trailing } = parseChunks(parsed.blob);
  const sections = parseHeaderSections(parsed.headerText);
  return {
    bytes: bytes.slice(),
    headerBytes: parsed.headerBytes.slice(),
    headerText: parsed.headerText,
    words: parsed.words.slice(),
    blob: parsed.blob.slice(),
    chunks,
    trailing: trailing.slice(),
    sections,
    nbytes: parsed.nbytes,
    checksum: parsed.checksum,
  };
}

export function encodeH2p(doc) {
  if (!doc?.headerBytes || !doc?.blob || !doc?.words) fail('Nothing to encode as .h2p.');
  const header = asBytes(doc.headerBytes);
  const blob = asBytes(doc.blob);
  const packed = encodeCompressedBody(blob, doc.words);
  const section = latin1ToBytes(packed.section);
  const out = new Uint8Array(header.length + section.length);
  out.set(header, 0);
  out.set(section, header.length);
  return out;
}

export function roundTripH2p(input) {
  return encodeH2p(parseH2p(input));
}

function refreshDocBlob(doc) {
  const parsed = parseChunks(doc.blob);
  doc.chunks = parsed.chunks;
  doc.trailing = parsed.trailing;
  doc.nbytes = doc.blob.length;
  doc.bytes = encodeH2p(doc);
  return doc;
}

function replaceChunkPayload(doc, chunkIndex, payload) {
  const chunk = doc.chunks[chunkIndex];
  if (!chunk) fail(`Chunk ${chunkIndex} is missing from this .h2p.`);
  const next = asBytes(payload);
  if (next.length !== chunk.payloadSize) {
    fail(`Chunk ${chunkIndex} payload size changed (${chunk.payloadSize} to ${next.length}).`);
  }
  const blob = doc.blob.slice();
  blob.set(next, chunk.offset + 16);
  doc.blob = blob;
  return refreshDocBlob(doc);
}

export function listCurveSets(doc) {
  const sets = [];
  for (const section of doc.sections || []) {
    const kind = geoKind(section.name);
    if (!kind) continue;
    const slotCount = geoSlotCount(section.name);
    const curveKeys = [];
    for (let i = 1; i <= slotCount; i += 1) {
      const idx = chunkIndexOf(section, `Curve${i}`);
      if (idx >= 0) curveKeys.push({ slot: i, chunkIndex: idx });
    }
    const crvPosIndex = chunkIndexOf(section, 'CrvPos');
    if (crvPosIndex < 0 || !doc.chunks[crvPosIndex]) continue;
    const slots = parseCrvPos(doc.chunks[crvPosIndex].payload, slotCount);
    const active = activeCrvPosSlots(slots);
    const curves = active.map((slot, orderIndex) => {
      const map = curveKeys.find((c) => c.slot === slot.index + 1);
      const chunkIndex = map ? map.chunkIndex : slot.index;
      const chunk = doc.chunks[chunkIndex];
      const curve = chunk ? parseAuCurve(chunk.payload) : null;
      return {
        orderIndex,
        slotIndex: slot.index,
        position: slot.position,
        state: slot.state,
        chunkIndex,
        curve,
        segments: curve ? auCurveToSegments(curve, { kind }) : [],
        morphType: curve ? morphName(curve.morphType) : 'Peaks And Valleys',
        name: curve?.name || `Curve ${slot.index + 1}`,
      };
    });
    sets.push({
      label: section.name,
      name: friendlyGeoName(section.name),
      kind,
      slotCount,
      crvPosIndex,
      slots,
      curves,
      guides: [1, 2, 3].map((n) => chunkIndexOf(section, `Guide${n}`)).filter((n) => n >= 0),
    });
  }
  return sets;
}

export function reorderCurveSet(doc, sectionName, order) {
  const sets = listCurveSets(doc);
  const set = sets.find((s) => s.label === sectionName) || sets[0];
  if (!set) fail('This .h2p has no oscillator or MSEG curve set to reorder.');
  const active = activeCrvPosSlots(set.slots);
  if (!Array.isArray(order) || order.length !== active.length) {
    fail('Curve order does not match the active curve count.');
  }
  const positions = active.map((s) => s.position);
  const selected = active.find((s) => s.state === 3) || active[0];
  const nextSlots = set.slots.map((s) => ({ ...s }));
  for (let i = 0; i < order.length; i += 1) {
    const src = active[order[i]];
    if (!src) fail('Curve order refers to a missing slot.');
    nextSlots[src.index].position = positions[i];
    nextSlots[src.index].state = src.index === selected.index ? 3 : 1;
  }
  const sorted = activeCrvPosSlots(nextSlots);
  for (let i = 0; i < order.length; i += 1) {
    if (sorted[i].index !== active[order[i]].index) {
      fail('Reordered CrvPos positions did not map to the requested curve order.');
    }
  }
  replaceChunkPayload(doc, set.crvPosIndex, writeCrvPos(nextSlots));
  return doc;
}

export function curveSetNativeRecords(set) {
  return (set?.curves || []).map((c) => ({
    text: '',
    format: 'uhe',
    segments: c.segments,
    morphType: c.morphType,
    section: set.label,
    kind: set.kind,
    h2p: true,
    slotIndex: c.slotIndex,
    chunkIndex: c.chunkIndex,
    name: c.name,
  }));
}

function pickKeyframes(frames, count, activeFrameIndex = 0) {
  const total = frames.length;
  const k = Math.max(1, Math.min(OSC_SLOTS, Math.min(total, Math.round(count) || 1)));
  const out = [];
  for (let i = 0; i < k; i += 1) {
    const frameIndex = k === 1
      ? Math.max(0, Math.min(total - 1, Math.round(activeFrameIndex) || 0))
      : Math.round((i / (k - 1)) * (total - 1));
    out.push(frames[frameIndex]);
  }
  return out;
}

function evenPositions(count) {
  if (count <= 1) return [0];
  return Array.from({ length: count }, (_, i) => (i / (count - 1)) * 100);
}

export function initOscTemplateBytes() {
  return decodeBase64(INIT_OSC_H2P_B64);
}

export function buildOscH2pFromFrames(frames, { keyframeCount = 4, maxPoints = MAX_SYNTH_POINTS, activeFrameIndex = 0 } = {}) {
  if (!frames?.length) fail('No wavetable frames to write as a Zebra 3 Osc .h2p.');
  const doc = parseH2p(initOscTemplateBytes());
  const set = listCurveSets(doc).find((s) => s.kind === 'osc');
  if (!set) fail('The INIT Osc template is missing OGeo1.');
  const keys = pickKeyframes(frames, keyframeCount, activeFrameIndex);
  const positions = evenPositions(keys.length);
  const section = doc.sections.find((s) => s.name === set.label);
  for (let i = 0; i < keys.length; i += 1) {
    const chunkIndex = chunkIndexOf(section, `Curve${i + 1}`);
    const template = doc.chunks[chunkIndex]?.payload;
    const payload = waveformToAuCurve(keys[i], {
      name: `Curve ${i + 1}`,
      morphType: 4,
      easeIn: 0,
      easeOut: 0,
      maxPoints,
      templatePayload: template,
    });
    replaceChunkPayload(doc, chunkIndex, payload);
  }
  const slots = [];
  for (let i = 0; i < OSC_SLOTS; i += 1) {
    if (i < keys.length) {
      slots.push({ index: i, position: positions[i], state: i === 0 ? 3 : 1 });
    } else {
      slots.push({ index: i, position: i, state: 0 });
    }
  }
  replaceChunkPayload(doc, set.crvPosIndex, writeCrvPos(slots));
  return encodeH2p(doc);
}

export function exportReorderedH2p(input, sectionName, order) {
  const doc = parseH2p(input);
  const identity = Array.isArray(order) && order.every((v, i) => v === i);
  if (!identity) reorderCurveSet(doc, sectionName, order);
  return identity ? asBytes(input).slice() : encodeH2p(doc);
}

export function h2pKind(doc) {
  const names = (doc.sections || []).map((s) => s.name);
  if (names.some((n) => /^O[1-4]Geo1$/i.test(n))) return 'full-patch';
  if (names.some((n) => /^OGeo1$/i.test(n))) return 'osc-preset';
  if (names.some((n) => MSEG_GEO_RE.test(n))) return 'mseg-preset';
  return 'preset';
}

export function h2pExportHelp(kind) {
  if (kind === 'full-patch') {
    return "Drag onto Zebra 3's Data Display (top preset bar) to load all curves in one step.";
  }
  if (kind === 'osc-preset' || kind === 'generated-osc') {
    return 'Drop into Modules/Oscillator/User/ and load from the Osc preset menu.';
  }
  if (kind === 'mseg-preset') {
    return 'Drop into Modules/MSEG/User/ and load from the MSEG preset menu.';
  }
  return '';
}

export {
  AU_PAYLOAD,
  AU_CHUNK,
  OSC_SLOTS,
  MSEG_SLOTS,
  OSC_CRVPOS_BYTES,
  MSEG_CRVPOS_BYTES,
  MAX_SYNTH_POINTS,
  INIT_OSC_H2P_B64,
  cloneDoc as cloneH2p,
};
