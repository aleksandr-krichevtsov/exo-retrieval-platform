import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { UserEntity } from './entities';

/*
 * Data-access layer of the identity service: every statement on the schema `identity`. Business rules (who may sign
 * in, the once-a-minute reset rule, the answers that do not reveal accounts) are in identity.service.ts.
 */

/** Action types of identity.action_log (reference data, migration 0002). */
export const ACTION = { signIn: 1, requestDeletion: 6, requestReset: 7, resetPassword: 8 } as const;
export type ActionType = (typeof ACTION)[keyof typeof ACTION];

export interface ResetTarget {
  userId: string;
  email: string;
  fullName: string;
}

/** Statements that must change together (one transaction). */
export class IdentityTx {
  constructor(private readonly tx: EntityManager) {}

  async emailExists(email: string): Promise<boolean> {
    return (await this.tx.query('SELECT 1 FROM identity.users WHERE lower(email) = lower($1)', [email])).length > 0;
  }

  async insertUser(email: string, fullName: string, passwordHash: string): Promise<string> {
    const [row] = await this.tx.query(
      'INSERT INTO identity.users (email, full_name, password_hash) VALUES ($1, $2, $3) RETURNING user_id',
      [email, fullName, passwordHash],
    );
    return row.user_id;
  }

  async grantRole(userId: string, roleId: number): Promise<void> {
    await this.tx.query('INSERT INTO identity.user_roles (user_id, role_id) VALUES ($1, $2)', [userId, roleId]);
  }

  async insertResetToken(userId: string, tokenSha256: string): Promise<void> {
    await this.tx.query('INSERT INTO identity.password_reset_tokens (user_id, token_sha256) VALUES ($1, $2)', [
      userId,
      tokenSha256,
    ]);
  }

  /** The account of an unused, unexpired token of an active user, locked until the transaction ends. */
  async lockValidResetToken(tokenSha256: string): Promise<string | undefined> {
    const [t] = await this.tx.query(
      `
      SELECT t.token_id, t.user_id FROM identity.password_reset_tokens t JOIN identity.users u ON u.user_id = t.user_id
      WHERE t.token_sha256 = $1 AND t.used_at IS NULL AND t.expires_at > now() AND u.is_active FOR UPDATE OF t`,
      [tokenSha256],
    );
    return t?.user_id;
  }

  async setPasswordHash(userId: string, passwordHash: string): Promise<void> {
    await this.tx.query('UPDATE identity.users SET password_hash = $2 WHERE user_id = $1', [userId, passwordHash]);
  }

  async useUpResetTokens(userId: string): Promise<void> {
    await this.tx.query(
      'UPDATE identity.password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL',
      [userId],
    );
  }

  logAction(userId: string, action: ActionType, correlationId?: string): Promise<void> {
    return logAction(this.tx, userId, action, correlationId);
  }

  /** Records the erasure request and carries it out (the procedure closes the request). */
  async erase(userId: string): Promise<void> {
    await this.tx.query(
      `INSERT INTO identity.deletion_requests (user_id) VALUES ($1)
       ON CONFLICT (user_id) WHERE completed_at IS NULL DO NOTHING`,
      [userId],
    );
    await this.tx.query('CALL identity.anonymize_user($1)', [userId]);
  }
}

async function logAction(
  q: Pick<EntityManager, 'query'>,
  userId: string,
  action: ActionType,
  correlationId?: string,
): Promise<void> {
  await q.query('INSERT INTO identity.action_log (user_id, action_type_id, correlation_id) VALUES ($1, $2, $3)', [
    userId,
    action,
    correlationId ?? null,
  ]);
}

@Injectable()
export class IdentityRepository {
  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly db: DataSource,
  ) {}

  transaction<T>(work: (tx: IdentityTx) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work(new IdentityTx(tx)));
  }

  /** The user with this e-mail (any case), with the password hash, which is not selected otherwise. */
  findForSignIn(email: string): Promise<UserEntity | null> {
    return this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .leftJoinAndSelect('u.roles', 'r')
      .where('lower(u.email) = lower(:email)', { email })
      .getOne();
  }

  activeUser(id: string): Promise<UserEntity | null> {
    return this.users.findOne({ where: { id, isActive: true } });
  }

  async activeUserByEmail(email: string): Promise<ResetTarget | undefined> {
    const [user] = await this.db.query(
      'SELECT user_id, email, full_name FROM identity.users WHERE lower(email) = lower($1) AND is_active',
      [email],
    );
    return user && { userId: user.user_id, email: user.email, fullName: user.full_name };
  }

  /** A reset link was created for this account within the last minute. */
  async hasRecentResetToken(userId: string): Promise<boolean> {
    const rows = await this.db.query(
      "SELECT 1 FROM identity.password_reset_tokens WHERE user_id = $1 AND created_at > now() - interval '1 minute'",
      [userId],
    );
    return rows.length > 0;
  }

  async passwordHashOfActiveUser(userId: string): Promise<string | undefined> {
    const [u] = await this.db.query('SELECT password_hash FROM identity.users WHERE user_id = $1 AND is_active', [
      userId,
    ]);
    return u?.password_hash;
  }

  async purgeActionLog(): Promise<number> {
    const [row] = await this.db.query('SELECT identity.purge_action_log() AS deleted');
    return Number(row.deleted);
  }

  async deleteResetToken(tokenSha256: string): Promise<void> {
    await this.db.query('DELETE FROM identity.password_reset_tokens WHERE token_sha256 = $1', [tokenSha256]);
  }

  logAction(userId: string, action: ActionType, correlationId?: string): Promise<void> {
    return logAction(this.db, userId, action, correlationId);
  }
}
