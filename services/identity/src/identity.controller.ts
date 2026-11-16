import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiCreatedResponse, ApiOkResponse, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { AuthUser, CurrentUser, Public, currentCorrelationId } from '@exo/common';
import { LoginDto, RegisterDto, TokenDto, UserDto } from './dto';
import { IdentityService } from './identity.service';

@ApiTags('identity')
@Controller()
export class IdentityController {
  constructor(private readonly service: IdentityService) {}

  @Public()
  @Post('auth/register')
  @ApiCreatedResponse({ type: UserDto, description: 'Account created with the role researcher' })
  @ApiConflictResponse({ description: 'An account with this e-mail already exists' })
  register(@Body() dto: RegisterDto): Promise<UserDto> {
    return this.service.register(dto);
  }

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  @ApiOkResponse({ type: TokenDto, description: 'JWT access token, valid for one hour' })
  @ApiUnauthorizedResponse({ description: 'E-mail or password is not correct' })
  login(@Body() dto: LoginDto): Promise<TokenDto> {
    return this.service.login(dto, currentCorrelationId());
  }

  @ApiBearerAuth()
  @Get('users/me')
  @ApiOkResponse({ type: UserDto })
  me(@CurrentUser() user: AuthUser): Promise<UserDto> {
    return this.service.me(user.userId);
  }
}
