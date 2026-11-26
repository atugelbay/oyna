import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateCrmRoleDto {
  @ApiProperty({ example: 'Кассир (ночная)' })
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(80)
  label: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsString({ each: true })
  enabledPermissions?: string[];
}
