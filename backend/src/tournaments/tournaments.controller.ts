import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { TournamentsService } from './tournaments.service';
import { CreateTournamentDto } from './dto/create-tournament.dto';
import { UpdateTournamentDto } from './dto/update-tournament.dto';
import { CreateTournamentTeamDto, PrepareTournamentMatchDto, TournamentSubstitutionDto } from './dto/tournament-match.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards';
import { CurrentUser, Roles } from '../common/decorators';

@ApiTags('Tournaments')
@Controller('tournaments')
export class TournamentsController {
  constructor(private tournamentsService: TournamentsService) {}

  @Get()
  @ApiOperation({ summary: 'List tournaments' })
  findAll(
    @Query('venueId') venueId?: string,
    @Query('status') status?: string,
  ) {
    return this.tournamentsService.findAll({ venueId, status });
  }

  @Get(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OPERATOR, Role.MANAGER, Role.ADMIN)
  @ApiOperation({ summary: 'Get tournament by id' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('role') role: Role) {
    return this.tournamentsService.findOne(id, role === Role.ADMIN);
  }

  @Post()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'Create tournament' })
  create(@Body() dto: CreateTournamentDto) {
    return this.tournamentsService.create(dto);
  }

  @Patch(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN, Role.MANAGER)
  @ApiOperation({ summary: 'Update tournament' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTournamentDto,
  ) {
    return this.tournamentsService.update(id, dto);
  }

  @Delete(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Delete tournament' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.tournamentsService.remove(id);
  }
  @Post(':id/teams')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  addTeam(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateTournamentTeamDto) {
    return this.tournamentsService.createTeam(id, dto);
  }

  @Post(':id/teams/:teamId/reset-attempt')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  resetTeam(@Param('id', ParseUUIDPipe) id: string, @Param('teamId', ParseUUIDPipe) teamId: string, @CurrentUser('id') actorId: string) {
    return this.tournamentsService.changeTeam(id, teamId, actorId, 'reset');
  }

  @Post(':id/teams/:teamId/disqualify')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  disqualifyTeam(@Param('id', ParseUUIDPipe) id: string, @Param('teamId', ParseUUIDPipe) teamId: string, @CurrentUser('id') actorId: string) {
    return this.tournamentsService.changeTeam(id, teamId, actorId, 'disqualify');
  }

  @Post(':id/teams/:teamId/substitute')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  substitute(@Param('id', ParseUUIDPipe) id: string, @Param('teamId', ParseUUIDPipe) teamId: string, @Body() dto: TournamentSubstitutionDto, @CurrentUser('id') actorId: string) {
    return this.tournamentsService.changeTeam(id, teamId, actorId, dto);
  }

  @Post(':id/matches')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OPERATOR, Role.MANAGER, Role.ADMIN)
  prepareMatch(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PrepareTournamentMatchDto, @CurrentUser('id') actorId: string, @CurrentUser('role') role: Role) {
    return this.tournamentsService.prepareMatch(id, dto, actorId, role);
  }

  @Post('matches/:matchId/start')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OPERATOR, Role.MANAGER, Role.ADMIN)
  startMatch(@Param('matchId', ParseUUIDPipe) id: string, @CurrentUser('id') actorId: string, @CurrentUser('role') role: Role) {
    return this.tournamentsService.commandMatch(id, 'start', actorId, role);
  }

  @Delete('matches/:matchId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OPERATOR, Role.MANAGER, Role.ADMIN)
  stopMatch(@Param('matchId', ParseUUIDPipe) id: string, @CurrentUser('id') actorId: string, @CurrentUser('role') role: Role) {
    return this.tournamentsService.commandMatch(id, 'abort', actorId, role);
  }
}


