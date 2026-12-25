import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_LAN_IPS = ['127.0.0.1', '172.16.31.52'];
const DEFAULT_DNS = ['localhost'];
const RENEW_BEFORE_MS = 30 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Collect non-internal IPv4 addresses on this machine, excluding link-local 169.254.*
 * addresses. Returns [] if network interface inspection is restricted.
 */
export function detectLanIps() {
  try {
    const interfaces = os.networkInterfaces();
    const ips = new Set();
    for (const entries of Object.values(interfaces)) {
      if (!entries) continue;
      for (const entry of entries) {
        if (entry.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.')) {
          ips.add(entry.address);
        }
      }
    }
    return [...ips].sort();
  } catch {
    return [];
  }
}

function isIpv4(value) {
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(value)) return false;
  return value.split('.').every((part) => Number(part) <= 255);
}

/**
 * Parse comma-separated extra hostnames/IPs (e.g. from LAN_HOSTS) into IPv4 and DNS SAN lists.
 */
export function parseExtraHosts(raw) {
  const ips = [];
  const dns = [];
  if (!raw) return { ips, dns };
  for (const part of String(raw).split(',')) {
    const value = part.trim();
    if (!value) continue;
    if (isIpv4(value)) ips.push(value);
    else if (/^[\d.]+$/.test(value)) continue;
    else if (/^[A-Za-z0-9.-]+$/.test(value)) dns.push(value);
  }
  return { ips, dns };
}

// --- Minimal ASN.1 DER encoder for X.509 v3 ECDSA P-256 certificates ---

function derLen(length) {
  if (length < 0x80) return Buffer.from([length]);
  const bytes = [];
  let n = length;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

const derSeq = (...items) => derTlv(0x30, items);
const derSet = (...items) => derTlv(0x31, items);
const derExplicit = (index, item) => derTlv(0xa0 | index, item);
const derUtf8 = (text) => derTlv(0x0c, Buffer.from(text, 'utf8'));
const derBoolTrue = () => Buffer.from([0x01, 0x01, 0xff]);
const derIntSmall = (n) => Buffer.from([0x02, 0x01, n]);

function derIntBytes(bytes) {
  const buf = Buffer.from(bytes);
  // Prepend 0x00 if top bit is set so ASN.1 INTEGER remains positive.
  const padded = buf[0] & 0x80 ? Buffer.concat([Buffer.from([0x00]), buf]) : buf;
  return derTlv(0x02, padded);
}

function derBitString(bytes) {
  return derTlv(0x03, Buffer.concat([Buffer.from([0x00]), bytes]));
}

function derOctetString(bytes) {
  return derTlv(0x04, bytes);
}

function derOid(oid) {
  const parts = oid.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    const encoded = [val & 0x7f];
    val >>= 7;
    while (val > 0) {
      encoded.unshift((val & 0x7f) | 0x80);
      val >>= 7;
    }
    out.push(...encoded);
  }
  return derTlv(0x06, Buffer.from(out));
}

function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const yy = String(date.getUTCFullYear()).slice(-2);
  const s =
    yy +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z';
  return derTlv(0x17, Buffer.from(s, 'ascii'));
}

function derExtension(oid, critical, valueDer) {
  const parts = [derOid(oid)];
  if (critical) parts.push(derBoolTrue());
  parts.push(derOctetString(valueDer));
  return derSeq(...parts);
}

