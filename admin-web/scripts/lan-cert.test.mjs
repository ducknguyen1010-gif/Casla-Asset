import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensureLanCert, generateSelfSignedCert, parseExtraHosts } from './lan-cert.mjs';

describe('lan-cert', () => {
  it('creates a verifiable X.509 v3 cert with SANs and completes a TLS handshake', async () => {
    const { key, cert } = generateSelfSignedCert({
      ips: ['127.0.0.1', '172.16.31.52'],
      dns: ['localhost'],
    });

    const x509 = new crypto.X509Certificate(cert);
    expect(x509.verify(x509.publicKey)).toBe(true);
    expect(x509.subjectAltName).toContain('DNS:localhost');
    expect(x509.subjectAltName).toContain('IP Address:127.0.0.1');
    expect(x509.subjectAltName).toContain('IP Address:172.16.31.52');

    const server = https.createServer({ key, cert }, (_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('expected TCP address');
      const result = await new Promise((resolve, reject) => {
        const req = https.get({ host: '127.0.0.1', port: address.port, rejectUnauthorized: false }, (res) => {
          const peerCert = res.socket.getPeerCertificate();
          let body = '';
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => resolve({ statusCode: res.statusCode, body, subjectaltname: peerCert.subjectaltname }));
        });
        req.on('error', reject);
      });
      expect(result.statusCode).toBe(200);
      expect(result.body).toBe('ok');
      expect(result.subjectaltname).toContain('IP Address:172.16.31.52');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('caches certificates and regenerates when the SAN list changes', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'casla-lan-cert-'));
    try {
      const first = ensureLanCert({ certDir: tempDir, ips: ['127.0.0.1', '172.16.31.52'], dns: ['localhost'] });
      expect(first.regenerated).toBe(true);

      const second = ensureLanCert({ certDir: tempDir, ips: ['127.0.0.1', '172.16.31.52'], dns: ['localhost'] });
      expect(second.regenerated).toBe(false);
      expect(second.cert).toBe(first.cert);
      expect(second.key).toBe(first.key);

      const third = ensureLanCert({
        certDir: tempDir,
        ips: ['127.0.0.1', '172.16.31.52', '100.78.96.62'],
        dns: ['localhost'],
      });
      expect(third.regenerated).toBe(true);
      expect(third.cert).not.toBe(first.cert);
      const x509 = new crypto.X509Certificate(third.cert);
      expect(x509.subjectAltName).toContain('IP Address:100.78.96.62');
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('splits IPv4 addresses and DNS names and rejects invalid IPv4 octets', () => {
    expect(parseExtraHosts('10.0.0.5, admin.local , 999.0.0.1, ')).toEqual({
      ips: ['10.0.0.5'],
      dns: ['admin.local'],
    });
  });
});
