import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';

export class RegisterDto {
  @ApiProperty({
    example: 'tom.novak@example.org',
    description: 'E-mail address; used to sign in. Letter case does not matter: one account per address.',
  })
  @IsEmail({}, { message: 'Enter a valid e-mail address' })
  @MaxLength(254)
  email!: string;
  @ApiProperty({ example: 'Tom Novak', description: 'Name shown in the interface and on exports.' })
  @IsString()
  @Length(1, 200, { message: 'Enter your name' })
  fullName!: string;
  @ApiProperty({ example: 'Correct-horse-7', description: 'At least 10 characters, with a letter and a digit' })
  @IsString()
  @Length(10, 128, { message: 'Use at least 10 characters' })
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, { message: 'Use at least one letter and one digit' })
  password!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'tom.novak@example.org', description: 'E-mail address of the account.' })
  @IsEmail({}, { message: 'Enter a valid e-mail address' })
  email!: string;
  @ApiProperty({ description: 'Password of the account.' }) @IsString() @Length(1, 128) password!: string;
}

export class TokenDto {
  @ApiProperty({ description: 'JWT access token (HS256). Send it as `Authorization: Bearer <token>`.' })
  accessToken!: string;
  @ApiProperty({ example: 3600, description: 'Lifetime of the token in seconds (3,600 = one hour).' })
  expiresIn!: number;
}

export class UserDto {
  @ApiProperty({ format: 'uuid', description: 'User ID.' }) id!: string;
  @ApiProperty({ description: 'E-mail address of the account.' }) email!: string;
  @ApiProperty({ description: 'Name of the user.' }) fullName!: string;
  @ApiProperty({
    isArray: true,
    enum: ['researcher', 'curator', 'admin'],
    description: 'Roles of the user; they decide which endpoints can be called.',
  })
  roles!: string[];
  @ApiProperty({ description: 'When the account was created (ISO 8601, UTC).' }) createdAt!: Date;
}

export class PasswordResetRequestDto {
  @ApiProperty({ example: 'tom.novak@example.org', description: 'E-mail address of the account to reset.' })
  @IsEmail({}, { message: 'Enter a valid e-mail address' })
  @MaxLength(254)
  email!: string;
}

export class PasswordResetConfirmDto {
  @ApiProperty({ description: 'Token from the reset link in the e-mail' }) @IsString() @Length(20, 200) token!: string;
  @ApiProperty({
    example: 'Correct-horse-8',
    description: 'New password: at least 10 characters, with a letter and a digit',
  })
  @IsString()
  @Length(10, 128, { message: 'Use at least 10 characters' })
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, { message: 'Use at least one letter and one digit' })
  password!: string;
}

export class DeleteAccountDto {
  @ApiProperty({ description: 'Password of the account, to confirm the deletion.' })
  @IsString()
  @Length(1, 128, { message: 'Enter your password' })
  password!: string;
}

export class MessageDto {
  @ApiProperty({ description: 'Text for the user.' }) message!: string;
}