function toPem(label, der) {
  const b64 = der.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

/**
 * Generate a self-signed X.509 v3 ECDSA P-256 certificate in PEM format.
 */
export function generateSelfSignedCert({ ips = [], dns = [], days = 365 } = {}) {
  const uniqueIps = [...new Set(ips)].sort();
  const uniqueDns = [...new Set(dns)].sort();

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });

  // RFC 5758 §3.2: ecdsa-with-SHA256 (1.2.840.10045.4.3.2) omits parameters (no NULL).
  const sigAlg = derSeq(derOid('1.2.840.10045.4.3.2'));

  const serial = crypto.randomBytes(16);
  serial[0] = (serial[0] & 0x7f) || 1;

  const commonName = derSeq(derSet(derSeq(derOid('2.5.4.3'), derUtf8('Casla-Asset Admin LAN'))));

  const now = Date.now();
  const notBefore = new Date(now - DAY_MS);
  const notAfter = new Date(now + days * DAY_MS);
  const validity = derSeq(derUtcTime(notBefore), derUtcTime(notAfter));

  const sanEntries = [
    ...uniqueDns.map((host) => derTlv(0x82, Buffer.from(host, 'ascii'))),
    ...uniqueIps.map((ip) => derTlv(0x87, Buffer.from(ip.split('.').map(Number)))),
  ];

  // KeyUsage BIT STRING: digitalSignature (bit 0) -> unused bits = 7, byte = 0x80.
  const keyUsageBits = Buffer.from([0x03, 0x02, 0x07, 0x80]);

  const extensions = derExplicit(
    3,
    derSeq(
      derExtension('2.5.29.19', true, derSeq()),
      derExtension('2.5.29.15', true, keyUsageBits),
      derExtension('2.5.29.37', false, derSeq(derOid('1.3.6.1.5.5.7.3.1'))),
      derExtension('2.5.29.17', false, derSeq(...sanEntries)),
    ),
  );

  const tbsDer = derSeq(
    derExplicit(0, derIntSmall(2)),
    derIntBytes(serial),
    sigAlg,
    commonName,
    validity,
    commonName,
    spkiDer,
    extensions,
  );

  const signature = crypto.sign('sha256', tbsDer, privateKey);
  const certDer = derSeq(tbsDer, sigAlg, derBitString(signature));
  const certPem = toPem('CERTIFICATE', certDer);

  const x509 = new crypto.X509Certificate(certPem);
  if (!x509.verify(x509.publicKey)) {
    throw new Error('Generated self-signed certificate failed self-verification');
  }

  return { key: keyPem, cert: certPem, ips: uniqueIps, dns: uniqueDns };
}

function arraysEqual(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
}

function isReusableCert(certPem, meta, ips, dns) {
  if (!meta || !arraysEqual(meta.ips, ips) || !arraysEqual(meta.dns, dns)) return false;
  try {
    const x509 = new crypto.X509Certificate(certPem);
    if (!x509.verify(x509.publicKey)) return false;
    const validTo = Date.parse(x509.validTo);
    return Number.isFinite(validTo) && validTo - Date.now() > RENEW_BEFORE_MS;
  } catch {
    return false;
  }
}

/**
 * Load cached LAN TLS key/cert from certDir, or generate and cache a fresh one if missing,
 * expiring soon, or if the SAN host/IP list changed.
 */
export function ensureLanCert({ certDir, ips, dns } = {}) {
  const extra = parseExtraHosts(process.env.LAN_HOSTS);
  const resolvedIps = [...new Set(ips ?? [...DEFAULT_LAN_IPS, ...detectLanIps(), ...extra.ips])].sort();
  const resolvedDns = [...new Set(dns ?? [...DEFAULT_DNS, ...extra.dns])].sort();

  const keyPath = path.join(certDir, 'lan-key.pem');
  const certPath = path.join(certDir, 'lan-cert.pem');
  const metaPath = path.join(certDir, 'lan-meta.json');

  if (fs.existsSync(keyPath) && fs.existsSync(certPath) && fs.existsSync(metaPath)) {
    try {
      const key = fs.readFileSync(keyPath, 'utf8');
      const cert = fs.readFileSync(certPath, 'utf8');
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (isReusableCert(cert, meta, resolvedIps, resolvedDns)) {
        return { key, cert, ips: resolvedIps, dns: resolvedDns, regenerated: false };
      }
    } catch {
      // Regenerate below when cached metadata or PEM cannot be read.
    }
  }

  fs.mkdirSync(certDir, { recursive: true });
  const generated = generateSelfSignedCert({ ips: resolvedIps, dns: resolvedDns });
  fs.writeFileSync(keyPath, generated.key, { mode: 0o600 });
  fs.writeFileSync(certPath, generated.cert);
  fs.writeFileSync(metaPath, JSON.stringify({ ips: resolvedIps, dns: resolvedDns }, null, 2));
  return { ...generated, regenerated: true };
}
