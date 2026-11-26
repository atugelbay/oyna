import { Controller, Delete, ForbiddenException, Get, Header, NotFoundException, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { RatingService } from './rating.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards';
import { CurrentUser, Roles } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';

@ApiTags('Rating')
@Controller()
export class RatingController {
  constructor(
    private rating: RatingService,
    private prisma: PrismaService,
  ) {}

  @Get('rating')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OPERATOR, Role.MANAGER, Role.ADMIN)
  crmRating(
    @Query('period') period?: string,
    @Query('date') date?: string,
    @Query('month') month?: string,
    @Query('year') year?: string,
    @Query('room') room?: string,
    @Query('venueId') venueId?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
  ) {
    return this.rating.board({
      period,
      date,
      month,
      year,
      room,
      venueId,
      limit: limit ? parseInt(limit, 10) : 50,
      q,
    });
  }

  @Get('tv/rating')
  @Header('Cache-Control', 'no-store')
  async tv(
    @Query('point') point?: string,
    @Query('key') key?: string,
    @Query('room') room?: string,
  ) {
    if (!point || !key) throw new ForbiddenException('Требуется действующая ссылка на ТВ-экран');
    const screens = await this.prisma.tvScreen.findMany({ where: { venueId: point } });
    let screen = null as (typeof screens)[number] | null;
    for (const row of screens) {
      if (await bcrypt.compare(key, row.keyHash)) {
        screen = row;
        break;
      }
    }
    if (!screen) throw new ForbiddenException('Ссылка на ТВ-экран отозвана или недействительна');
    const [day, month, year, kings] = await Promise.all([
      this.rating.board({ period: 'day', venueId: point, room: room || 'all', limit: screen.topN }),
      this.rating.board({ period: 'month', venueId: point, room: room || 'all', limit: screen.topN }),
      this.rating.board({ period: 'year', venueId: point, room: room || 'all', limit: screen.topN }),
      this.rating.kings({ period: 'day', venueId: point }),
    ]);
    const strip = (board: Awaited<ReturnType<RatingService['board']>>) => ({
      ...board,
      items: board.items.map(({ userId: _id, ...rest }) => rest),
    });
    return {
      seconds: screen.seconds,
      topN: screen.topN,
      sponsorOn: screen.sponsorOn,
      sponsorText: screen.sponsorText,
      ticker: screen.ticker,
      day: strip(day),
      month: strip(month),
      year: strip(year),
      kings,
      qr: 'https://oyna.pro/leaderboard',
    };
  }

  @Post('venues/:venueId/tv-key')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  async issueTvKey(
    @Param('venueId', ParseUUIDPipe) venueId: string,
    @CurrentUser('id') actorId: string,
  ) {
    const key = randomBytes(24).toString('hex');
    const keyHash = await bcrypt.hash(key, 10);
    const screen = await this.prisma.$transaction(async (tx) => {
      // Сериализуем выпуск и отзыв ссылок для одной точки.
      const venue = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM venues WHERE id = ${venueId} FOR UPDATE`;
      if (!venue.length) throw new NotFoundException('Точка не найдена');
      const previous = await tx.tvScreen.findFirst({ where: { venueId }, orderBy: { createdAt: 'desc' } });
      await tx.tvScreen.deleteMany({ where: { venueId } });
      const screen = await tx.tvScreen.create({
        data: {
          venueId,
          keyHash,
          ...(previous && {
            seconds: previous.seconds,
            topN: previous.topN,
            sponsorOn: previous.sponsorOn,
            sponsorText: previous.sponsorText,
            ticker: previous.ticker,
          }),
        },
      });
      await tx.auditLog.create({
        data: { actorId, action: 'tv_key', entity: 'tv_screen', entityId: screen.id },
      });
      return screen;
    });
    return {
      url: `https://oyna.pro/tv/rating?point=${venueId}&key=${key}`,
      screenId: screen.id,
    };
  }

  @Delete('venues/:venueId/tv-key')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  async revokeTvKey(
    @Param('venueId', ParseUUIDPipe) venueId: string,
    @CurrentUser('id') actorId: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const venue = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM venues WHERE id = ${venueId} FOR UPDATE`;
      if (!venue.length) throw new NotFoundException('Точка не найдена');
      const { count } = await tx.tvScreen.deleteMany({ where: { venueId } });
      if (count) {
        await tx.auditLog.create({
          data: { actorId, action: 'tv_key_revoked', entity: 'venue', entityId: venueId },
        });
      }
    });
    return { revoked: true };
  }
}
