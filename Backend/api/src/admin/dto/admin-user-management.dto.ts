import { RoleName } from '@bui-help/shared-types';
import { ApiProperty } from '@nestjs/swagger';
import { ArrayMinSize, ArrayUnique, IsArray, IsEnum, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateUserRolesDto {
  @ApiProperty({ enum: RoleName, isArray: true, example: [RoleName.USER, RoleName.ADMIN] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsEnum(RoleName, { each: true })
  public roles!: RoleName[];

  @ApiProperty({ example: 'Promoted to operations admin after security review.' })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  public reason!: string;
}

export class AdminUserReasonDto {
  @ApiProperty({ example: 'Suspicious session activity reported by user.' })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  public reason!: string;
}
