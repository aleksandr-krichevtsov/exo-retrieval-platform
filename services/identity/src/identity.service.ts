import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
import * as jwt from 'jsonwebtoken';
import { JsonLogger, required } from '@exo/common';
import {
  DeleteAccountDto,
  LoginDto,
  MessageDto,
  PasswordResetConfirmDto,
  PasswordResetRequestDto,
  RegisterDto,
  TokenDto,
  UserDto,
} from './dto';
import { Mailer } from './mailer';
import { UserEntity } from './entities';
import { ACTION, IdentityRepository } from './identity.repository';

const TOKEN_TTL_SECONDS = 3600;
const PURGE_EVERY_MS = 24 * 60 * 60 * 1000;
/** identity.roles: new accounts get the researcher role (reference data, migration 0002). */
const RESEARCHER_ROLE_ID = 1;
const JWT_ISSUER = 'exo-identity';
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
export class IdentityService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new JsonLogger('identity');
  private purgeTimer?: NodeJS.Timeout;

  constructor(
    private readonly repo: IdentityRepository,
    private readonly mailer: Mailer,
  ) {}

  /** Retention (BA 2.8): action-log entries are kept 12 months. Run at start and then once a day. */
  onModuleInit(): void {
    void this.purgeActionLog();
    this.purgeTimer = setInterval(() => void this.purgeActionLog(), PURGE_EVERY_MS);
    this.purgeTimer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.purgeTimer);
  }

  async purgeActionLog(): Promise<void> {
    try {
      const deleted = await this.repo.purgeActionLog();
      if (deleted) this.logger.write('info', 'old action-log entries deleted', { deleted });
    } catch (e) {
      this.logger.write('warn', 'action log not purged', { reason: (e as Error).message });
    }
  }

  /**
   * Erasure on request (BA 2.8, GDPR Art. 17): the password is asked again, then the request is recorded and
   * carried out in one transaction (identity.anonymize_user), well inside the 30 days.
   */
  async deleteAccount(userId: string, dto: DeleteAccountDto, correlationId?: string): Promise<MessageDto> {
    const hash = await this.repo.passwordHashOfActiveUser(userId);
    if (!hash) throw new UnauthorizedException('The account no longer exists');
    if (!(await argon2.verify(hash, dto.password).catch(() => false)))
      throw new ForbiddenException('The password is not correct');
    await this.repo.transaction(async (tx) => {
      await tx.logAction(userId, ACTION.requestDeletion, correlationId);
      await tx.erase(userId);
    });
    return { message: 'Your account has been deleted.' };
  }

  /** New accounts get the researcher role; other roles are granted by an administrator. */
  async register(dto: RegisterDto): Promise<UserDto> {
    const hash = await argon2.hash(dto.password, { type: argon2.argon2id });
    const id = await this.repo.transaction(async (tx) => {
      if (await tx.emailExists(dto.email)) throw new ConflictException('An account with this e-mail already exists');
      const userId = await tx.insertUser(dto.email, dto.fullName.trim(), hash);
      await tx.grantRole(userId, RESEARCHER_ROLE_ID);
      return userId;
    });
    return this.me(id);
  }

  /** The same message for an unknown e-mail and a wrong password, so accounts cannot be discovered. */
  async login(dto: LoginDto, correlationId?: string): Promise<TokenDto> {
    const user = await this.repo.findForSignIn(dto.email);
    // An unknown e-mail is checked against a fixed hash too, so the answer takes about as long as for a wrong
    // password and its timing does not tell whether the account exists.
    const verified = await argon2.verify(user?.passwordHash ?? (await dummyHash()), dto.password).catch(() => false);
    const ok = !!user && user.isActive && verified;
    if (!user || !ok) throw new UnauthorizedException('E-mail or password is not correct');
    await this.repo.logAction(user.id, ACTION.signIn, correlationId);
    const accessToken = jwt.sign({ roles: user.roles.map((r) => r.code) }, required('JWT_SECRET'), {
      algorithm: 'HS256',
      subject: user.id,
      issuer: JWT_ISSUER,
      expiresIn: TOKEN_TTL_SECONDS,
    });
    return { accessToken, expiresIn: TOKEN_TTL_SECONDS };
  }

  async me(userId: string): Promise<UserDto> {
    const user = await this.repo.activeUser(userId);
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
    if (!this.mailer.configured)
      throw new ServiceUnavailableException('Password reset by e-mail is not available right now. Try again later.');
    const user = await this.repo.activeUserByEmail(dto.email);
    if (!user) return { message: RESET_SENT };
    if (await this.repo.hasRecentResetToken(user.userId)) return { message: RESET_SENT };

    const token = randomBytes(32).toString('base64url');
    await this.repo.transaction(async (tx) => {
      await tx.insertResetToken(user.userId, sha256(token));
      await tx.logAction(user.userId, ACTION.requestReset, correlationId);
    });
    const link = `${(process.env.APP_URL ?? 'http://localhost:8081').replace(/\/$/, '')}/reset-password?token=${token}`;
    try {
      await this.mailer.send(
        user.email,
        'Reset your Exo Retrieval password',
        `Hello ${user.fullName},\n\nsomeone asked to reset the password of your Exo Retrieval account.\n` +
          `Open this link within 30 minutes to choose a new password:\n\n${link}\n\n` +
          'If you did not ask for this, ignore this e-mail; your password stays the same.\n',
      );
    } catch (e) {
      // Nothing was sent: remove the token again, so the next attempt is not blocked by the once-a-minute rule.
      await this.repo.deleteResetToken(sha256(token));
      this.logger.write('error', 'reset e-mail not sent', { reason: (e as Error).message });
      throw new ServiceUnavailableException('The e-mail could not be sent. Try again in a minute.');
    }
    return { message: RESET_SENT };
  }

  /** Password reset, step 2: a valid, unused, unexpired token sets the new password; all tokens of the account are used up. */
  async confirmPasswordReset(dto: PasswordResetConfirmDto, correlationId?: string): Promise<MessageDto> {
    const hash = await argon2.hash(dto.password, { type: argon2.argon2id });
    await this.repo.transaction(async (tx) => {
      const userId = await tx.lockValidResetToken(sha256(dto.token));
      if (!userId) throw new BadRequestException('This reset link is not valid or has expired. Ask for a new one.');
      await tx.setPasswordHash(userId, hash);
      await tx.useUpResetTokens(userId);
      await tx.logAction(userId, ACTION.resetPassword, correlationId);
    });
    return { message: 'Your password has been changed. Sign in with the new password.' };
  }
}
