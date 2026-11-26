import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsObject, IsOptional, IsUUID } from 'class-validator';

export class AckCommandsDto {
  @ApiProperty({ type: [String], description: 'ID команд из GET /commands' })
  @IsArray()
  @IsUUID('loose', { each: true })
  commandIds: string[];

  @IsOptional()
  @IsObject()
  failures?: Record<string, unknown>;
}
