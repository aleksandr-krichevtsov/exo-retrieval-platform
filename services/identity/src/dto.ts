import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'tom.novak@example.org' }) @IsEmail({}, { message: 'Enter a valid e-mail address' }) @MaxLength(254) email!: string;
  @ApiProperty({ example: 'Tom Novak' }) @IsString() @Length(1, 200, { message: 'Enter your name' }) fullName!: string;
  @ApiProperty({ example: 'Correct-horse-7', description: 'At least 10 characters, with a letter and a digit' })
  @IsString() @Length(10, 128, { message: 'Use at least 10 characters' })
  @Matches(/(?=.*[A-Za-z])(?=.*\d)/, { message: 'Use at least one letter and one digit' })
  password!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'tom.novak@example.org' }) @IsEmail({}, { message: 'Enter a valid e-mail address' }) email!: string;
  @ApiProperty() @IsString() @Length(1, 128) password!: string;
}

export class TokenDto {
  @ApiProperty() accessToken!: string;
  @ApiProperty({ example: 3600 }) expiresIn!: number;
}

export class UserDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() email!: string;
  @ApiProperty() fullName!: string;
  @ApiProperty({ isArray: true, enum: ['researcher', 'curator', 'admin'] }) roles!: string[];
  @ApiProperty() createdAt!: Date;
}
