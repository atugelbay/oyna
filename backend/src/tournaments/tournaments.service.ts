import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role, TournamentStatus } from '@prisma/client';
import { maskPhone } from '../common/utils/phone.util';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTournamentDto } from './dto/create-tournament.dto';
import { UpdateTournamentDto } from './dto/update-tournament.dto';

import { roomApiCall } from '../station/room-api.util';
import { liveTournamentMatches, tournamentRoomKey } from './tournament-rooms';
import { CreateTournamentTeamDto, PrepareTournamentMatchDto, TournamentSubstitutionDto } from './dto/tournament-match.dto';

const playerFields = { id: true, nickname: true, name: true, phone: true, birthDate: true, loyaltyStatus: true } as const;

@Injectable()
export class TournamentsService {
  constructor(private prisma: PrismaService) {}

  async create(dto: CreateTournamentDto) {
    if (!dto.name.trim() || new Date(dto.dateEnd) < new Date(dto.dateStart)) throw new BadRequestException('Проверьте название и даты турнира');
    const roomIds = await this.roomIds(dto.venueId, dto.roomIds);
    return this.prisma.tournament.create({
      data: {
        name: dto.name.trim(),
        roomIds,
        stage: dto.stage,
        status: dto.status,
        description: dto.description,
        venueId: dto.venueId,
        dateStart: new Date(dto.dateStart),
        dateEnd: new Date(dto.dateEnd),
        maxTeams: dto.maxTeams ?? 10,
      },
      include: { venue: true },
    });
  }

  async findAll(query: { venueId?: string; status?: string }) {
    const where: { venueId?: string; status?: TournamentStatus } = {};
    if (query.venueId) where.venueId = query.venueId;
    if (query.status && Object.values(TournamentStatus).includes(query.status as TournamentStatus)) {
      where.status = query.status as TournamentStatus;
    }

    const rows = await this.prisma.tournament.findMany({
      where,
      include: {
        _count: { select: { teams: true } },
        matches: { where: { status: 'COUNTED' }, select: { teamId: true, attempt: true, score: true } },
        teams: { select: { id: true, name: true, attempt: true, disqualified: true } },
      },
      orderBy: { dateStart: 'desc' },
    });
    const roomIds = [...new Set(rows.flatMap((row) => row.roomIds))];
    const rooms = await this.prisma.room.findMany({ where: { id: { in: roomIds } }, select: { id: true, name: true } });
    return rows.map(({ matches, teams, ...row }) => ({
      ...row,
      rooms: row.roomIds.flatMap((id) => rooms.filter((room) => room.id === id)),
      leader: teams.filter((team) => !team.disqualified).map((team) => ({
        name: team.name, score: matches.filter((match) => match.teamId === team.id && match.attempt === team.attempt).reduce((sum, match) => sum + (match.score ?? 0), 0),
      })).filter((team) => team.score > 0).sort((a, b) => b.score - a.score)[0] ?? null,
    }));
  }

  async findOne(id: string, showPhone = false) {
    const tournament = await this.prisma.tournament.findUnique({
      where: { id },
      include: {
        venue: true,
        teams: {
          include: {
            members: { include: { user: { select: playerFields } } },
            _count: { select: { members: true } },
          },
        },
        results: { include: { user: { select: playerFields } } },
        matches: {
          orderBy: { createdAt: 'desc' },
          include: { room: { select: { name: true } }, team: { select: { name: true, attempt: true } } },
        },
      },
    });
    if (!tournament) throw new NotFoundException('Tournament not found');
    const visiblePlayer = (user: (typeof tournament.results)[number]['user']) => user && ({
      ...user,
      phone: showPhone ? user.phone : maskPhone(user.phone),
    });
    const rooms = await this.prisma.room.findMany({ where: { id: { in: tournament.roomIds } }, select: { id: true, name: true, type: true, engineRoomId: true } });
    return {
      ...tournament,
      rooms: tournament.roomIds.flatMap((id) => rooms.filter((room) => room.id === id).map((room) => ({ id: room.id, name: room.name, key: tournamentRoomKey(room) }))),
      teams: tournament.teams.map((team) => ({
        ...team,
        members: team.members.map((member) => ({ ...member, user: visiblePlayer(member.user) })),
      })),
      results: tournament.results.map((result) => ({ ...result, user: visiblePlayer(result.user) })),
    };
  }

