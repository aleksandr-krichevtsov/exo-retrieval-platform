import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  ApiOperation,
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AuthUser, CurrentUser, Public, currentCorrelationId } from '@exo/common';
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
import { IdentityService } from './identity.service';

@ApiTags('identity')
@Controller()
export class IdentityController {
  constructor(private readonly service: IdentityService) {}

  @Public()
  @Post('auth/register')
  @ApiCreatedResponse({ type: UserDto, description: 'Account created with the role researcher' })
  @ApiConflictResponse({ description: 'An account with this e-mail already exists' })
  @ApiOperation({
    operationId: 'register',
    summary: 'Create an account',
    description:
      'Creates an account with the role researcher. Other roles are given by an administrator. The password must have at least 10 characters with a letter and a digit.',
  })
  register(@Body() dto: RegisterDto): Promise<UserDto> {
    return this.service.register(dto);
  }

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  @ApiOkResponse({ type: TokenDto, description: 'JWT access token, valid for one hour' })
  @ApiUnauthorizedResponse({ description: 'E-mail or password is not correct' })
  @ApiOperation({
    operationId: 'signIn',
    summary: 'Sign in',
    description:
      'Checks the e-mail and password and returns a JWT access token valid for one hour. There is no refresh token: after one hour, sign in again.',
  })
  login(@Body() dto: LoginDto): Promise<TokenDto> {
    return this.service.login(dto, currentCorrelationId());
  }

  @Public()
  @Post('auth/password-reset')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: MessageDto, description: 'Same answer whether or not the account exists' })
  @ApiServiceUnavailableResponse({ description: 'The e-mail could not be sent' })
  @ApiOperation({
    operationId: 'requestPasswordReset',
    summary: 'Ask for a password reset link',
    description:
      'Sends an e-mail with a single-use reset link. The answer text is the same whether or not an account with this address exists. A new link is sent at most once a minute per account; the link is valid for 30 minutes. If the mail server fails, the answer is 503 and no link is created; as an e-mail is sent only to an existing account, such a 503, and the time the answer takes, can hint that the account exists.',
  })
  requestPasswordReset(@Body() dto: PasswordResetRequestDto): Promise<MessageDto> {
    return this.service.requestPasswordReset(dto, currentCorrelationId());
  }

  @Public()
  @Post('auth/password-reset/confirm')
  @HttpCode(200)
  @ApiOkResponse({ type: MessageDto })
  @ApiBadRequestResponse({
    description: 'The link is not valid, already used or expired; or the new password breaks the rules',
  })
  @ApiOperation({
    operationId: 'confirmPasswordReset',
    summary: 'Set a new password with a reset link',
    description:
      'Sets the new password using the token from the reset link. The token can be used once and is valid for 30 minutes; using it also cancels every other open reset link of the account.',
  })
  confirmPasswordReset(@Body() dto: PasswordResetConfirmDto): Promise<MessageDto> {
    return this.service.confirmPasswordReset(dto, currentCorrelationId());
  }

  @ApiBearerAuth()
  @Get('users/me')
  @ApiOkResponse({ type: UserDto })
  @ApiOperation({
    operationId: 'getCurrentUser',
    summary: 'Get the signed-in user',
    description: 'Returns the account of the token owner, with the roles.',
  })
  me(@CurrentUser() user: AuthUser): Promise<UserDto> {
    return this.service.me(user.userId);
  }

  @ApiBearerAuth()
  @Post('users/me/delete')
  @HttpCode(200)
  @ApiOkResponse({ type: MessageDto, description: 'The personal data of the account are erased' })
  @ApiForbiddenResponse({ description: 'The password is not correct' })
  @ApiOperation({
    operationId: 'deleteAccount',
    summary: 'Delete my account',
    description:
      'Erases the name, e-mail address and password of the signed-in account at once (BA 2.8 asks for at most 30 days). It cannot be undone. Results already shared with the registry stay, without any personal data. A token issued before the deletion stays valid until it expires (at most one hour).',
  })
  deleteAccount(@CurrentUser() user: AuthUser, @Body() dto: DeleteAccountDto): Promise<MessageDto> {
    return this.service.deleteAccount(user.userId, dto, currentCorrelationId());
  }
}
