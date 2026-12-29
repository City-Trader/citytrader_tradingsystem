import { AuditOutcome, IBVerificationStatus, RoleName, UserStatus } from '@bui-help/shared-types';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export class PaginationQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  public page = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  public limit = 20;
}

export class ListAdminIbQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: IBVerificationStatus })
  @IsOptional()
  @IsEnum(IBVerificationStatus)
  public status?: IBVerificationStatus;

  @ApiPropertyOptional({ example: '569324144' })
  @IsOptional()
  @IsString()
  public mt5AccountId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  public from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  public to?: string;
}

export class ListAdminUsersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  public search?: string;

  @ApiPropertyOptional({ enum: RoleName })
  @IsOptional()
  @IsEnum(RoleName)
  public role?: RoleName;

  @ApiPropertyOptional({ enum: UserStatus })
  @IsOptional()
  @IsEnum(UserStatus)
  public status?: UserStatus;
}

export class ListAdminAuditLogsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  public action?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  public actorUserId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  public targetUserId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  public resourceType?: string;

  @ApiPropertyOptional({ enum: AuditOutcome })
  @IsOptional()
  @IsEnum(AuditOutcome)
  public outcome?: AuditOutcome;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  public from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  public to?: string;
}
