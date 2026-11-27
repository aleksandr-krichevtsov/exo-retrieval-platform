import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { InjectRepository } from '@nestjs/typeorm';
import * as argon2 from 'argon2';
import * as jwt from 'jsonwebtoken';
import { DataSource, Repository } from 'typeorm';
import { JsonLogger, required } from '@exo/common';
import { LoginDto, MessageDto, PasswordResetConfirmDto, PasswordResetRequestDto, RegisterDto, TokenDto, UserDto } from './dto';
import { Mailer } from './mailer';
import { UserEntity } from './entities';

const TOKEN_TTL_SECONDS = 3600;
const RESEARCHER_ROLE_ID = 1;
const ACTION_SIGN_IN = 1;
const ACTION_REQUEST_RESET = 7;
const ACTION_RESET_PASSWORD = 8;
const RESET_SENT =
  'If an account exists for this e-mail, we have sent a link to reset the password. The link works for 30 minutes.';
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function toUserDto(u: UserEntity): UserDto {
  return { id: u.id, email: u.email, fullName: u.fullName, roles: u.roles.map((r) => r.code), createdAt: u.createdAt };
}

/** Argon2id hash of a random string, made once; used to check passwords of unknown e-mails (see login). */
let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= argon2.hash(randomBytes(16).toString('hex'), { type: argon2.argon2id }));

