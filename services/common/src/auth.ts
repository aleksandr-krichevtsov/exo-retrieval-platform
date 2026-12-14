import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  applyDecorators,
  createParamDecorator,
} from '@nestjs/common';
import { ApiExtension } from '@nestjs/swagger';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'node:crypto';
import * as jwt from 'jsonwebtoken';

export type Role = 'researcher' | 'curator' | 'admin';

export interface AuthUser {
  userId: string;
  roles: Role[];
}

export const ROLES_KEY = 'roles';
/** Restricts an endpoint to the listed roles; the roles are also written into the OpenAPI description (`x-roles`). */
export const Roles = (...roles: Role[]) =>
  applyDecorators(SetMetadata(ROLES_KEY, roles), ApiExtension('x-roles', roles));
export const INTERNAL_KEY = 'internal';
/** Marks an endpoint that only other services may call (checked by the internal token). */
export const InternalOnly = () => SetMetadata(INTERNAL_KEY, true);
export const PUBLIC_KEY = 'public';
/** Marks an endpoint that needs no token; the OpenAPI description then lists it without security (see bootstrap). */
export const Public = () => applyDecorators(SetMetadata(PUBLIC_KEY, true), ApiExtension('x-public', true));

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user,
);

export function verifyToken(header: string | undefined, secret: string): AuthUser {
  if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Sign in to continue');
  try {
    const payload = jwt.verify(header.slice(7), secret, {
      algorithms: ['HS256'],
      issuer: 'exo-identity',
    }) as jwt.JwtPayload;
    return { userId: String(payload.sub), roles: (payload.roles ?? []) as Role[] };
  } catch {
    throw new UnauthorizedException('The session has expired. Sign in again');
  }
}

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Every service checks the token itself (defence in depth: the gateway checks it too),
 * then the roles of the endpoint. Internal endpoints accept only the shared internal token.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const req = ctx.switchToHttp().getRequest();
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    if (this.reflector.getAllAndOverride<boolean>(INTERNAL_KEY, targets)) {
      const token = String(req.headers['x-internal-token'] ?? '');
      if (!token || !sameSecret(token, process.env.INTERNAL_TOKEN ?? ''))
        throw new ForbiddenException('Internal endpoint');
      return true;
    }

    const user = verifyToken(req.headers.authorization, process.env.JWT_SECRET ?? '');
    req.user = user;
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, targets);
    if (roles?.length && !roles.some((r) => user.roles.includes(r))) {
      throw new ForbiddenException(`This action needs the role: ${roles.join(' or ')}`);
    }
    return true;
  }
}
