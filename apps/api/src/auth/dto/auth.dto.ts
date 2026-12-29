import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const STRONG_PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,128}$/;
const STRONG_PASSWORD_MSG =
  'Password must be 10-128 characters and include uppercase, lowercase, number, and special character.';

export class RegisterDto {
  @ApiProperty({ example: 'Example User' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  public fullName!: string;

  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  @MaxLength(255)
  public email!: string;

  @ApiProperty({ example: 'ExamplePassword123!' })
  @IsString()
  @Matches(STRONG_PASSWORD_REGEX, { message: STRONG_PASSWORD_MSG })
  public password!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  @MaxLength(255)
  public email!: string;

  @ApiProperty({ example: 'ExamplePassword123!' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  public password!: string;
}

export class VerifyEmailDto {
  @ApiProperty({ description: 'Single-use email verification token received by email' })
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  public token!: string;
}

export class ResendVerificationDto {
  @ApiPropertyOptional({
    example: 'user@example.com',
    description: 'Required when calling unauthenticated; ignored when authenticated.',
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  public email?: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  @MaxLength(255)
  public email!: string;
}

export class ResetPasswordDto {
  @ApiProperty({ description: 'Single-use password reset token received by email' })
  @IsString()
  @MinLength(16)
  @MaxLength(256)
  public token!: string;

  @ApiProperty({ example: 'NewStrongPassword123!' })
  @IsString()
  @Matches(STRONG_PASSWORD_REGEX, { message: STRONG_PASSWORD_MSG })
  public newPassword!: string;
}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  public currentPassword!: string;

  @ApiProperty({ example: 'NewStrongPassword123!' })
  @IsString()
  @Matches(STRONG_PASSWORD_REGEX, { message: STRONG_PASSWORD_MSG })
  public newPassword!: string;
}
