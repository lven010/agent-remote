import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthStore, bearerFromHeader, constantTimeEqual } from '../server/auth.mjs';

function fixedClock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms) => {
      now += ms;
    }
  };
}

test('pairing code is six digits', () => {
  const auth = new AuthStore();
  assert.match(auth.code, /^\d{6}$/);
});

test('correct code pairs successfully', () => {
  const auth = new AuthStore();
  const verdict = auth.verifyPairing(auth.code);
  assert.equal(verdict.ok, true);
});

test('wrong code fails and locks after five attempts', () => {
  const auth = new AuthStore();
  const wrong = auth.code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) {
    assert.equal(auth.verifyPairing(wrong).ok, false);
  }
  assert.equal(auth.verifyPairing(auth.code).reason, 'code_locked');
});

test('expired pairing code is rejected', () => {
  const clock = fixedClock();
  const auth = new AuthStore({ now: clock.now, pairingCodeTtlMs: 1000 });
  clock.advance(2000);
  assert.equal(auth.verifyPairing(auth.code).reason, 'code_expired');
});

test('rotate invalidates the old code', () => {
  const auth = new AuthStore();
  const oldCode = auth.code;
  const { code } = auth.rotate();
  if (code !== oldCode) {
    assert.equal(auth.verifyPairing(oldCode).ok, false);
  }
  assert.equal(auth.verifyPairing(code).ok, true);
});

test('token expires according to ttl', () => {
  const clock = fixedClock();
  const auth = new AuthStore({ now: clock.now, tokenTtlMs: 5000 });
  const record = auth.issueToken('phone');
  assert.ok(auth.verifyToken(record.token));
  clock.advance(6000);
  assert.equal(auth.verifyToken(record.token), null);
});

test('token store keeps at most eight entries', () => {
  const clock = fixedClock();
  const auth = new AuthStore({ now: clock.now, tokenTtlMs: 10 * 60 * 1000 });
  const tokens = [];
  for (let i = 0; i < 12; i += 1) {
    clock.advance(10);
    tokens.push(auth.issueToken(`device-${i}`).token);
  }
  assert.equal(auth.tokens.size, 8);
  assert.equal(auth.verifyToken(tokens[0]), null);
  assert.ok(auth.verifyToken(tokens[tokens.length - 1]));
});

test('bearer parser handles header variants', () => {
  assert.equal(bearerFromHeader('Bearer abc'), 'abc');
  assert.equal(bearerFromHeader('bearer   xyz  '), 'xyz');
  assert.equal(bearerFromHeader('Basic abc'), null);
  assert.equal(bearerFromHeader(undefined), null);
});

test('constant time compare rejects different lengths', () => {
  assert.equal(constantTimeEqual('123456', '123456'), true);
  assert.equal(constantTimeEqual('123456', '12345'), false);
  assert.equal(constantTimeEqual('123456', '654321'), false);
});
