import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sessionOutcome } from './session-outcome';
import { compensationNote, unplayedMinutes, validateCompensation } from './compensation-rules';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { BookingStatus, MinuteKind, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MinuteLedgerService } from '../ledger/minute-ledger.service';
import {
  addDays,
  almatyDate,
  almatyParts,
  birthdayAmount,
  planRatePercent,
  splitByShifts,
  teambuildingAmount,
  type LoyaltyTier,
} from '../domain/rules';
import { dictionaryEntries, dictionaryKey, type DictionaryGroup } from '../settings/crm-dictionaries';
import { LoyaltyService } from '../loyalty/loyalty.service';

@Injectable()
export class OpsService {
  constructor(
    private prisma: PrismaService,
    private ledger: MinuteLedgerService,
    private loyalty: LoyaltyService,
  ) {}

  sources() {
    return this.prisma.clientSource.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } });
  }

  async dictionary(group: DictionaryGroup) {
    return (await dictionaryEntries(this.prisma, group)).filter((row) => row.active);
  }

  async saveDictionary(group: DictionaryGroup, actorId: string, input?: { label?: unknown; description?: unknown }, id?: string) {
    const original = id && (await this.dictionary(group)).find((row) => row.id === id);
    if (id && !original) throw new NotFoundException('Значение не найдено');
    const label = input ? (typeof input.label === 'string' ? input.label.trim() : '') : original && original.label;
    const description = input ? (typeof input.description === 'string' ? input.description.trim() : '') : original && original.description;
    if (!label || label.length > 120 || (description && description.length > 300)) {
      throw new BadRequestException('Укажите название до 120 символов и пояснение до 300 символов');
    }
    if (input && (await this.dictionary(group)).some((row) => row.id !== id && row.label.toLowerCase() === label.toLowerCase())) {
      throw new BadRequestException('Такое название уже есть');
    }
    return this.prisma.$transaction(async (tx) => {
      const entry = { id: id ?? randomUUID(), label, description: description || '', active: Boolean(input) };
      if (group === 'sources') {
        if (id) await tx.clientSource.update({ where: { id }, data: { label, active: entry.active } });
        else {
          const last = await tx.clientSource.aggregate({ _max: { sortOrder: true } });
          await tx.clientSource.create({ data: { id: entry.id, code: entry.id, label, sortOrder: (last._max.sortOrder ?? 0) + 1 } });
        }
      }
      const key = dictionaryKey(group, entry.id);
      const value = JSON.stringify(entry);
      await tx.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      await tx.auditLog.create({ data: { actorId, action: input ? id ? 'dictionary_update' : 'dictionary_create' : 'dictionary_remove',
        entity: group, entityId: entry.id, detail: entry.label } });
      return entry;
    });
  }

  async createBooking(input: {
    venueId: string;
    type: 'BIRTHDAY' | 'TEAMBUILDING';
    startsAt: string;
    endsAt?: string;
    roomId?: string;
    contactName: string;
    contactPhone: string;
    packageName: string;
    packageMinutes: number;
    packagePrice: number;
    people: number;
    pricePerPerson?: number;
    prepayTenge?: number;
    broughtById?: string;
    sourceCode: string;
    comment?: string;
    actorId: string;
  }) {
    if (!input.sourceCode) throw new BadRequestException('Укажите, откуда узнали');
    if (input.type === 'BIRTHDAY' && input.people < 6) throw new BadRequestException('День рождения — от 6 человек');
    if (input.type === 'TEAMBUILDING' && (input.people < 6 || input.people > 20)) {
      throw new BadRequestException('Тимбилдинг — от 6 до 20 человек');
    }
    const amount =
      input.type === 'BIRTHDAY'
        ? birthdayAmount(input.packagePrice, input.people)
        : teambuildingAmount(input.pricePerPerson ?? input.packagePrice, input.people);
    const { startsAt, endsAt } = this.bookingTimes(input.startsAt, input.endsAt);
    if (input.roomId && !endsAt) throw new BadRequestException('Укажите время окончания брони');
    const near = input.roomId ? null : await this.prisma.booking.findFirst({
      where: {
        venueId: input.venueId,
        status: { notIn: ['CANCELLED', 'NO_SHOW'] },
        startsAt: { gte: new Date(startsAt.getTime() - 2 * 3600000), lte: new Date(startsAt.getTime() + 2 * 3600000) },
      },
    });
    const booking = await this.prisma.$transaction(async (tx) => {
      if (input.roomId && endsAt) await this.checkBookingSlot(tx, input.venueId, input.roomId, startsAt, endsAt);
      return tx.booking.create({
        data: {
          venueId: input.venueId,
          type: input.type,
          startsAt,
          endsAt,
          roomId: input.roomId || null,
          contactName: input.contactName,
          contactPhone: input.contactPhone,
          packageName: input.packageName,
          packageMinutes: input.packageMinutes,
          priceLocked: input.type === 'BIRTHDAY' ? input.packagePrice : input.pricePerPerson ?? input.packagePrice,
          people: input.people,
          amountTenge: amount,
          prepayTenge: input.prepayTenge ?? 0,
          broughtById: input.broughtById || input.actorId,
          sourceCode: input.sourceCode,
          comment: input.comment,
          createdById: input.actorId,
          status: 'NEW',
        },
      });
    });
    return { booking, overlapWarning: near ? `Рядом уже есть бронь ${near.contactName}` : null };
  }

  private bookingTimes(start: string, end?: string) {
    const startsAt = typeof start === 'string' ? parseAlmatyInput(start) : new Date(NaN);
    const endsAt = typeof end === 'string' && end ? parseAlmatyInput(end) : null;
    if (!Number.isFinite(startsAt.getTime()) ||
        (endsAt && !(endsAt.getTime() > startsAt.getTime()))) {
      throw new BadRequestException('Укажите корректное время начала и окончания брони');
    }
    return { startsAt, endsAt };
  }

  private async checkBookingSlot(
    tx: Prisma.TransactionClient, venueId: string, roomId: string, startsAt: Date, endsAt: Date, excludeId?: string,
  ) {
    // Serialize concurrent creates and moves to the same room before checking overlap.
    const room = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM rooms WHERE id = ${roomId} AND "venueId" = ${venueId} FOR UPDATE
    `;
    if (room.length === 0) throw new BadRequestException('Комната недоступна в выбранной точке');
    const overlap = await tx.booking.findFirst({
      where: {
        roomId,
        id: excludeId ? { not: excludeId } : undefined,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        status: { notIn: ['CANCELLED', 'NO_SHOW'] },
      },
      select: { id: true },
    });
    if (overlap) throw new BadRequestException('Комната уже занята в это время');
  }

  async updateBookingSchedule(id: string, input: { roomId?: string; startsAt: string; endsAt?: string; comment?: string }) {
    const { startsAt, endsAt } = this.bookingTimes(input.startsAt, input.endsAt);
    if (input.roomId && !endsAt) throw new BadRequestException('Укажите время окончания брони');
    return this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({ where: { id }, select: { venueId: true } });
      if (!booking) throw new NotFoundException('Бронь не найдена');
      if (input.roomId && endsAt) await this.checkBookingSlot(tx, booking.venueId, input.roomId, startsAt, endsAt, id);
      return tx.booking.update({
        where: { id },
        data: { startsAt, endsAt, roomId: input.roomId || null, comment: input.comment?.trim() || null },
      });
    });
  }

  async listBookings(venueId: string | undefined, from?: string, to?: string) {
    const rows = await this.prisma.booking.findMany({
      where: {
        ...(venueId ? { venueId } : {}),
        ...(to ? { startsAt: { lte: new Date(to) } } : {}),
        ...(from ? { OR: [{ startsAt: { gte: new Date(from) } }, { endsAt: { gt: new Date(from) } }] } : {}),
      },
      include: { participants: true },
      orderBy: { startsAt: 'asc' },
    });
    const ids = [...new Set(rows.flatMap((row) => [row.broughtById, row.createdById]))];
    const employees = ids.length ? await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, nickname: true },
    }) : [];
    const names = new Map(employees.map((user) => [user.id, user.name || user.nickname]));
    return rows.map((row) => ({ ...row, broughtByName: names.get(row.broughtById), createdByName: names.get(row.createdById) }));
  }

  upcoming(venueId?: string) {
    const now = new Date();
    const until = new Date(now.getTime() + 36 * 3600000);
    return this.prisma.booking.findMany({
      where: {
        ...(venueId ? { venueId } : {}),
        startsAt: { gte: new Date(now.getTime() - 12 * 3600000), lte: until },
        status: { notIn: ['CANCELLED', 'NO_SHOW', 'COMPLETED'] },
      },
      orderBy: { startsAt: 'asc' },
    });
  }

  async setBookingStatus(id: string, status: BookingStatus, actorRole: Role, reason?: string) {
    if ((status === 'CANCELLED' || status === 'NO_SHOW') && actorRole !== Role.ADMIN) {
      throw new ForbiddenException('Отменить бронь может только владелец');
    }
    const booking = await this.prisma.booking.findUnique({ where: { id } });
    if (!booking) throw new NotFoundException('Бронь не найдена');
    return this.prisma.booking.update({
      where: { id },
      data: {
        status,
        comment: reason ? `${booking.comment ?? ''} | ${reason}` : booking.comment,
      },
    });
  }

  async resizeBooking(id: string, people: number, actorRole: Role) {
    const booking = await this.prisma.booking.findUnique({ where: { id } });
    if (!booking) throw new NotFoundException('Бронь не найдена');
    const amount =
      booking.type === 'BIRTHDAY'
        ? birthdayAmount(booking.priceLocked, people)
        : teambuildingAmount(booking.priceLocked, people);
    if (amount < booking.prepayTenge && actorRole !== Role.ADMIN) {
      throw new BadRequestException('Сумма не может стать меньше предоплаты');
    }
    return this.prisma.booking.update({
      where: { id },
      data: { people, amountTenge: amount },
    });
  }

  async addParticipant(bookingId: string, input: { userId?: string; isGuest?: boolean; role?: 'BIRTHDAY_PERSON' | 'ORGANIZER' | 'PLAYER'; displayName?: string }) {
    if (input.isGuest && (input.role === 'BIRTHDAY_PERSON' || input.role === 'ORGANIZER')) {
      throw new BadRequestException('Именинник и организатор должны быть с аккаунтом');
    }
    if (!input.isGuest && !input.userId) throw new BadRequestException('Выберите игрока или «Гость»');
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId }, include: { participants: true } });
    if (!booking) throw new NotFoundException('Бронь не найдена');
    if (input.userId && booking.participants.some((p) => p.userId === input.userId)) {
      throw new BadRequestException('Игрок уже в списке');
    }
    if ((input.role === 'BIRTHDAY_PERSON' || input.role === 'ORGANIZER') && booking.participants.some((p) => p.role === input.role)) {
      throw new BadRequestException(input.role === 'BIRTHDAY_PERSON' ? 'Именинник уже выбран' : 'Организатор уже выбран');
    }
    if (input.isGuest && !input.displayName) {
      const guests = booking.participants.filter((p) => p.isGuest).length;
      input.displayName = `Гость ${guests + 1}`;
    }
    return this.prisma.bookingParticipant.create({
      data: {
        bookingId,
        userId: input.userId,
        isGuest: !!input.isGuest,
        role: input.role ?? 'PLAYER',
        displayName: input.displayName,
      },
    });
  }

  async removeParticipant(bookingId: string, participantId: string) {
    const row = await this.prisma.bookingParticipant.findUnique({ where: { id: participantId } });
    if (!row || row.bookingId !== bookingId) throw new NotFoundException('Участник не найден');
    if (row.creditedAt) throw new BadRequestException('Минуты уже начислены — убрать нельзя');
    await this.prisma.bookingParticipant.delete({ where: { id: participantId } });
    return { ok: true };
  }

  async creditBooking(bookingId: string, actorId: string, actorRole?: Role) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { participants: true },
    });
    if (!booking) throw new NotFoundException('Бронь не найдена');
    if (booking.status === 'CANCELLED' || booking.status === 'NO_SHOW') {
      throw new BadRequestException('Бронь отменена');
    }
    // Минуты — после оплаты: сначала «Принять доплату» в Кассе
    if (booking.paidTenge < booking.amountTenge && actorRole !== Role.ADMIN) {
      throw new BadRequestException(
        `Бронь оплачена не полностью: остаток ${booking.amountTenge - booking.paidTenge} ₸. Примите доплату в Кассе`,
      );
    }
    const seconds = booking.packageMinutes * 60;
    if (seconds % 600 !== 0) throw new BadRequestException('Пакет должен быть кратен 10 минутам');
    const credited: string[] = [];
    for (const person of booking.participants) {
      if (!person.userId || person.isGuest || person.creditedAt) continue;
      const user = await this.prisma.user.findUnique({ where: { id: person.userId } });
      if (!user) continue;
      await this.ledger.credit({
        userId: person.userId,
        seconds,
        kind: MinuteKind.PAID,
        source: 'booking',
        reason: `Пакет брони ${booking.packageName}`,
        idempotencyKey: `booking:${booking.id}:${person.userId}`,
        createdById: actorId,
        tier: user.loyaltyStatus as LoyaltyTier,
      });
      if (person.role === 'BIRTHDAY_PERSON') {
        await this.loyalty.birthdayBonus(person.userId, booking.id, booking.startsAt);
      }
      if (person.role === 'ORGANIZER') {
        await this.ledger.credit({
          userId: person.userId,
          seconds: 1200,
          kind: MinuteKind.BONUS,
          source: 'organizer',
          reason: 'Бонус организатора тимбилдинга',
          idempotencyKey: `organizer:${booking.id}`,
          tier: user.loyaltyStatus as LoyaltyTier,
        });
      }
      await this.prisma.bookingParticipant.update({
        where: { id: person.id },
        data: { creditedAt: new Date() },
      });
      credited.push(person.userId);
    }
    return { credited };
  }

  async addExpense(input: {
    venueId: string;
    occurredOn: string;
    amountTenge: number;
    category: string;
    article: string;
    comment?: string;
    payMethod: 'CASH_REGISTER' | 'BANK' | 'OWNER_CARD';
    actorId: string;
  }) {
    return this.prisma.expense.create({
      data: {
        venueId: input.venueId,
        occurredOn: new Date(input.occurredOn),
        amountTenge: input.amountTenge,
        category: input.category,
        article: input.article,
        comment: input.comment,
        payMethod: input.payMethod,
        createdById: input.actorId,
      },
    });
  }

  listExpenses(venueId?: string, from?: string, to?: string) {
    return this.prisma.expense.findMany({
      where: {
        cancelledAt: null,
        ...(venueId ? { venueId } : {}),
        ...(from || to
          ? { occurredOn: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } }
          : {}),
      },
      orderBy: { occurredOn: 'desc' },
    });
  }

  async pnl(venueId: string, year: number) {
    const sales = await this.prisma.sale.findMany({
      where: { venueId, status: 'COMPLETED', createdAt: { gte: new Date(Date.UTC(year, 0, 1) - 5 * 3600000), lt: new Date(Date.UTC(year + 1, 0, 1) - 5 * 3600000) } },
    });
    const expenses = await this.prisma.expense.findMany({
      where: { venueId, cancelledAt: null, occurredOn: { gte: new Date(`${year}-01-01`), lt: new Date(`${year + 1}-01-01`) } },
    });
    const plans = await this.prisma.monthlyPlan.findMany({ where: { venueId, year }, select: { month: true, planTenge: true } });
    const plansByMonth = new Map(plans.map((plan) => [plan.month, plan.planTenge]));
    const months: {
      month: number;
      revenue: number;
      expenses: number;
      profit: number;
      margin: number;
      plan: number;
      running: number;
      barterSales: number;
      barterMinutes: number;
    }[] = [];
    let running = 0;
    for (let m = 1; m <= 12; m++) {
      const inMonth = sales.filter(
        (s) => almatyParts(s.createdAt).month === m && almatyParts(s.createdAt).year === year,
      );
      // Бартер в выручку не входит, показывается отдельной строкой
      const barter = inMonth.filter((s) => s.isBarter);
      const revenue = inMonth.filter((s) => !s.isBarter).reduce((sum, s) => sum + s.totalTenge - s.refundTenge, 0);
      const spent = expenses
        .filter((e) => almatyParts(e.occurredOn).month === m)
        .reduce((sum, e) => sum + e.amountTenge, 0);
      const profit = revenue - spent;
      running += profit;
      months.push({
        month: m,
        revenue,
        expenses: spent,
        plan: plansByMonth.get(m) ?? 0,
        profit,
        margin: revenue ? Math.round((profit / revenue) * 100) : 0,
        running,
        barterSales: barter.length,
        barterMinutes: barter.reduce((sum, s) => sum + s.minutesCredited, 0),
      });
    }
    return { year, months };
  }

  async roomRevenue(venueId: string, from: string, to: string) {
    const start = new Date(from);
    const end = new Date(to);
    const sales = await this.prisma.sale.aggregate({
      where: { venueId, status: 'COMPLETED', createdAt: { gte: start, lte: end }, minutesCredited: { gt: 0 } },
      _sum: { totalTenge: true, minutesCredited: true },
    });
    const other = await this.prisma.sale.aggregate({
      where: { venueId, status: 'COMPLETED', createdAt: { gte: start, lte: end }, minutesCredited: 0 },
      _sum: { totalTenge: true },
    });
    const sessions = await this.prisma.gameSession.findMany({
      where: { venueId, startTime: { gte: start, lte: end }, deductedSeconds: { gt: 0 }, isTournament: false },
      include: { room: { select: { name: true, engineRoomId: true } } },
    });
    const played = new Map<string, { name: string; minutes: number; sessions: number }>();
    for (const session of sessions) {
      const key = session.roomId;
      const row = played.get(key) ?? { name: session.room.name, minutes: 0, sessions: 0 };
      row.minutes += Math.round(session.deductedSeconds / 60);
      row.sessions += 1;
      played.set(key, row);
    }
    const totalMinutes = [...played.values()].reduce((s, r) => s + r.minutes, 0);
    const minuteRevenue = sales._sum.totalTenge ?? 0;
    const rooms = [...played.entries()].map(([id, row]) => ({
      roomId: id,
      name: row.name,
      minutes: row.minutes,
      sessions: row.sessions,
      revenue: totalMinutes ? Math.round((minuteRevenue * row.minutes) / totalMinutes) : 0,
      share: totalMinutes ? Math.round((row.minutes / totalMinutes) * 100) : 0,
    }));
    return {
      rooms,
      nonGameRevenue: other._sum.totalTenge ?? 0,
      minuteRevenue,
    };
  }

  async issueCertificate(input: { venueId: string; title: string; minutes: number; priceTenge: number; actorId: string; saleId?: string }) {
    if (input.minutes % 10 !== 0) throw new BadRequestException('Номинал кратен 10 минутам');
    const code = randomBytes(4).toString('hex').toUpperCase();
    return this.prisma.giftCertificate.create({
      data: {
        venueId: input.venueId,
        code,
        title: input.title,
        minutes: input.minutes,
        priceTenge: input.priceTenge,
        saleId: input.saleId,
        activateBy: addDays(new Date(), 90),
        createdById: input.actorId,
      },
    });
  }

  async activateCertificate(code: string, userId: string, actorId: string) {
    const cert = await this.prisma.giftCertificate.findUnique({ where: { code: code.trim().toUpperCase() } });
    if (!cert) throw new NotFoundException('Сертификат не найден');
    if (cert.status === 'ACTIVATED') throw new BadRequestException('Сертификат уже активирован');
    if (cert.activateBy.getTime() < Date.now() || cert.status === 'EXPIRED') {
      await this.prisma.giftCertificate.update({ where: { id: cert.id }, data: { status: 'EXPIRED' } });
      throw new BadRequestException('Срок активации истёк');
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('Игрок не найден');
    await this.ledger.credit({
      userId,
      seconds: cert.minutes * 60,
      kind: MinuteKind.PAID,
      source: 'certificate',
      reason: `Сертификат ${cert.code}`,
      idempotencyKey: `certificate:${cert.id}`,
      createdById: actorId,
      tier: user.loyaltyStatus as LoyaltyTier,
    });
    return this.prisma.giftCertificate.update({
      where: { id: cert.id },
      data: { status: 'ACTIVATED', activatedAt: new Date(), activatedFor: userId },
    });
  }

  async schedule(input: { venueId: string; userId: string; startsAt: string; endsAt: string; actorId: string }) {
    return this.prisma.staffSchedule.create({
      data: {
        venueId: input.venueId,
        userId: input.userId,
        startsAt: parseAlmatyInput(input.startsAt),
        endsAt: parseAlmatyInput(input.endsAt),
      },
    });
  }

  mySchedule(userId: string) {
    return this.prisma.staffSchedule.findMany({
      where: { userId, startsAt: { gte: new Date(Date.now() - 2 * 86400000) } },
      orderBy: { startsAt: 'asc' },
    });
  }

  async attendance(venueId: string, from: string, to: string) {
    const rows = await this.prisma.staffSchedule.findMany({
      where: { venueId, startsAt: { gte: new Date(from), lte: new Date(to) } },
      orderBy: { startsAt: 'asc' },
    });
    return rows.map((row) => {
      const late = row.arrivedAt ? row.arrivedAt.getTime() - row.startsAt.getTime() > 10 * 60 * 1000 : !row.arrivedAt && row.endsAt.getTime() < Date.now();
      return { ...row, late, missed: !row.arrivedAt && row.endsAt.getTime() < Date.now() };
    });
  }

  async requestPhoneChange(input: { userId: string; newPhone: string; reason: string; actorId: string }) {
    const taken = await this.prisma.user.findUnique({ where: { phone: input.newPhone } });
    if (taken) throw new BadRequestException('Номер уже есть в базе — это объединение, его делает владелец');
    return this.prisma.phoneChangeRequest.create({
      data: {
        userId: input.userId,
        newPhone: input.newPhone,
        reason: input.reason,
        requestedBy: input.actorId,
      },
    });
  }

  async approvePhoneChange(id: string, actorId: string) {
    const req = await this.prisma.phoneChangeRequest.findUnique({ where: { id } });
    if (!req || req.status !== 'PENDING') throw new BadRequestException('Заявка не найдена');
    const user = await this.prisma.user.findUnique({ where: { id: req.userId } });
    if (!user) throw new NotFoundException('Игрок не найден');
    const phoneHash = createHash('sha256').update(user.phone).digest('hex');
    await this.prisma.user.update({
      where: { id: user.id },
      data: { phone: req.newPhone, phoneHash },
    });
    return this.prisma.phoneChangeRequest.update({
      where: { id },
      data: { status: 'APPROVED', decidedBy: actorId, decidedAt: new Date() },
    });
  }

  async blockUser(input: { userId: string; reason: string; until?: string; permanent?: boolean; actorId: string }) {
    return this.prisma.user.update({
      where: { id: input.userId },
      data: {
        blockReason: input.reason,
        blockPermanent: !!input.permanent,
        blockedUntil: input.permanent ? null : input.until ? new Date(input.until) : null,
        blockStartedAt: new Date(),
      },
    });
  }

  async unblockUser(userId: string, actorId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('Игрок не найден');
    if (user.blockStartedAt) {
      const frozen = Date.now() - user.blockStartedAt.getTime();
      const grants = await this.prisma.minuteGrant.findMany({
        where: { userId, remainingSeconds: { gt: 0 }, expiresAt: { not: null } },
      });
      for (const grant of grants) {
        if (!grant.expiresAt) continue;
        await this.prisma.minuteGrant.update({
          where: { id: grant.id },
          data: { expiresAt: new Date(grant.expiresAt.getTime() + frozen) },
        });
      }
    }
    await this.prisma.auditLog.create({
      data: { actorId, action: 'unblock', entity: 'user', entityId: userId },
    });
    return this.prisma.user.update({
      where: { id: userId },
      data: { blockPermanent: false, blockedUntil: null, blockStartedAt: null, blockReason: null, isActive: true },
    });
  }

  async deletePlayer(userId: string, actorId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('Игрок не найден');
    const phoneHash = createHash('sha256').update(user.phone).digest('hex');
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        name: 'Удалённый игрок',
        nickname: `deleted_${user.id.slice(0, 8)}`,
        phone: `del_${phoneHash.slice(0, 16)}`,
        phoneHash,
        birthDate: null,
        instagram: null,
        deletedAt: new Date(),
        isActive: false,
      },
    });
    await this.prisma.minuteGrant.updateMany({
      where: { userId, remainingSeconds: { gt: 0 } },
      data: { remainingSeconds: 0 },
    });
    await this.ledger.prepareBalance(userId);
    await this.prisma.auditLog.create({
      data: { actorId, action: 'delete_player', entity: 'user', entityId: userId, detail: 'personal data removed' },
    });
    return { ok: true };
  }

  async savePlan(input: {
    venueId: string;
    year: number;
    month: number;
    planTenge: number;
    overplanTenge: number;
    rateBelow: number;
    rateAt: number;
    rateOver: number;
    bookingRate?: number;
  }) {
    const data = {
      venueId: input.venueId,
      year: input.year,
      month: input.month,
      planTenge: Number(input.planTenge) || 0,
      overplanTenge: Number(input.overplanTenge) || 0,
      rateBelow: Number(input.rateBelow) || 0,
      rateAt: Number(input.rateAt) || 0,
      rateOver: Number(input.rateOver) || 0,
      bookingRate: input.bookingRate == null ? 10 : Number(input.bookingRate),
    };
    return this.prisma.monthlyPlan.upsert({
      where: { venueId_year_month: { venueId: data.venueId, year: data.year, month: data.month } },
      create: data,
      update: data,
    });
  }

  async getPlan(venueId: string, year: number, month: number) {
    return this.prisma.monthlyPlan.findUnique({
      where: { venueId_year_month: { venueId, year, month } },
    });
  }

  async listAudit(limit = 100, filter?: { from?: string; to?: string; actorId?: string; action?: string }) {
    const take = Math.min(Math.max(limit || 100, 1), 500);
    const rows = await this.prisma.auditLog.findMany({
      where: { actorId: filter?.actorId, action: filter?.action,
        ...(filter?.from || filter?.to ? { createdAt: { gte: filter.from ? new Date(filter.from) : undefined, lte: filter.to ? new Date(filter.to) : undefined } } : {}) },
      orderBy: { createdAt: 'desc' },
      take,
    });
    const ids = [...new Set(rows.flatMap((row) => row.actorId ? [row.actorId] : []))];
    const actors = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, nickname: true } });
    const names = new Map(actors.map((actor) => [actor.id, actor.name || actor.nickname]));
    return rows.map((row) => ({ ...row, actorName: row.actorId ? names.get(row.actorId) ?? null : null }));
  }

  async percents(venueId: string, year: number, month: number) {
    const plan = await this.prisma.monthlyPlan.findUnique({
      where: { venueId_year_month: { venueId, year, month } },
    });
    if (!plan) throw new NotFoundException('План месяца не задан');
    const from = new Date(Date.UTC(year, month - 1, 1) - 5 * 3600000);
    const to = new Date(Date.UTC(year, month, 1) - 5 * 3600000);
    const monthSales = await this.prisma.sale.aggregate({
      where: { venueId, status: 'COMPLETED', createdAt: { gte: from, lt: to } },
      _sum: { totalTenge: true, refundTenge: true },
    });
    const revenue = (monthSales._sum.totalTenge ?? 0) - (monthSales._sum.refundTenge ?? 0);
    const rate = planRatePercent(revenue, {
      plan: plan.planTenge,
      overplan: plan.overplanTenge,
      below: plan.rateBelow,
      at: plan.rateAt,
      over: plan.rateOver,
    });
    const fund = Math.round((revenue * rate) / 100);
    const shifts = await this.prisma.staffSchedule.findMany({
      where: { venueId, arrivedAt: { not: null }, startsAt: { gte: from, lt: to } },
    });
    const byUser = new Map<string, number>();
    for (const row of shifts) byUser.set(row.userId, (byUser.get(row.userId) ?? 0) + 1);
    const ids = [...byUser.keys()];
    const shares = splitByShifts(fund, ids.map((id) => byUser.get(id) ?? 0));
    const bookings = await this.prisma.booking.findMany({
      where: { venueId, status: 'COMPLETED', startsAt: { gte: from, lt: to } },
    });
    const bookingPay = new Map<string, number>();
    for (const booking of bookings) {
      bookingPay.set(booking.broughtById, (bookingPay.get(booking.broughtById) ?? 0) + Math.round((booking.amountTenge * plan.bookingRate) / 100));
    }
    return {
      revenue,
      rate,
      fund,
      plan: plan.planTenge,
      staff: ids.map((id, index) => ({
        userId: id,
        shifts: byUser.get(id),
        revenueShare: shares[index],
        bookings: bookingPay.get(id) ?? 0,
        total: shares[index] + (bookingPay.get(id) ?? 0),
      })),
    };
  }

  async live(venueId?: string) {
    const rooms = await this.prisma.room.findMany({
      where: venueId ? { venueId } : {},
      orderBy: { createdAt: 'asc' },
      include: {
        sessions: {
          where: { status: { in: ['ACTIVE', 'PENDING'] } },
          include: { mode: true, players: { include: { user: { select: { nickname: true } } } } },
          take: 1,
          orderBy: [{ status: 'desc' }, { createdAt: 'desc' }],
        },
      },
    });
    const now = Date.now();
    return rooms.map((room) => {
      const session = room.sessions[0];
      const offline = !room.lastHeartbeatAt || now - room.lastHeartbeatAt.getTime() > 60_000;
      return {
        roomId: room.id,
        name: room.name,
        offline,
        busy: session?.status === 'ACTIVE',
        maxPlayers: room.maxPlayers,
        lastHeartbeatAt: room.lastHeartbeatAt,
        isTournament: session?.isTournament ?? false,
        mode: session?.mode.name ?? null,
        since: session?.startTime ?? null,
        players: session?.players.map((p) => p.user.nickname) ?? [],
      };
    });
  }

  async sessionsJournal(filter: {
    venueId?: string;
    roomId?: string;
    from?: string;
    to?: string;
    page?: number;
    take?: number;
    actorRole?: Role;
  }) {
    const page = filter.page ?? 1;
    const take = Math.min(filter.take ?? 200, 2000);
    let createdAt: Prisma.DateTimeFilter | undefined =
      filter.from || filter.to
        ? { ...(filter.from ? { gte: new Date(filter.from) } : {}), ...(filter.to ? { lte: new Date(filter.to) } : {}) }
        : undefined;
    if (filter.actorRole && filter.actorRole !== Role.ADMIN) {
      const p = almatyParts(new Date());
      createdAt = { gte: almatyDate(p.year, p.month, p.day, 0, 0), lt: almatyDate(p.year, p.month, p.day + 1, 0, 0) };
    }
    const where: Prisma.GameSessionWhereInput = {
      ...(filter.venueId ? { venueId: filter.venueId } : {}),
      ...(filter.roomId ? { roomId: filter.roomId } : {}),
      ...(createdAt ? { createdAt } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.gameSession.findMany({
        where,
        include: {
          room: { select: { name: true } },
          mode: { select: { name: true } },
          players: { include: { user: { select: { nickname: true } } } },
          scores: { select: { userId: true, score: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * take,
        take,
      }),
      this.prisma.gameSession.count({ where }),
    ]);
    const ids = rows.map((r) => r.id);
    const [debits, compensations] = ids.length
      ? await Promise.all([
          this.prisma.minuteEntry.groupBy({
            by: ['sessionId', 'userId'],
            where: { sessionId: { in: ids }, type: 'DEBIT' },
            _sum: { seconds: true },
          }),
          this.prisma.sessionCompensation.findMany({
            where: { sessionId: { in: ids } },
            orderBy: { createdAt: 'asc' },
          }),
        ])
      : [[], []];
    const actors = compensations.length
      ? await this.prisma.user.findMany({
          where: { id: { in: [...new Set(compensations.map((c) => c.actorId))] } },
          select: { id: true, name: true, nickname: true },
        })
      : [];
    const actorName = new Map(actors.map((a) => [a.id, a.name || a.nickname]));
    const debitKey = (sessionId: string, userId: string) => `${sessionId}:${userId}`;
    const debitBy = new Map(
      debits.map((d) => [debitKey(d.sessionId ?? '', d.userId), Math.floor((d._sum.seconds ?? 0) / 60)]),
    );
    return {
      data: rows.map((row) => ({
        id: row.id,
        start: row.startTime,
        end: row.endTime,
        room: row.room.name,
        mode: row.mode.name,
        players: row.players.map((p) => p.user.nickname),
        playerIds: row.players.map((p) => p.userId),
        /** «Aza 10, Batyr 10» — сколько минут списано у каждого */
        playerMinutes: row.players.map((p) => ({
          userId: p.userId,
          nickname: p.user.nickname,
          minutes: debitBy.get(debitKey(row.id, p.userId)) ?? 0,
        })),
        unplayedMinutes: unplayedMinutes(row),
        compensations: compensations
          .filter((c) => c.sessionId === row.id)
          .map((c) => ({
            id: c.id,
            createdAt: c.createdAt,
            note: compensationNote({
              minutes: c.minutes,
              players: c.userIds.length,
              actorName: actorName.get(c.actorId) ?? '—',
              reason: c.reason,
              comment: c.comment,
            }),
          })),
        paidMinutes: Math.floor(row.paidSecondsDebited / 60),
        bonusMinutes: Math.floor(row.bonusSecondsDebited / 60),
        status: row.status,
        outcome: sessionOutcome(row),
        endReason: row.endReason,
        scores: row.scores,
        compensatedAt: row.compensatedAt,
      })),
      meta: { total, page },
    };
  }

  /**
   * Компенсация сеанса: бонусные минуты выбранным игрокам, причина из списка.
   * Повторно по тому же сеансу — только владелец.
   */
  async compensateSession(input: {
    sessionId: string;
    userIds: string[];
    minutes: number;
    reason: string;
    comment?: string;
    actorId: string;
    actorRole: Role;
  }) {
    const session = await this.prisma.gameSession.findUnique({
      where: { id: input.sessionId },
      include: { players: true },
    });
    if (!session) throw new NotFoundException('Сеанс не найден');
    const previous = await this.prisma.sessionCompensation.count({ where: { sessionId: session.id } });
    const userIds = [...new Set(input.userIds)];
    const allowedReasons = await this.dictionary('compensation');
    const reason = allowedReasons.find((row) => row.id === input.reason);
    const problem = validateCompensation({
      minutes: input.minutes,
      userIds,
      sessionPlayerIds: session.players.map((p) => p.userId),
      reason: input.reason,
      allowedReasons: allowedReasons.map((row) => row.id),
      comment: input.comment,
      alreadyCompensated: previous > 0 || !!session.compensatedAt,
      isOwner: input.actorRole === Role.ADMIN,
    });
    if (problem) {
      if (problem.includes('владелец')) throw new ForbiddenException(problem);
      throw new BadRequestException(problem);
    }
    const comment = input.comment?.trim() || null;
    const record = await this.prisma.sessionCompensation.create({
      data: {
        sessionId: session.id,
        actorId: input.actorId,
        minutes: input.minutes,
        userIds,
        reason: reason!.label,
        comment,
      },
    });
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } } });
    const actor = await this.prisma.user.findUnique({
      where: { id: input.actorId },
      select: { name: true, nickname: true },
    });
    const note = compensationNote({
      minutes: input.minutes,
      players: userIds.length,
      actorName: actor?.name || actor?.nickname || '—',
      reason: reason!.label,
      comment,
    });
    for (const user of users) {
      await this.ledger.credit({
        userId: user.id,
        seconds: input.minutes * 60,
        kind: MinuteKind.BONUS,
        source: 'compensation',
        reason: `${note} · сеанс ${session.id}`,
        idempotencyKey: `compensation:${record.id}:${user.id}`,
        createdById: input.actorId,
        sessionId: session.id,
        tier: user.loyaltyStatus as LoyaltyTier,
      });
    }
    await this.prisma.gameSession.update({
      where: { id: session.id },
      data: { compensatedAt: session.compensatedAt ?? new Date() },
    });
    return { id: record.id, note, credited: users.map((u) => u.id), minutes: input.minutes };
  }

  /**
   * Карточка игрока: баланс одной строкой и история — оплаты, сеансы, компенсации.
   */
  async playerCard(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new NotFoundException('Игрок не найден');
    const balance = await this.ledger.prepareBalance(userId);
    const [sales, sessionLinks, compensations, loyalty, firstVisit, lastVisit, rewards] = await Promise.all([
      this.prisma.sale.findMany({
        where: { OR: [{ userId }, { userIds: { has: userId } }] },
        include: { lines: true, payments: true },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.gameSessionPlayer.findMany({
        where: { userId },
        include: { session: { include: { room: { select: { name: true } }, mode: { select: { name: true } } } } },
        orderBy: { session: { createdAt: 'desc' } },
        take: 30,
      }),
      this.prisma.sessionCompensation.findMany({
        where: { userIds: { has: userId } },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.loyalty.progress(userId),
      this.prisma.gameSession.findFirst({
        where: { startTime: { not: null }, players: { some: { userId } } },
        orderBy: { startTime: 'asc' }, select: { startTime: true },
      }),
      this.prisma.gameSession.findFirst({
        where: { startTime: { not: null }, players: { some: { userId } } },
        orderBy: { startTime: 'desc' }, select: { startTime: true },
      }),
      this.prisma.minuteGrant.findMany({
        where: { userId, kind: MinuteKind.REWARD },
        orderBy: { createdAt: 'desc' }, take: 30,
        select: { id: true, createdAt: true, seconds: true, reason: true },
      }),
    ]);
    const sessionIds = sessionLinks.map((l) => l.sessionId);
    const debits = sessionIds.length
      ? await this.prisma.minuteEntry.groupBy({
          by: ['sessionId'],
          where: { userId, type: 'DEBIT', sessionId: { in: sessionIds } },
          _sum: { seconds: true },
        })
      : [];
    const spent = new Map(debits.map((d) => [d.sessionId, Math.floor((d._sum.seconds ?? 0) / 60)]));
    const actorIds = [...new Set(compensations.map((c) => c.actorId))];
    const actors = actorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true, nickname: true } })
      : [];
    const actorName = new Map(actors.map((a) => [a.id, a.name || a.nickname]));
    const fmt = (d: Date | null) => (d ? new Date(d.getTime() + 5 * 3600000).toISOString().slice(11, 16) : null);
    const balanceLine =
      `${balance.paidMinutes} мин` +
      (balance.paidMinutes && balance.paidExpiresAt ? ` (до ${fmt(balance.paidExpiresAt)})` : '') +
      (balance.bonusMinutes ? ` + ${balance.bonusMinutes} бонусных` : '');
    return {
      balance: { ...balance, line: balanceLine },
      loyalty,
      firstVisit: firstVisit?.startTime,
      lastVisit: lastVisit?.startTime,
      rewards: rewards.map((r) => ({ id: r.id, at: r.createdAt, minutes: Math.floor(r.seconds / 60), reason: r.reason })),
      payments: sales.map((s) => {
        const players = s.userIds.length || 1;
        return {
          id: s.id,
          number: s.number,
          at: s.createdAt,
          status: s.status,
          totalTenge: s.totalTenge,
          refundTenge: s.refundTenge,
          isBarter: s.isBarter,
          items: s.lines.map((l) => `${l.name}×${l.qty}`).join(', '),
          methods: s.payments.map((p) => p.method),
          minutes: Math.floor(s.minutesCredited / players),
        };
      }),
      sessions: sessionLinks.map((l) => ({
        id: l.sessionId,
        at: l.session.startTime ?? l.session.createdAt,
        room: l.session.room.name,
        mode: l.session.mode.name,
        outcome: sessionOutcome(l.session),
        minutes: spent.get(l.sessionId) ?? 0,
      })),
      compensations: compensations.map((c) => ({
        id: c.id,
        at: c.createdAt,
        minutes: c.minutes,
        note: compensationNote({
          minutes: c.minutes,
          players: c.userIds.length,
          actorName: actorName.get(c.actorId) ?? '—',
          reason: c.reason,
          comment: c.comment,
        }),
      })),
    };
  }

  async listCertificates(venueId?: string, from?: string, to?: string) {
    const rows = await this.prisma.giftCertificate.findMany({
      where: {
        ...(venueId ? { venueId } : {}),
        ...(from || to ? { soldAt: { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined } } : {}),
      },
      orderBy: { soldAt: 'desc' },
      take: 200,
    });
    const userIds = [...new Set(rows.flatMap((row) => [row.createdById, ...(row.activatedFor ? [row.activatedFor] : [])]))];
    const [users, payments] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nickname: true, name: true } }),
      this.prisma.salePayment.findMany({
        where: { saleId: { in: rows.flatMap((row) => row.saleId ? [row.saleId] : []) } },
        select: { saleId: true, method: true },
      }),
    ]);
    const byId = new Map(users.map((user) => [user.id, user]));
    return rows.map((row) => ({
      ...row,
      soldByName: byId.get(row.createdById)?.name,
      activatedForName: row.activatedFor ? byId.get(row.activatedFor)?.nickname : null,
      methods: payments.filter((payment) => payment.saleId === row.saleId).map((payment) => payment.method),
    }));
  }

  listSchedule(venueId: string, from?: string, to?: string) {
    return this.prisma.staffSchedule.findMany({
      where: {
        venueId,
        ...(from || to
          ? { startsAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } }
          : { startsAt: { gte: new Date(Date.now() - 2 * 86400000) } }),
      },
      orderBy: { startsAt: 'asc' },
    });
  }

  async markArrived(id: string, actorId: string) {
    await this.prisma.staffSchedule.updateMany({
      where: { id, userId: actorId, arrivedAt: null, leftAt: null },
      data: { arrivedAt: new Date() },
    });
    const shift = await this.prisma.staffSchedule.findUnique({ where: { id, userId: actorId } });
    if (!shift) throw new NotFoundException('Ваша смена не найдена');
    return shift;
  }

  async sourceReport(from?: string, to?: string) {
    const users = await this.prisma.user.groupBy({
      by: ['sourceCode'],
      where: { role: 'USER', deletedAt: null, ...(from && to ? { createdAt: { gte: new Date(from), lt: new Date(to) } } : {}) },
      _count: true,
    });
    const labels = await this.prisma.clientSource.findMany();
    const name = new Map(labels.map((row) => [row.code, row.label]));
    return users
      .map((row) => ({
        code: row.sourceCode ?? 'unknown',
        label: name.get(row.sourceCode ?? '') ?? row.sourceCode ?? 'Не указан',
        players: row._count,
      }))
      .sort((a, b) => b.players - a.players);
  }

  async heatmap(venueId: string, from: string, to: string) {
    const sessions = await this.prisma.gameSession.findMany({
      where: { venueId, createdAt: { gte: new Date(from), lt: new Date(to) } },
      select: { startTime: true, createdAt: true },
    });
    const hours = Array.from({ length: 13 }, (_, i) => 10 + i);
    const days = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
    const grid = days.map((day) => ({ day, hours: hours.map((hour) => ({ hour, count: 0 })) }));
    for (const session of sessions) {
      const at = session.startTime ?? session.createdAt;
      const local = new Date(at.getTime() + 5 * 3600000);
      const p = almatyParts(at);
      if (p.hour < 10 || p.hour > 22) continue;
      grid[local.getUTCDay()].hours[p.hour - 10].count += 1;
    }
    return { hours, grid };
  }
}

/** datetime-local from the CRM has no zone. Treat it as Asia/Almaty (UTC+5). */
function parseAlmatyInput(value: string): Date {
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(value)) return new Date(value);
  const withSeconds = value.length === 16 ? `${value}:00` : value;
  return new Date(`${withSeconds}+05:00`);
}
