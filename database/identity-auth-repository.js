'use strict';

const assert = require('node:assert/strict');
const { withTransaction } = require('./sqlite-transaction');

class IdentityAuthRepository {
  constructor({ driver, database }) {
    assert.ok(
      driver === 'sqlite' || driver === 'postgres',
      'Identity repository requires sqlite or postgres.'
    );
    assert.ok(database, 'A database connection is required.');

    this.driver = driver;
    this.database = database;
  }

  async getUserByEmail(email) {
    const sql = `
      SELECT id, email, display_name, status
      FROM users
      WHERE lower(email) = lower(${this.driver === 'sqlite' ? '?' : '$1'})
      LIMIT 1
    `;

    if (this.driver === 'sqlite') {
      return this.database.prepare(sql).get(email) || null;
    }

    const result = await this.database.query(sql, [email]);
    return result.rows[0] || null;
  }

  async getCredential(userId) {
    const placeholder = this.driver === 'sqlite' ? '?' : '$1';

    const sql = `
      SELECT user_id, password_algorithm, password_salt,
             password_hash, scrypt_cost, scrypt_block_size,
             scrypt_parallelism, scrypt_key_length
      FROM user_credentials
      WHERE user_id = ${placeholder}
      LIMIT 1
    `;

    if (this.driver === 'sqlite') {
      return this.database.prepare(sql).get(userId) || null;
    }

    const result = await this.database.query(sql, [userId]);
    return result.rows[0] || null;
  }

  async saveCredential(userId, credential) {
    const values = [
      userId,
      credential.password_algorithm,
      credential.password_salt,
      credential.password_hash,
      credential.scrypt_cost,
      credential.scrypt_block_size,
      credential.scrypt_parallelism,
      credential.scrypt_key_length
    ];

    const placeholders = this.driver === 'sqlite'
      ? '?, ?, ?, ?, ?, ?, ?, ?'
      : '$1, $2, $3, $4, $5, $6, $7, $8';

    const sql = `
      INSERT INTO user_credentials (
        user_id, password_algorithm, password_salt, password_hash,
        scrypt_cost, scrypt_block_size, scrypt_parallelism,
        scrypt_key_length
      )
      VALUES (${placeholders})
      ON CONFLICT(user_id) DO UPDATE SET
        password_algorithm = excluded.password_algorithm,
        password_salt = excluded.password_salt,
        password_hash = excluded.password_hash,
        scrypt_cost = excluded.scrypt_cost,
        scrypt_block_size = excluded.scrypt_block_size,
        scrypt_parallelism = excluded.scrypt_parallelism,
        scrypt_key_length = excluded.scrypt_key_length,
        updated_at = ${this.driver === 'sqlite'
          ? "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"
          : 'CURRENT_TIMESTAMP'},
        password_changed_at = ${this.driver === 'sqlite'
          ? "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"
          : 'CURRENT_TIMESTAMP'}
    `;

    if (this.driver === 'sqlite') {
      this.database.prepare(sql).run(...values);
      return;
    }

    await this.database.query(sql, values);
  }