@Injectable()
export class IdentityService {
  private readonly logger = new JsonLogger('identity');

  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    private readonly db: DataSource,
    private readonly mailer: Mailer,
  ) {}

  /** New accounts get the researcher role; other roles are granted by an administrator. */
  async register(dto: RegisterDto): Promise<UserDto> {
    const hash = await argon2.hash(dto.password, { type: argon2.argon2id });
    const id = await this.db.transaction(async (tx) => {
      const exists = await tx.query('SELECT 1 FROM identity.users WHERE lower(email) = lower($1)', [dto.email]);
      if (exists.length) throw new ConflictException('An account with this e-mail already exists');
      const [row] = await tx.query(
        'INSERT INTO identity.users (email, full_name, password_hash) VALUES ($1, $2, $3) RETURNING user_id',
        [dto.email, dto.fullName.trim(), hash]);
      await tx.query('INSERT INTO identity.user_roles (user_id, role_id) VALUES ($1, $2)', [row.user_id, RESEARCHER_ROLE_ID]);
      return row.user_id as string;
    });
    return this.me(id);
  }

  
  /** The same message for an unknown e-mail and a wrong password, so accounts cannot be discovered. */
  async login(dto: LoginDto, correlationId?: string): Promise<TokenDto> {
    const user = await this.users.createQueryBuilder('u').addSelect('u.passwordHash').leftJoinAndSelect('u.roles', 'r')
      .where('lower(u.email) = lower(:email)', { email: dto.email }).getOne();
    // An unknown e-mail is checked against a fixed hash too, so the answer takes about as long as for a wrong
    // password and its timing does not tell whether the account exists.
    const verified = await argon2.verify(user?.passwordHash ?? (await dummyHash()), dto.password).catch(() => false);
    const ok = !!user && user.isActive && verified;
    if (!user || !ok) throw new UnauthorizedException('E-mail or password is not correct');
    await this.db.query('INSERT INTO identity.action_log (user_id, action_type_id, correlation_id) VALUES ($1, $2, $3)',
      [user.id, ACTION_SIGN_IN, correlationId ?? null]);
    const accessToken = jwt.sign({ roles: user.roles.map((r) => r.code) }, required('JWT_SECRET'),
      { algorithm: 'HS256', subject: user.id, issuer: 'exo-identity', expiresIn: TOKEN_TTL_SECONDS });
    return { accessToken, expiresIn: TOKEN_TTL_SECONDS };
  }

  async me(userId: string): Promise<UserDto> {
    const user = await this.users.findOne({ where: { id: userId, isActive: true } });
    if (!user) throw new UnauthorizedException('The account no longer exists');
    return toUserDto(user);
  }

  /**
   * Password reset, step 1. The answer text is the same whether the account exists or not. A failure of the mail
   * server is reported (503) instead of claiming that a link was sent; as an e-mail goes only to an existing account,
   * such a 503 and the time of the answer can hint that the account exists. A new link is sent at most once a minute
   * per account.
   */
  async requestPasswordReset(dto: PasswordResetRequestDto, correlationId?: string): Promise<MessageDto> {
    if (!this.mailer.configured) throw new ServiceUnavailableException('Password reset by e-mail is not available right now. Try again later.');
    const [user] = await this.db.query(
      'SELECT user_id, email, full_name FROM identity.users WHERE lower(email) = lower($1) AND is_active', [dto.email]);
    if (!user) return { message: RESET_SENT };
    const recent = await this.db.query(
      "SELECT 1 FROM identity.password_reset_tokens WHERE user_id = $1 AND created_at > now() - interval '1 minute'", [user.user_id]);
    if (recent.length) return { message: RESET_SENT };

    const token = randomBytes(32).toString('base64url');
    await this.db.transaction(async (tx) => {
      await tx.query('INSERT INTO identity.password_reset_tokens (user_id, token_sha256) VALUES ($1, $2)', [user.user_id, sha256(token)]);
      await tx.query('INSERT INTO identity.action_log (user_id, action_type_id, correlation_id) VALUES ($1, $2, $3)',
        [user.user_id, ACTION_REQUEST_RESET, correlationId ?? null]);
    });
    const link = `${(process.env.APP_URL ?? 'http://localhost:8081').replace(/\/$/, '')}/reset-password?token=${token}`;
    try {
      await this.mailer.send(user.email, 'Reset your Exo Retrieval password',
        `Hello ${user.full_name},\n\nsomeone asked to reset the password of your Exo Retrieval account.\n` +
        `Open this link within 30 minutes to choose a new password:\n\n${link}\n\n` +
        'If you did not ask for this, ignore this e-mail; your password stays the same.\n');
    } catch (e) {
      // Nothing was sent: remove the token again, so the next attempt is not blocked by the once-a-minute rule.
      await this.db.query('DELETE FROM identity.password_reset_tokens WHERE token_sha256 = $1', [sha256(token)]);
      this.logger.write('error', 'reset e-mail not sent', { reason: (e as Error).message });
      throw new ServiceUnavailableException('The e-mail could not be sent. Try again in a minute.');
    }
    return { message: RESET_SENT };
  }

  /** Password reset, step 2: a valid, unused, unexpired token sets the new password; all tokens of the account are used up. */
  async confirmPasswordReset(dto: PasswordResetConfirmDto, correlationId?: string): Promise<MessageDto> {
    const hash = await argon2.hash(dto.password, { type: argon2.argon2id });
    await this.db.transaction(async (tx) => {
      const [t] = await tx.query(`
        SELECT t.token_id, t.user_id FROM identity.password_reset_tokens t JOIN identity.users u ON u.user_id = t.user_id
        WHERE t.token_sha256 = $1 AND t.used_at IS NULL AND t.expires_at > now() AND u.is_active FOR UPDATE OF t`, [sha256(dto.token)]);
      if (!t) throw new BadRequestException('This reset link is not valid or has expired. Ask for a new one.');
      await tx.query('UPDATE identity.users SET password_hash = $2 WHERE user_id = $1', [t.user_id, hash]);
      await tx.query('UPDATE identity.password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [t.user_id]);
      await tx.query('INSERT INTO identity.action_log (user_id, action_type_id, correlation_id) VALUES ($1, $2, $3)',
        [t.user_id, ACTION_RESET_PASSWORD, correlationId ?? null]);
    });
    return { message: 'Your password has been changed. Sign in with the new password.' };
  }
}
