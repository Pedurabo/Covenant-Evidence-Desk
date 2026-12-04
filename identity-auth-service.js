'use strict';

const {
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual
} = require('node:crypto');
const { promisify } = require('node:util');

const scryptAsync = promisify(scrypt);

const SCRYPT = Object.freeze({
  cost: 16384,
  blockSize: 8,
  parallelism: 1,
  keyLength: 64
});

const SESSION_TOKEN_BYTES = 32;
const DEFAULT_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function hashSessionToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function validatePassword(password) {
  if (typeof password !== 'string') {
    throw new TypeError('Password must be a string.');
  }

  if (password.length < 12) {
    throw new Error('Password must contain at least 12 characters.');
  }

  if (Buffer.byteLength(password, 'utf8') > 1024) {
    throw new Error('Password exceeds the permitted length.');
  }
}

async function derivePasswordHash(password, salt) {
  return scryptAsync(password, salt, SCRYPT.keyLength, {
    N: SCRYPT.cost,
    r: SCRYPT.blockSize,
    p: SCRYPT.parallelism,
    maxmem: 64 * 1024 * 1024
  });
}

async function createPasswordCredential(password) {
  validatePassword(password);

  const salt = randomBytes(32);

  const derived = await derivePasswordHash(
    password,
    salt
  );

  return {
    password_algorithm: 'scrypt',
    password_salt: salt.toString('hex'),
    password_hash: derived.toString('hex'),
    scrypt_cost: SCRYPT.cost,
    scrypt_block_size: SCRYPT.blockSize,
    scrypt_parallelism: SCRYPT.parallelism,
    scrypt_key_length: SCRYPT.keyLength
  };
}

async function verifyPassword(password, credential) {
  if (
    typeof password !== 'string' ||
    !credential ||
    credential.password_algorithm !== 'scrypt' ||
    credential.scrypt_cost !== SCRYPT.cost ||
    credential.scrypt_block_size !== SCRYPT.blockSize ||
    credential.scrypt_parallelism !== SCRYPT.parallelism ||
    credential.scrypt_key_length !== SCRYPT.keyLength ||
    typeof credential.password_salt !== 'string' ||
    typeof credential.password_hash !== 'string' ||
    !/^[0-9a-f]{64}$/i.test(credential.password_salt) ||
    !/^[0-9a-f]{128}$/i.test(credential.password_hash)
  ) {
    return false;
  }

  if (Buffer.byteLength(password, 'utf8') > 1024) {
    return false;
  }

  const expected = Buffer.from(credential.password_hash, 'hex');
  const actual = await derivePasswordHash(
    password,
    Buffer.from(credential.password_salt, 'hex')
  );

  return expected.length === actual.length &&
    timingSafeEqual(expected, actual);
}

class IdentityAuthService {
  constructor(repository, options = {}) {
    if (!repository) {
      throw new TypeError('An identity authentication repository is required.');
    }

    this.repository = repository;
    this.clock = options.clock || (() => new Date());
    this.sessionTtlMs = options.sessionTtlMs || DEFAULT_SESSION_TTL_MS;

    if (
      !Number.isSafeInteger(this.sessionTtlMs) ||
      this.sessionTtlMs < 5 * 60 * 1000 ||
      this.sessionTtlMs > MAX_SESSION_TTL_MS
    ) {
      throw new RangeError('Session lifetime must be between 5 minutes and 30 days.');
    }
  }

  now() {
    const value = this.clock();

    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new TypeError('Authentication clock must return a valid Date.');
    }

    return value;
  }

  async setPassword(userId, password) {
    if (typeof userId !== 'string' || !userId.trim()) {
      throw new TypeError('A valid user ID is required.');
    }

    const credential = await createPasswordCredential(password);
    // Credential replacement and session revocation must commit atomically.
    await this.repository.saveCredentialAndRevokeSessions(
      userId,
      credential,
      this.now().toISOString()
    );
  }

  async authenticate(email, password) {
    if (
      typeof email !== 'string' ||
      !email.trim() ||
      typeof password !== 'string'
    ) {
      return null;
    }

    const user = await this.repository.getUserByEmail(email.trim());

    if (!user) {
      return null;
    }

    const credential = await this.repository.getCredential(user.id);

    if (!credential) {
      return null;
    }

    const valid = await verifyPassword(password, credential);

    if (!valid || user.status !== 'active') {
      return null;
    }

    return this.createSession(user.id);
  }

  async createSession(userId) {
    const createdAt = this.now();
    const expiresAt = new Date(
      createdAt.getTime() + this.sessionTtlMs
    );

    const token = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');

    await this.repository.createSession({
      id: randomUUID(),
      userId,
      tokenHash: hashSessionToken(token),
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString()
    });

    return Object.freeze({
      token,
      expiresAt: expiresAt.toISOString()
    });
  }

  async validateSession(token) {
    if (
      typeof token !== 'string' ||
      !/^[A-Za-z0-9_-]{40,60}$/.test(token)
    ) {
      return null;
    }

    const now = this.now().toISOString();
    const tokenHash = hashSessionToken(token);

    const session = await this.repository.getActiveSession(
      tokenHash,
      now
    );

    if (!session) {
      return null;
    }

    await this.repository.updateSessionLastSeen(
      session.session_id,
      now
    );

    return Object.freeze({
      id: session.user_id,
      email: session.email,
      displayName: session.display_name
    });
  }

  async revokeSession(token) {
    if (
      typeof token !== 'string' ||
      !/^[A-Za-z0-9_-]{40,60}$/.test(token)
    ) {
      return false;
    }

    return this.repository.revokeSession(
      hashSessionToken(token),
      this.now().toISOString()
    );
  }

  async revokeAllSessions(userId) {
    if (typeof userId !== 'string' || !userId.trim()) {
      throw new TypeError('A valid user ID is required.');
    }

    return this.repository.revokeUserSessions(
      userId,
      this.now().toISOString()
    );
  }
}

module.exports = {
  IdentityAuthService,
  createPasswordCredential,
  verifyPassword,
  hashSessionToken
};