  async update(id: string, dto: UpdateTournamentDto) {
    const saved = await this.prisma.tournament.findUnique({ where: { id } });
    if (!saved) throw new NotFoundException('Турнир не найден');
    if (new Date(dto.dateEnd ?? saved.dateEnd) < new Date(dto.dateStart ?? saved.dateStart) || dto.name?.trim() === '') {
      throw new BadRequestException('Проверьте название и даты турнира');
    }
    const roomIds = dto.roomIds === undefined ? undefined : await this.roomIds(saved.venueId, dto.roomIds);
    if ((dto.stage && dto.stage !== saved.stage) || (roomIds && [...roomIds].sort().join() !== [...saved.roomIds].sort().join())) {
      if (await this.prisma.tournamentMatch.count({ where: { tournamentId: id } })) {
        throw new ConflictException('Этап и комнаты можно менять до первого матча');
      }
    }
    return this.prisma.tournament.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(roomIds && { roomIds }),
        ...(dto.stage && { stage: dto.stage }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.dateStart !== undefined && { dateStart: new Date(dto.dateStart) }),
        ...(dto.dateEnd !== undefined && { dateEnd: new Date(dto.dateEnd) }),
        ...(dto.maxTeams !== undefined && { maxTeams: dto.maxTeams }),
        ...(dto.status !== undefined && { status: dto.status }),
      },
      include: { venue: true },
    });
  }

  async remove(id: string) {
    if (await this.prisma.tournamentMatch.count({ where: { tournamentId: id, status: { in: liveTournamentMatches } } })) {
      throw new ConflictException('Сначала завершите матчи турнира');
    }
    await this.findOne(id);
    return this.prisma.tournament.delete({ where: { id } });
  }
  private async roomIds(venueId: string, requested?: string[]) {
    if (!requested?.length) return [];
    const rooms = await this.prisma.room.findMany({ where: { venueId, id: { in: requested } } });
    if (rooms.length !== requested.length || rooms.some((room) => !tournamentRoomKey(room))) {
      throw new BadRequestException('Выберите турнирные комнаты этой площадки');
    }
    return requested;
  }

  private async lockTournament(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw`SELECT id FROM "tournaments" WHERE id = ${id} FOR UPDATE`;
    const tournament = await tx.tournament.findUnique({ where: { id } });
    if (!tournament) throw new NotFoundException('Турнир не найден');
    return tournament;
  }

  private async checkPlayers(tx: Prisma.TransactionClient, tournamentId: string, playerIds: string[]) {
    const absent = await tx.user.count({
      where: {
        id: { in: playerIds }, role: Role.USER, isActive: true, deletedAt: null, blockPermanent: false,
        OR: [{ blockedUntil: null }, { blockedUntil: { lte: new Date() } }],
      },
    });
    if (absent !== playerIds.length) throw new BadRequestException('Выберите действующие аккаунты игроков');
    if (await tx.tournamentMember.count({ where: { userId: { in: playerIds }, team: { tournamentId } } })) {
      throw new ConflictException('Игрок уже входит в команду этого турнира');
    }
  }

  createTeam(tournamentId: string, dto: CreateTournamentTeamDto) {
    return this.prisma.$transaction(async (tx) => {
      const tournament = await this.lockTournament(tx, tournamentId);
      if (tournament.status !== 'ACTIVE' && tournament.status !== 'UPCOMING') throw new BadRequestException('Регистрация закрыта');
      if (await tx.tournamentTeam.count({ where: { tournamentId } }) >= tournament.maxTeams) throw new ConflictException('Достигнут лимит команд');
      if (!dto.name.trim()) throw new BadRequestException('Введите название команды');
      await this.checkPlayers(tx, tournamentId, dto.playerIds);
      return tx.tournamentTeam.create({
        data: {
          tournamentId, name: dto.name.trim(), participantsCount: 4,
          members: { create: dto.playerIds.map((userId, index) => ({ userId, isCaptain: index === 0 })) },
        },
      });
    });
  }

  async changeTeam(tournamentId: string, teamId: string, actorId: string, action: 'reset' | 'disqualify' | TournamentSubstitutionDto) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockTournament(tx, tournamentId);
      const team = await tx.tournamentTeam.findFirst({ where: { id: teamId, tournamentId }, include: { members: true } });
      if (!team) throw new NotFoundException('Команда не найдена');
      if (await tx.tournamentMatch.count({ where: { teamId, status: { in: liveTournamentMatches } } })) {
        throw new ConflictException('Изменения доступны между матчами');
      }
      if (typeof action === 'string') {
        await tx.tournamentTeam.update({ where: { id: teamId }, data: action === 'reset' ? { attempt: { increment: 1 } } : { disqualified: true } });
      } else {
        const member = team.members.find((row) => row.userId === action.outUserId);
        if (!member || team.disqualified) throw new BadRequestException('Нельзя заменить игрока');
        await this.checkPlayers(tx, tournamentId, [action.inUserId]);
        await tx.tournamentMember.update({ where: { id: member.id }, data: { userId: action.inUserId } });
      }
      await tx.auditLog.create({ data: { actorId, action: typeof action === 'string' ? `tournament_team_${action}` : 'tournament_team_substitute', entity: 'tournament_team', entityId: teamId, detail: JSON.stringify(action) } });
      return { ok: true };
    });
  }

  prepareMatch(tournamentId: string, dto: PrepareTournamentMatchDto, actorId: string, role: Role) {
    return this.prisma.$transaction(async (tx) => {
      const tournament = await this.lockTournament(tx, tournamentId);
      if (role !== Role.ADMIN && !await tx.staffVenue.count({ where: { userId: actorId, venueId: tournament.venueId } })) {
        throw new ForbiddenException('Матч доступен сотруднику этой площадки');
      }
      if (tournament.status !== 'ACTIVE') throw new BadRequestException('Сначала активируйте турнир');
      if (!tournament.roomIds.includes(dto.roomId)) throw new BadRequestException('Комната не входит в турнир');
      const room = await tx.room.findFirst({ where: { id: dto.roomId, venueId: tournament.venueId } });
      const key = room && tournamentRoomKey(room);
      if (!room || !key) throw new BadRequestException('Для комнаты нет турнирного набора');
      await tx.$queryRaw`SELECT id FROM "rooms" WHERE id = ${room.id} FOR UPDATE`;
      const team = await tx.tournamentTeam.findFirst({
        where: { id: dto.teamId, tournamentId, disqualified: false },
        include: { members: { orderBy: [{ isCaptain: 'desc' }, { id: 'asc' }], include: { user: { select: { id: true, nickname: true, isActive: true, deletedAt: true, blockPermanent: true, blockedUntil: true } } } } },
      });
      if (!team || team.members.length !== 4 || team.members.some(({ user }) => !user.isActive || user.deletedAt || user.blockPermanent || (user.blockedUntil && user.blockedUntil > new Date()))) {
        throw new BadRequestException('Нужны четыре действующих аккаунта команды');
      }
      if (await tx.gameSession.count({ where: { roomId: room.id, status: { in: ['PENDING', 'ACTIVE'] } } }) ||
          await tx.tournamentMatch.count({ where: { status: { in: liveTournamentMatches }, OR: [{ roomId: room.id }, { teamId: team.id }] } })) {
        throw new ConflictException('Комната или команда уже заняты');
      }
      const counted = await tx.tournamentMatch.findMany({ where: { teamId: team.id, attempt: team.attempt, status: 'COUNTED' } });
      if (counted.some((match) => match.roomId === room.id)) throw new ConflictException('Результат в этой комнате уже засчитан');
      const first = counted.find((match) => match.finishedAt)?.finishedAt;
      const dayKey = (value: Date) => new Date(value.getTime() + 5 * 3600000).toISOString().slice(0, 10);
      if (first && dayKey(first) !== dayKey(new Date())) throw new BadRequestException('Команда проходит все комнаты в один день. Владелец может сбросить попытку.');
      const roster = team.members.map(({ user }) => ({ player_id: user.id, nickname: user.nickname.slice(0, 32) }));
      const setId = `${key}_${tournament.stage}_v1`;
      const match = await tx.tournamentMatch.create({
        data: { tournamentId, teamId: team.id, roomId: room.id, attempt: team.attempt, stage: tournament.stage, setId, roster },
      });
      await tx.roomAgentCommand.create({ data: {
        roomId: room.id, type: 'room_api.tournament_put',
        payload: { ...roomApiCall('PUT', '/lobby/tournament', { tournament_id: tournamentId, stage: match.stage, match_id: match.id, set_id: setId, team: roster }), match_id: match.id },
      } });
      return match;
    });
  }

  async commandMatch(matchId: string, action: 'start' | 'abort', actorId: string, role: Role) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "tournament_matches" WHERE id = ${matchId} FOR UPDATE`;
      const match = await tx.tournamentMatch.findUnique({ where: { id: matchId }, include: { tournament: true } });
      if (!match) throw new NotFoundException('Матч не найден');
      if (role !== Role.ADMIN && !await tx.staffVenue.count({ where: { userId: actorId, venueId: match.tournament.venueId } })) {
        throw new ForbiddenException('Матч доступен сотруднику этой площадки');
      }
      if (action === 'start' ? match.status !== 'PREPARED' : !liveTournamentMatches.includes(match.status)) {
        throw new BadRequestException('Матч уже изменился. Обновите страницу.');
      }
      const type = action === 'start' ? 'room_api.tournament_start' : 'room_api.tournament_delete';
      const pending = await tx.roomAgentCommand.findFirst({ where: { roomId: match.roomId, deliveredAt: null, type, payload: { path: ['match_id'], equals: match.id } } });
      if (!pending) await tx.roomAgentCommand.create({ data: {
        roomId: match.roomId, type,
        payload: { ...roomApiCall(action === 'start' ? 'POST' : 'DELETE', action === 'start' ? '/lobby/tournament/start' : match.status === 'PLAYING' ? '/lobby/tournament?abort=1' : '/lobby/tournament'), match_id: match.id },
      } });
      return { ok: true };
    });
  }
}


