import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  MaxLength,
  ValidateNested,
  IsString,
  IsNotEmpty,
  IsOptional,
  IsInt,
  IsUUID,
  Min,
} from 'class-validator';

export class RoomSessionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @IsInt()
  @Min(1)
  minutes: number;
}

export class CreateRoomDto {
  @ApiProperty({ example: 'uuid-of-venue' })
  @IsUUID('loose')
  venueId: string;

  @ApiProperty({ example: 'Mega Grid' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'grid', description: 'Тип комнаты (grid, arena, laser, hideseek)' })
  @IsString()
  @IsNotEmpty()
  type: string;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxPlayers?: number;

  @ApiPropertyOptional({ example: 120, description: 'Длительность уровня по умолчанию (сек)' })
  @IsOptional()
  @IsInt()
  @Min(10)
  defaultLevelDuration?: number;

  @ApiPropertyOptional({
    example: false,
    description:
      'true = virtual/mock (/_dev/select|/start). false = зал с железом: только lobby, старт на HUD',
  })
  @IsOptional()
  @IsBoolean()
  useDevCommands?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => RoomSessionDto)
  setupSessions?: RoomSessionDto[];
}