  async saveCredentialAndRevokeSessions(userId, credential, revokedAt) {
    const values = [
      userId,
      credential.password_algorithm,
      credential.password_salt,
      credential.password_hash,
      credential.scrypt_cost,
      credential.scrypt_block_size,
      credential.scrypt_parallelism,
      credential.scrypt_key_length
    ];

    const placeholders = this.driver === 'sqlite'
      ? '?, ?, ?, ?, ?, ?, ?, ?'
      : '$1, $2, $3, $4, $5, $6, $7, $8';

    const credentialSql = `
      INSERT INTO user_credentials (
        user_id, password_algorithm, password_salt, password_hash,
        scrypt_cost, scrypt_block_size, scrypt_parallelism,
        scrypt_key_length
      )
      VALUES (${placeholders})
      ON CONFLICT(user_id) DO UPDATE SET
        password_algorithm = excluded.password_algorithm,
        password_salt = excluded.password_salt,
        password_hash = excluded.password_hash,
        scrypt_cost = excluded.scrypt_cost,
        scrypt_block_size = excluded.scrypt_block_size,
        scrypt_parallelism = excluded.scrypt_parallelism,
        scrypt_key_length = excluded.scrypt_key_length,
        updated_at = ${this.driver === 'sqlite'
          ? "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"
          : 'CURRENT_TIMESTAMP'},
        password_changed_at = ${this.driver === 'sqlite'
          ? "(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"
          : 'CURRENT_TIMESTAMP'}
    `;

    const revokeSql = this.driver === 'sqlite'
      ? `UPDATE user_sessions
         SET revoked_at = ?
         WHERE user_id = ? AND revoked_at IS NULL`
      : `UPDATE user_sessions
         SET revoked_at = $1
         WHERE user_id = $2 AND revoked_at IS NULL`;

    if (this.driver === 'sqlite') {
      return withTransaction(this.database, database => {
        database.prepare(credentialSql).run(...values);
        return database.prepare(revokeSql).run(
          revokedAt,
          userId
        ).changes;
      });
    }

    return this.database.withTransaction(async client => {
      await client.query(credentialSql, values);

      const result = await client.query(
        revokeSql,
        [revokedAt, userId]
      );

      return result.rowCount;
    });
  }
  async createSession(session) {
    const placeholders = this.driver === 'sqlite'
      ? '?, ?, ?, ?, ?'
      : '$1, $2, $3, $4, $5';

    const sql = `
      INSERT INTO user_sessions (
        id, user_id, token_hash, created_at, expires_at
      )
      VALUES (${placeholders})
    `;

    const values = [
      session.id,
      session.userId,
      session.tokenHash,
      session.createdAt,
      session.expiresAt
    ];

    if (this.driver === 'sqlite') {
      this.database.prepare(sql).run(...values);
      return;
    }

    await this.database.query(sql, values);
  }

  async getActiveSession(tokenHash, now) {
    const sql = this.driver === 'sqlite'
      ? `
        SELECT s.id AS session_id, s.user_id, s.expires_at,
               u.email, u.display_name, u.status
        FROM user_sessions s
        INNER JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
          AND s.revoked_at IS NULL
          AND s.expires_at > ?
          AND u.status = 'active'
        LIMIT 1
      `
      : `
        SELECT s.id AS session_id, s.user_id, s.expires_at,
               u.email, u.display_name, u.status
        FROM user_sessions s
        INNER JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
          AND s.revoked_at IS NULL
          AND s.expires_at > $2
          AND u.status = 'active'
        LIMIT 1
      `;

    if (this.driver === 'sqlite') {
      return this.database.prepare(sql).get(tokenHash, now) || null;
    }

    const result = await this.database.query(sql, [tokenHash, now]);
    return result.rows[0] || null;
  }

  async updateSessionLastSeen(sessionId, now) {
    const sql = this.driver === 'sqlite'
      ? 'UPDATE user_sessions SET last_seen_at = ? WHERE id = ? AND revoked_at IS NULL'
      : 'UPDATE user_sessions SET last_seen_at = $1 WHERE id = $2 AND revoked_at IS NULL';

    if (this.driver === 'sqlite') {
      this.database.prepare(sql).run(now, sessionId);
      return;
    }

    await this.database.query(sql, [now, sessionId]);
  }

  async revokeSession(tokenHash, now) {
    const sql = this.driver === 'sqlite'
      ? `UPDATE user_sessions SET revoked_at = ?
         WHERE token_hash = ? AND revoked_at IS NULL`
      : `UPDATE user_sessions SET revoked_at = $1
         WHERE token_hash = $2 AND revoked_at IS NULL`;

    if (this.driver === 'sqlite') {
      return this.database.prepare(sql).run(now, tokenHash).changes > 0;
    }

    const result = await this.database.query(sql, [now, tokenHash]);
    return result.rowCount > 0;
  }

  async revokeUserSessions(userId, now) {
    const sql = this.driver === 'sqlite'
      ? `UPDATE user_sessions SET revoked_at = ?
         WHERE user_id = ? AND revoked_at IS NULL`
      : `UPDATE user_sessions SET revoked_at = $1
         WHERE user_id = $2 AND revoked_at IS NULL`;

    if (this.driver === 'sqlite') {
      return this.database.prepare(sql).run(now, userId).changes;
    }

    const result = await this.database.query(sql, [now, userId]);
    return result.rowCount;
  }
}

module.exports = { IdentityAuthRepository };