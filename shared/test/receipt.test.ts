import { createHmac, createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hmacSha256Hex, sha256, signReceipt, toHex, utf8, verifyReceipt, RECEIPT_TTL_MS, type ReceiptFields } from '../src/index.ts';

describe('receipts', () => {
  it('sha256 and hmac match node crypto', () => {
    for (const s of ['', 'abc', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(64), 'corgi 🐶 wars ✓', 'q'.repeat(1000)]) {
      expect(toHex(sha256(utf8(s)))).toBe(createHash('sha256').update(s).digest('hex'));
      expect(hmacSha256Hex('k3y', s)).toBe(createHmac('sha256', 'k3y').update(s).digest('hex'));
    }
    const long = 'L'.repeat(100);
    expect(hmacSha256Hex(long, 'm')).toBe(createHmac('sha256', long).update('m').digest('hex'));
  });

  it('binds owner, asset, stats and expiry', () => {
    const f: ReceiptFields = { kind: 'weapon', owner: 'ab'.repeat(32), glbUrl: '/api/forge/assets/0123456789abcdef01234567.glb', generator: 'kit', payload: '{"damage":30}' };
    const now = 1_700_000_000_000;
    const r = signReceipt('secret', f, now + 60_000);
    expect(verifyReceipt('secret', r, f, now)).toBe('ok');
    expect(verifyReceipt('other', r, f, now)).toBe('bad_signature');
    expect(verifyReceipt('secret', r, { ...f, payload: '{"damage":95}' }, now)).toBe('bad_signature');
    expect(verifyReceipt('secret', r, { ...f, owner: 'cd'.repeat(32) }, now)).toBe('bad_signature');
    expect(verifyReceipt('secret', r, f, now + 120_000)).toBe('expired');
    expect(verifyReceipt('secret', signReceipt('secret', f, now + RECEIPT_TTL_MS * 4), f, now)).toBe('expired');
    expect(verifyReceipt('secret', 'v1.x.y', f, now)).toBe('malformed');
  });
});
