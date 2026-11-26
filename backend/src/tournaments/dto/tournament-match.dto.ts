import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateTournamentTeamDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @ArrayUnique()
  @IsUUID('loose', { each: true })
  playerIds: string[];
}

export class TournamentSubstitutionDto {
  @IsUUID('loose')
  outUserId: string;

  @IsUUID('loose')
  inUserId: string;
}

export class PrepareTournamentMatchDto {
  @IsUUID('loose')
  teamId: string;

  @IsUUID('loose')
  roomId: string;
}
