import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRoomDto, RoomSessionDto } from './dto/create-room.dto';
import { UpdateRoomDto } from './dto/update-room.dto';

@Injectable()
export class RoomsService {
  constructor(private prisma: PrismaService) {}

  async create(dto: CreateRoomDto) {
    const { setupSessions, ...values } = dto;
    const room = await this.prisma.$transaction(async (tx) => {
      const row = await tx.room.create({ data: values, include: { venue: true } });
      if (setupSessions) await this.saveSessions(tx, row.id, setupSessions);
      return row;
    });
    const { stationApiKeyHash, ...rest } = room;
    return { ...rest, hasStationApiKey: Boolean(stationApiKeyHash) };
  }

  async findByVenue(venueId: string) {
    const rooms = await this.prisma.room.findMany({
      where: { venueId },
      include: {
        modes: true,
        sessions: {
          where: { status: { in: ['ACTIVE', 'PENDING'] } },
          include: {
            players: {
              include: { user: { select: { id: true, nickname: true } } },
            },
          },
          take: 1,
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { name: 'asc' },
    });

    return rooms.map((room) => {
      const activeSession = room.sessions[0];
      let status: 'free' | 'occupied' | 'waiting' = 'free';
      let playerNickname: string | undefined;
      let playerId: string | undefined;

      if (activeSession) {
        status = activeSession.status === 'ACTIVE' ? 'occupied' : 'waiting';
        const firstPlayer = activeSession.players[0]?.user;
        if (firstPlayer) {
          playerNickname = firstPlayer.nickname;
          playerId = firstPlayer.id;
        }
      }

      const { sessions, stationApiKeyHash, ...roomData } = room;
      return {
        ...roomData,
        hasStationApiKey: Boolean(stationApiKeyHash),
        status,
        playerNickname,
        playerId,
      };
    });
  }

  async findOne(id: string) {
    const room = await this.prisma.room.findUnique({
      where: { id },
      include: { venue: true, modes: true },
    });
    if (!room) throw new NotFoundException('Комната не найдена');
    const { stationApiKeyHash, ...rest } = room;
    return { ...rest, hasStationApiKey: Boolean(stationApiKeyHash) };
  }

  async update(id: string, dto: UpdateRoomDto) {
    const { setupSessions, ...values } = dto;
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "rooms" WHERE id = ${id} FOR UPDATE`;
      if (!await tx.room.count({ where: { id } })) throw new NotFoundException('Комната не найдена');
      if (setupSessions) await this.saveSessions(tx, id, setupSessions);
      const room = await tx.room.update({ where: { id }, data: values, include: { venue: true, modes: true } });
      const { stationApiKeyHash, ...rest } = room;
      return { ...rest, hasStationApiKey: Boolean(stationApiKeyHash) };
    });
  }

  private async saveSessions(tx: Prisma.TransactionClient, roomId: string, requested: RoomSessionDto[]) {
    const names = requested.map(({ name }) => name.trim());
    if (names.some((name) => !name) || new Set(names).size !== names.length) {
      throw new BadRequestException('Названия сеансов должны быть заполнены и различаться');
    }
    const existing = await tx.gameMode.findMany({
      where: { roomId },
      include: { _count: { select: { sessions: true, scores: true } } },
    });
    const config = (mode: (typeof existing)[number]) =>
      mode.config && typeof mode.config === 'object' && !Array.isArray(mode.config) ? mode.config : {};
    const remove = existing.filter((mode) => !names.includes(mode.name));
    if (remove.some((mode) => mode._count.sessions || mode._count.scores || config(mode).mode_id || config(mode).modeId)) {
      throw new BadRequestException('Сеанс с историей или режимом моноблока удалить нельзя');
    }
    if (remove.length) await tx.gameMode.deleteMany({ where: { id: { in: remove.map((mode) => mode.id) } } });
    for (const [sortOrder, row] of requested.entries()) {
      const name = row.name.trim();
      const current = existing.filter((mode) => mode.name === name);
      const settings = { durationSeconds: row.minutes * 60, sortOrder };
      if (current.length) {
        for (const mode of current) {
          const old = config(mode);
          if (old.mode_id || old.modeId || (old.durationSeconds === settings.durationSeconds && old.sortOrder === sortOrder)) continue;
          await tx.gameMode.update({ where: { id: mode.id }, data: { config: { ...old, ...settings } as Prisma.InputJsonObject } });
        }
      } else {
        await tx.gameMode.createMany({ data: (['COOP', 'FFA'] as const).map((type) => ({ roomId, name, type, config: settings })) });
      }
    }
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.room.delete({ where: { id } });
  }

  async setStationApiKey(roomId: string, plainKey: string) {
    await this.findOne(roomId);
    const stationApiKeyHash = await bcrypt.hash(plainKey, 12);
    return this.prisma.room.update({
      where: { id: roomId },
      data: { stationApiKeyHash },
      select: { id: true, name: true },
    });
  }
}


