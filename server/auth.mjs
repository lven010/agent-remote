import crypto from 'node:crypto';

const MAX_FAILURES = 5;
const MAX_TOKENS = 8;

export function constantTimeEqual(left, right) {
  const a = Buffer.from(String(left), 'utf8');
  const b = Buffer.from(String(right), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function generatePairingCode() {
  const value = crypto.randomInt(0, 1000000);
  return String(value).padStart(6, '0');
}

export function generateToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export class AuthStore {
  constructor(options = {}) {
    this.now = options.now ?? (() => Date.now());
    this.pairingCodeTtlMs = options.pairingCodeTtlMs ?? 10 * 60 * 1000;
    this.tokenTtlMs = options.tokenTtlMs ?? 30 * 24 * 60 * 60 * 1000;
    this.tokens = new Map();
    this.failures = 0;
    this.rotate();
  }

  rotate() {
    this.code = generatePairingCode();
    this.codeExpiresAt = this.now() + this.pairingCodeTtlMs;
    this.failures = 0;
    return { code: this.code, expiresAt: this.codeExpiresAt };
  }

  pairingState() {
    return {
      expiresAt: this.codeExpiresAt,
      expired: this.now() > this.codeExpiresAt,
      remaining: Math.max(0, MAX_FAILURES - this.failures)
    };
  }

  verifyPairing(code) {
    if (this.now() > this.codeExpiresAt) return { ok: false, reason: 'code_expired' };
    if (this.failures >= MAX_FAILURES) return { ok: false, reason: 'code_locked' };
    if (!constantTimeEqual(code ?? '', this.code)) {
      this.failures += 1;
      return { ok: false, reason: 'bad_code' };
    }
    this.failures = 0;
    return { ok: true };
  }

  issueToken(deviceLabel = '') {
    const token = generateToken();
    const issuedAt = this.now();
    const record = {
      token,
      device: String(deviceLabel).slice(0, 120),
      issuedAt,
      expiresAt: issuedAt + this.tokenTtlMs
    };
    this.tokens.set(token, record);
    this.pruneTokens();
    return record;
  }

  pruneTokens() {
    const now = this.now();
    for (const [token, record] of this.tokens) {
      if (record.expiresAt <= now) this.tokens.delete(token);
    }
    while (this.tokens.size > MAX_TOKENS) {
      let oldestToken = null;
      let oldestAt = Number.POSITIVE_INFINITY;
      for (const [token, record] of this.tokens) {
        if (record.issuedAt < oldestAt) {
          oldestAt = record.issuedAt;
          oldestToken = token;
        }
      }
      if (oldestToken === null) break;
      this.tokens.delete(oldestToken);
    }
  }

  verifyToken(token) {
    if (!token) return null;
    const record = this.tokens.get(token);
    if (!record) return null;
    if (record.expiresAt <= this.now()) {
      this.tokens.delete(token);
      return null;
    }
    return record;
  }

  revokeAll() {
    const count = this.tokens.size;
    this.tokens.clear();
    return count;
  }

  tokenCount() {
    this.pruneTokens();
    return this.tokens.size;
  }
}

export function bearerFromHeader(headerValue) {
  if (typeof headerValue !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  return match ? match[1] : null;
}
