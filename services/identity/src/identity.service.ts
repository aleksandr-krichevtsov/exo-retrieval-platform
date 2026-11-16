import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as argon2 from 'argon2';
import * as jwt from 'jsonwebtoken';
import { DataSource, Repository } from 'typeorm';
import { required } from '@exo/common';
import { LoginDto, RegisterDto, TokenDto, UserDto } from './dto';
import { UserEntity } from './entities';

const TOKEN_TTL_SECONDS = 3600;
const RESEARCHER_ROLE_ID = 1;
const ACTION_SIGN_IN = 1;

export function toUserDto(u: UserEntity): UserDto {
  return { id: u.id, email: u.email, fullName: u.fullName, roles: u.roles.map((r) => r.code), createdAt: u.createdAt };
}

@Injectable()
export class IdentityService {
  constructor(@InjectRepository(UserEntity) private readonly users: Repository<UserEntity>, private readonly db: DataSource) {}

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
    const ok = user?.isActive && (await argon2.verify(user.passwordHash, dto.password).catch(() => false));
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
}
