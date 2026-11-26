import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CashMoveType, PayMethod, Prisma, Role, SaleStatus } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { isCrmExtraRoleName } from '../settings/crm-extra-roles.constants';
import { MinuteLedgerService } from '../ledger/minute-ledger.service';
import { monthTotals } from '../team/team-rules';
import { TeamService } from '../team/team.service';
import { addDays, almatyDate, almatyParts } from '../domain/rules';
import type {
  BarterContractDto,
  CancelSaleDto,
  CashMoveDto,
  CatalogDto,
  CatalogStockDto,
  CloseShiftDto,
  CreateSaleDto,
  OpenShiftDto,
  RefundSaleDto,
} from './dto';
import { bookingDue, dayPrice, minutesPerPlayer, packageCategory, refundable, shiftOverdue } from './sale-rules';

const STAFF: Role[] = [Role.OPERATOR, Role.MANAGER, Role.ADMIN];

/** Срок, за который нужно активировать проданный сертификат */
const CERTIFICATE_ACTIVATE_DAYS = 90;

type ResolvedLine = {
  kind: 'ITEM' | 'CERTIFICATE' | 'BOOKING';
  itemId?: string;
  bookingId?: string;
  name: string;
  qty: number;
  priceTenge: number;
  minutes: number;
  category: string;
};

@Injectable()
export class CashService {
  constructor(
    private prisma: PrismaService,
    private ledger: MinuteLedgerService,
    private team: TeamService,
  ) {}

  async ensureWater(venueId?: string) {
    const existing = await this.prisma.catalogItem.findFirst({
      where: { name: 'Вода 0,5 л', ...(venueId ? { venueId } : {}) },
    });
    if (existing) return existing;
    return this.prisma.catalogItem.create({
      data: {
        venueId: venueId ?? null,
        name: 'Вода 0,5 л',
        category: 'WATER',
        priceTenge: 500,
        active: true,
        trackStock: true,
        stockQty: 0,
      },
    });
  }

  async openShift(dto: OpenShiftDto, operatorId: string, role: Role) {
    await this.assertVenueAccess(dto.venueId, operatorId, role);
    const open = await this.prisma.cashShift.findFirst({
      where: { venueId: dto.venueId, status: 'OPEN' },
    });
    if (open) throw new BadRequestException('На точке уже открыта смена');
    const prev = await this.prisma.cashShift.findFirst({
      where: { venueId: dto.venueId, status: 'CLOSED' },
      orderBy: { closedAt: 'desc' },
    });
    const mismatch = prev && prev.closingCashActual != null && prev.closingCashActual !== dto.openingCash;
    if (mismatch && !dto.openingNote) {
      throw new BadRequestException('Наличные не сходятся с прошлой сменой — нужен комментарий');
    }
    const last = await this.prisma.cashShift.aggregate({
      where: { venueId: dto.venueId },
      _max: { number: true },
    });
    const shift = await this.prisma.cashShift.create({
      data: {
        venueId: dto.venueId,
        number: (last._max.number ?? 0) + 1,
        openedById: operatorId,
        openingCash: dto.openingCash,
        previousCloseCash: prev?.closingCashActual ?? null,
        openingNote: dto.openingNote,
      },
    });
    await this.team.markArrival(operatorId, dto.venueId);
    return shift;
  }

  async closeShift(shiftId: string, dto: CloseShiftDto, actorId: string, role: Role) {
    const shift = await this.mustShift(shiftId);
    if (shift.status !== 'OPEN') throw new BadRequestException('Смена уже закрыта');
    if (role !== Role.ADMIN && shift.openedById !== actorId) {
      throw new ForbiddenException('Закрыть можно только свою смену');
    }
    const expected = await this.expected(shift.id, shift.openingCash);
    const gaps = {
      cash: dto.closingCashActual - expected.cash,
      kaspi: dto.closingKaspi - expected.kaspi,
      halyk: dto.closingHalyk - expected.halyk,
      freedom: dto.closingFreedom - expected.freedom,
    };
    const hasGap = Object.values(gaps).some((n) => n !== 0);
    if (hasGap && !dto.closeComment?.trim()) {
      throw new BadRequestException('Есть расхождение — нужен комментарий');
    }
    const closed = await this.prisma.cashShift.update({
      where: { id: shift.id },
      data: {
        status: 'CLOSED',
        closedById: actorId,
        closedAt: new Date(),
        closingCashActual: dto.closingCashActual,
        closingKaspi: dto.closingKaspi,
        closingHalyk: dto.closingHalyk,
        closingFreedom: dto.closingFreedom,
        closeComment: dto.closeComment,
      },
    });
    await this.prisma.staffSchedule.updateMany({
      where: { userId: shift.openedById, leftAt: null, arrivedAt: { not: null } },
      data: { leftAt: new Date() },
    });
    return { shift: closed, expected, gaps };
  }

  private async assertVenueAccess(venueId: string, actorId: string, role: Role) {
    if (role === Role.ADMIN) return;
    const assignment = await this.prisma.staffVenue.findUnique({
      where: { userId_venueId: { userId: actorId, venueId } },
      select: { id: true },
    });
    if (!assignment) throw new ForbiddenException('Точка недоступна');
  }

  async openingContext(venueId: string, actorId: string, role: Role) {
    await this.assertVenueAccess(venueId, actorId, role);
    const [previous, last] = await Promise.all([
      this.prisma.cashShift.findFirst({
        where: { venueId, status: 'CLOSED' }, orderBy: { closedAt: 'desc' },
        select: { number: true, closedAt: true, closingCashActual: true, closedById: true, openedById: true },
      }),
      this.prisma.cashShift.aggregate({ where: { venueId }, _max: { number: true } }),
    ]);
    const employee = previous ? await this.prisma.user.findUnique({
      where: { id: previous.closedById ?? previous.openedById }, select: { name: true, nickname: true },
    }) : null;
    return { nextNumber: (last._max.number ?? 0) + 1, previous: previous && { ...previous, operatorName: employee?.name || employee?.nickname } };
  }

  async current(venueId: string, actorId: string, role: Role) {
    if (!venueId) throw new BadRequestException('Выберите точку');
    await this.assertVenueAccess(venueId, actorId, role);
    const shift = await this.prisma.cashShift.findFirst({
      where: { venueId, status: 'OPEN' },
      select: { id: true, number: true, openedAt: true, openedById: true },
    });
    if (!shift) return null;
    const operator = await this.prisma.user.findUnique({
      where: { id: shift.openedById },
      select: { name: true, nickname: true },
    });
    return { ...shift, operatorName: operator?.name || operator?.nickname || null };
  }

  async sell(dto: CreateSaleDto, operatorId: string, role: Role) {
    if (!STAFF.includes(role) && !isCrmExtraRoleName(role)) {
      throw new ForbiddenException('Нет права на продажу');
    }
    const isAdmin = role === Role.ADMIN;
    await this.assertVenueAccess(dto.venueId, operatorId, role);
    const shift = await this.prisma.cashShift.findFirst({
      where: { venueId: dto.venueId, status: 'OPEN' },
    });
    if (!shift) throw new BadRequestException('Откройте смену');
    if (!isAdmin && shift.openedById !== operatorId) {
      throw new ForbiddenException('Смена открыта другим сотрудником: закройте её и откройте свою');
    }
    const players = [...new Set([...(dto.userIds ?? []), ...(dto.userId ? [dto.userId] : [])])];
    if (dto.guest && players.length) {
      throw new BadRequestException('Выберите либо гостя, либо игроков');
    }
    const now = new Date();
    const lines = await this.resolveLines(dto, isAdmin, now);
    const isBarter = this.checkBarter(lines, dto.comment);
    const total = lines.reduce((s, l) => s + l.priceTenge * l.qty, 0);
    const paid = dto.payments.reduce((s, p) => s + p.amountTenge, 0);
    if (total !== paid) throw new BadRequestException('Сумма оплат не равна итогу');
    if (!dto.payments.length && !(isBarter && total === 0)) {
      throw new BadRequestException('Нужен способ оплаты');
    }
    for (const pay of dto.payments) {
      if (pay.method === 'CASH' && pay.cashReceived != null && pay.cashReceived < pay.amountTenge) {
        throw new BadRequestException('Полученных наличных меньше суммы');
      }
    }
    const gameMinutes = lines
      .filter((l) => l.kind === 'ITEM')
      .reduce((s, l) => s + l.minutes * l.qty, 0);
    let perPlayer = 0;
    if (!dto.guest && gameMinutes > 0) {
      const split = minutesPerPlayer(gameMinutes, players.length);
      if (typeof split === 'string') throw new BadRequestException(split);
      perPlayer = split;
    }
    const bookingLines = lines.filter((l) => l.kind === 'BOOKING');
    if (bookingLines.length > 1) throw new BadRequestException('Одна бронь на чек');
    const bookingId = bookingLines[0]?.bookingId ?? null;

    const sale = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "venues" WHERE id = ${dto.venueId} FOR UPDATE`;
      if (isBarter) await this.checkBarterLimit(tx, lines, now);
      const number = (await tx.sale.aggregate({ where: { venueId: dto.venueId }, _max: { number: true } }))._max.number ?? 0;
      return tx.sale.create({
        data: {
          number: number + 1,
          venueId: dto.venueId,
          shiftId: shift.id,
          operatorId,
          userId: players[0],
          userIds: players,
          isGuest: !!dto.guest,
          bookingId,
          totalTenge: total,
          minutesCredited: dto.guest ? 0 : gameMinutes,
          receiptChecked: dto.receiptChecked ?? false,
          receiptNumber: dto.receiptNumber,
          comment: dto.comment?.trim() || (dto.guest ? 'Гость' : undefined),
          enteredAfterOutage: dto.enteredAfterOutage ?? false,
          isBarter,
          lines: {
            create: lines.map((l) => ({
              itemId: l.itemId,
              name: l.name,
              qty: l.qty,
              priceTenge: l.priceTenge,
              minutes: l.minutes,
              kind: l.kind,
              category: l.category,
            })),
          },
          payments: {
            create: dto.payments.map((p) => ({
              method: p.method as PayMethod,
              amountTenge: p.amountTenge,
              cashReceived: p.cashReceived,
              changeTenge: p.method === 'CASH' && p.cashReceived != null ? p.cashReceived - p.amountTenge : null,
            })),
          },
        },
      });
    });

    let bonusMinutes = 0;
    if (perPlayer > 0) {
      const users = await this.prisma.user.findMany({ where: { id: { in: players } } });
      const tiers = new Map(users.map((u) => [u.id, u.loyaltyStatus]));
      for (const userId of players) {
        const credited = await this.ledger.creditTopup({
          userId,
          paidSeconds: perPlayer * 60,
          bonusSeconds: 0,
          tier: (tiers.get(userId) ?? 'BRONZE') as 'BRONZE',
          operatorId,
          transactionId: sale.id,
          // У каждого игрока свой ключ, иначе второй и дальше не получат минуты
          idempotencyKey: players.length > 1 ? `${sale.id}:${userId}` : undefined,
          venueId: dto.venueId,
          description: `Продажа №${sale.number}: ${perPlayer} мин`,
        });
        bonusMinutes += credited.bonusMinutes;
      }
      if (bonusMinutes) {
        await this.prisma.sale.update({ where: { id: sale.id }, data: { bonusMinutes } });
      }
    }

    const certificates: { code: string; minutes: number }[] = [];
    for (const line of lines.filter((l) => l.kind === 'CERTIFICATE')) {
      for (let i = 0; i < line.qty; i++) {
        const cert = await this.prisma.giftCertificate.create({
          data: {
            venueId: dto.venueId,
            code: randomBytes(4).toString('hex').toUpperCase(),
            title: line.name,
            minutes: line.minutes,
            priceTenge: line.priceTenge,
            saleId: sale.id,
            activateBy: addDays(now, CERTIFICATE_ACTIVATE_DAYS),
            createdById: operatorId,
          },
        });
        certificates.push({ code: cert.code, minutes: cert.minutes });
      }
    }

    if (bookingId) {
      const amount = bookingLines[0].priceTenge * bookingLines[0].qty;
      const booking = await this.prisma.booking.update({
        where: { id: bookingId },
        data: { paidTenge: { increment: amount } },
      });
      if (booking.status === 'NEW' && booking.paidTenge >= booking.prepayTenge) {
        await this.prisma.booking.update({ where: { id: bookingId }, data: { status: 'CONFIRMED' } });
      }
    }

    for (const line of lines) {
      if (!line.itemId || line.kind !== 'ITEM') continue;
      const item = await this.prisma.catalogItem.findUnique({ where: { id: line.itemId } });
      if (item?.trackStock) {
        await this.prisma.catalogItem.update({
          where: { id: item.id },
          data: { stockQty: { decrement: line.qty } },
        });
        await this.prisma.stockMove.create({
          data: { itemId: item.id, qty: -line.qty, kind: 'SALE', shiftId: shift.id, operatorId },
        });
      }
    }
    const legacy = await this.prisma.transaction.create({
      data: {
        userId: players[0],
        type: 'PURCHASE',
        source: 'CASHIER',
        amountTenge: total,
        equivalentSeconds: (dto.guest ? 0 : gameMinutes) * 60,
        venueId: dto.venueId,
        description: this.legacyDescription(dto, dto.guest ? 0 : gameMinutes),
      },
    });
    await this.prisma.sale.update({ where: { id: sale.id }, data: { transactionId: legacy.id } });
    const result = await this.prisma.sale.findUnique({
      where: { id: sale.id },
      include: { lines: true, payments: true, shift: true },
    });
    return { ...result, minutesPerPlayer: perPlayer, certificates };
  }

  /** Строки чека с ценами, которые проверил сервер. Оператор не меняет цену, владелец может. */
  private async resolveLines(dto: CreateSaleDto, isAdmin: boolean, now: Date): Promise<ResolvedLine[]> {
    if (!dto.lines.length) throw new BadRequestException('Добавьте товары в чек');
    const itemIds = [...new Set(dto.lines.map((l) => l.itemId).filter((id): id is string => !!id))];
    const items = itemIds.length
      ? await this.prisma.catalogItem.findMany({ where: { id: { in: itemIds } } })
      : [];
    const byId = new Map(items.map((i) => [i.id, i]));
    const out: ResolvedLine[] = [];
    for (const line of dto.lines) {
      const kind = line.kind ?? 'ITEM';
      if (kind === 'BOOKING') {
        if (!line.bookingId) throw new BadRequestException('Не выбрана бронь');
        const booking = await this.prisma.booking.findUnique({ where: { id: line.bookingId } });
        if (!booking || booking.venueId !== dto.venueId) throw new NotFoundException('Бронь не найдена');
        if (booking.status === 'CANCELLED' || booking.status === 'NO_SHOW') {
          throw new BadRequestException('Бронь отменена');
        }
        const due = bookingDue(booking);
        if (due.kind === 'PAID') throw new BadRequestException('Бронь уже оплачена');
        const price = isAdmin ? line.priceTenge : due.amount;
        if (price < 1 || price > due.remaining) {
          throw new BadRequestException(`Сумма по брони — от 1 до ${due.remaining} ₸`);
        }
        out.push({
          kind,
          bookingId: booking.id,
          name: `${price === due.amount ? due.label : 'Оплата'} брони · ${booking.contactName}`,
          qty: 1,
          priceTenge: price,
          minutes: 0,
          category: 'BOOKING',
        });
        continue;
      }
      const item = line.itemId ? byId.get(line.itemId) : undefined;
      if (line.itemId && (!item?.active || (item.venueId !== null && item.venueId !== dto.venueId))) {
        throw new BadRequestException('Позиция не найдена в каталоге точки');
      }
      if (item && (kind === 'CERTIFICATE') !== (item.category === 'CERTIFICATE')) {
        throw new BadRequestException('Тип позиции должен совпадать с каталогом');
      }
      if (!item && !isAdmin) {
        throw new ForbiddenException('Позиция не из каталога — только владелец');
      }
      const expected = item ? dayPrice(item, now) : line.priceTenge;
      const price = isAdmin ? line.priceTenge : expected;
      if (kind === 'CERTIFICATE') {
        const minutes = item?.minutes ?? line.minutes ?? 0;
        if (!minutes || minutes % 10 !== 0) throw new BadRequestException('Сертификат — кратно 10 минутам');
        out.push({
          kind,
          itemId: item?.id,
          name: `Сертификат ${minutes} мин`,
          qty: line.qty,
          priceTenge: price,
          minutes,
          category: 'CERTIFICATE',
        });
        continue;
      }
      out.push({
        kind: 'ITEM',
        itemId: item?.id,
        name: item?.name ?? line.name,
        qty: line.qty,
        priceTenge: price,
        minutes: item ? item.minutes ?? 0 : line.minutes ?? 0,
        category: item?.category ?? 'OTHER',
      });
    }
    return out;
  }

  async cancel(saleId: string, dto: CancelSaleDto, actorId: string, role: Role) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "sales" WHERE id = ${saleId} FOR UPDATE`;
      const sale = await tx.sale.findUnique({
        where: { id: saleId },
        include: { shift: true, lines: true },
      });
      if (!sale) throw new NotFoundException('Продажа не найдена');
      if (sale.status === 'CANCELLED') throw new BadRequestException('Продажа уже отменена');
      if (sale.refundTenge > 0) throw new BadRequestException('По продаже уже был возврат');
      const ownOpen = sale.shift?.status === 'OPEN' && sale.operatorId === actorId;
      if (!ownOpen && role !== Role.ADMIN) {
        throw new ForbiddenException('Отмена после смены — только владелец');
      }
      const certs = await tx.giftCertificate.findMany({ where: { saleId: sale.id } });
      if (certs.some((c) => c.status === 'ACTIVATED')) {
        throw new BadRequestException('Сертификат из этой продажи уже активирован');
      }
      await this.ledger.revokeSaleMinutes(tx, sale.id, `Отмена продажи №${sale.number}: ${dto.reason}`, actorId, true);
      if (certs.length) {
        await tx.giftCertificate.updateMany({
          where: { saleId: sale.id },
          data: { status: 'EXPIRED' },
        });
      }
      if (sale.bookingId) {
        const paid = sale.lines.filter((l) => l.kind === 'BOOKING').reduce((s, l) => s + l.priceTenge * l.qty, 0);
        if (paid) {
          await tx.booking.update({
            where: { id: sale.bookingId },
            data: { paidTenge: { decrement: paid } },
          });
        }
      }
      return tx.sale.update({
        where: { id: sale.id },
        data: {
          status: SaleStatus.CANCELLED,
          cancelReason: dto.reason,
          cancelledById: actorId,
          cancelledAt: new Date(),
        },
      });
    });
  }

  /** Возврат денег, когда часть минут уже сыграна: только владелец, сумма вручную, остаток минут снимается. */
  async refund(saleId: string, dto: RefundSaleDto, actorId: string, role: Role) {
    if (role !== Role.ADMIN) throw new ForbiddenException('Возврат денег — только владелец');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "sales" WHERE id = ${saleId} FOR UPDATE`;
      const sale = await tx.sale.findUnique({ where: { id: saleId } });
      if (!sale) throw new NotFoundException('Продажа не найдена');
      if (sale.status !== 'COMPLETED') throw new BadRequestException('Продажа отменена');
      if (sale.isBarter) throw new BadRequestException('По бартеру денег не было');
      const max = refundable(sale);
      if (dto.amountTenge > max) throw new BadRequestException(`Можно вернуть не больше ${max} ₸`);
      let cashShiftId: string | null = null;
      if (dto.method === 'CASH') {
        const open = await tx.cashShift.findFirst({ where: { venueId: sale.venueId, status: 'OPEN' } });
        if (!open) throw new BadRequestException('Наличные выдаются из открытой смены — откройте смену');
        cashShiftId = open.id;
      }
      const reason = dto.reason.trim();
      if (!reason) throw new BadRequestException('Укажите причину возврата');
      const removedMinutes = await this.ledger.revokeSaleMinutes(tx, sale.id, `Возврат по продаже №${sale.number}: ${reason}`, actorId);
      if (cashShiftId) {
        await tx.cashMovement.create({
          data: {
            shiftId: cashShiftId,
            type: 'OUT',
            amount: dto.amountTenge,
            article: 'Возврат',
            comment: `Возврат по продаже №${sale.number}: ${reason}`,
            operatorId: actorId,
          },
        });
      }
      const updated = await tx.sale.update({
        where: { id: sale.id },
        data: {
          refundTenge: { increment: dto.amountTenge },
          refundReason: reason,
          refundedById: actorId,
          refundedAt: new Date(),
        },
      });
      return { sale: updated, removedMinutes };
    });
  }

  /** Брони для кассы: поиск по телефону или имени, только с остатком к оплате. */
  async bookingsForCash(venueId: string, q?: string) {
    const query = (q ?? '').trim();
    const digits = query.replace(/\D/g, '');
    const rows = await this.prisma.booking.findMany({
      where: {
        venueId,
        status: { notIn: ['CANCELLED', 'NO_SHOW', 'COMPLETED'] },
        startsAt: { gte: addDays(new Date(), -2) },
        ...(query
          ? {
              OR: [
                ...(digits.length >= 3 ? [{ contactPhone: { contains: digits } }] : []),
                { contactName: { contains: query, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
      orderBy: { startsAt: 'asc' },
      take: 20,
    });
    return rows
      .map((b) => ({
        id: b.id,
        startsAt: b.startsAt,
        contactName: b.contactName,
        contactPhone: b.contactPhone,
        packageName: b.packageName,
        people: b.people,
        amountTenge: b.amountTenge,
        prepayTenge: b.prepayTenge,
        paidTenge: b.paidTenge,
        due: bookingDue(b),
      }))
      .filter((b) => b.due.kind !== 'PAID');
  }

  /** Смены, не закрытые к 23:00 — уведомление владельцу. */
  async overdueShifts(venueId?: string) {
    const open = await this.prisma.cashShift.findMany({
      where: { status: 'OPEN', ...(venueId ? { venueId } : {}) },
    });
    const now = new Date();
    const late = open.filter((s) => shiftOverdue(s.openedAt, now));
    if (!late.length) return [];
    const people = await this.prisma.user.findMany({
      where: { id: { in: late.map((s) => s.openedById) } },
      select: { id: true, name: true, nickname: true },
    });
    const names = new Map(people.map((p) => [p.id, p.name || p.nickname]));
    return late.map((s) => ({
      shiftId: s.id,
      venueId: s.venueId,
      number: s.number,
      openedAt: s.openedAt,
      operatorName: names.get(s.openedById) ?? '—',
    }));
  }

  async move(shiftId: string, dto: CashMoveDto, operatorId: string, role: Role) {
    const shift = await this.mustShift(shiftId);
    if (role !== Role.ADMIN && shift.openedById !== operatorId) {
      throw new ForbiddenException('Движение денег доступно для своей смены');
    }
    if (shift.status !== 'OPEN') throw new BadRequestException('Смена закрыта');
    const comment = dto.comment?.trim();
    if (!comment) throw new BadRequestException('Напишите комментарий к движению денег');
    const movement = await this.prisma.cashMovement.create({
      data: {
        shiftId,
        type: dto.type as CashMoveType,
        amount: dto.amount,
        article: dto.article,
        comment,
        operatorId,
      },
    });
    if (dto.type === 'EXPENSE') {
      const expense = await this.prisma.expense.create({
        data: {
          venueId: shift.venueId,
          occurredOn: new Date(),
          amountTenge: dto.amount,
          category: 'Прочее',
          article: dto.article || 'Расход из кассы',
          comment: `Из кассы смены №${shift.number}. ${comment}`,
          payMethod: 'CASH_REGISTER',
          shiftId: shift.id,
          createdById: operatorId,
        },
      });
      await this.prisma.cashMovement.update({
        where: { id: movement.id },
        data: { expenseId: expense.id },
      });
    }
    return movement;
  }

  async listSales(filter: {
    venueId?: string;
    operatorId?: string;
    method?: string;
    userId?: string;
    from?: string;
    to?: string;
    cancelled?: string;
    scope?: string;
    page?: number;
    limit?: number;
    actorRole: Role;
    actorId: string;
  }) {
    const where: Prisma.SaleWhereInput = {};
    if (filter.actorRole !== Role.ADMIN) {
      where.operatorId = filter.actorId;
    } else if (filter.operatorId) where.operatorId = filter.operatorId;
    if (filter.venueId) where.venueId = filter.venueId;
    if (filter.scope === 'current') {
      if (!filter.venueId) throw new BadRequestException('Выберите точку');
      where.shift = { status: 'OPEN', venueId: filter.venueId };
    }
    if (filter.userId) where.userId = filter.userId;
    if (filter.cancelled === '1') where.status = 'CANCELLED';
    if (filter.from || filter.to) {
      where.createdAt = {
        ...(filter.from ? { gte: new Date(filter.from) } : {}),
        ...(filter.to ? { lte: new Date(filter.to) } : {}),
      };
    }
    if (filter.method) where.payments = { some: { method: filter.method as PayMethod } };
    const page = filter.page ?? 1;
    const limit = Math.min(filter.limit ?? 50, 2000);
    const [rows, total, sum, unchecked] = await Promise.all([
      this.prisma.sale.findMany({
        where,
        include: { lines: true, payments: true, shift: { select: { number: true, status: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.sale.count({ where }),
      this.prisma.sale.aggregate({
        where: { AND: [where, { status: 'COMPLETED', isBarter: false }] },
        _sum: { totalTenge: true, refundTenge: true },
        _count: true,
      }),
      this.prisma.sale.count({ where: { AND: [where, { status: 'COMPLETED', isBarter: false, receiptChecked: false }] } }),
    ]);
    const operators = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.operatorId))] } },
      select: { id: true, name: true, nickname: true },
    });
    const names = new Map(operators.map((o) => [o.id, o.name || o.nickname]));
    const playerIds = [
      ...new Set(rows.flatMap((r) => (r.userIds.length ? r.userIds : r.userId ? [r.userId] : []))),
    ];
    const players = playerIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: playerIds } },
          select: { id: true, nickname: true, phone: true },
        })
      : [];
    const playersById = new Map(players.map((p) => [p.id, p]));
    const grants = await this.prisma.minuteGrant.findMany({
      where: { transactionId: { in: rows.map((row) => row.id) } },
      select: { transactionId: true, userId: true, remainingSeconds: true, entries: { where: { type: 'DEBIT' }, select: { seconds: true } } },
    });
    const usageBySale = new Map<string, Map<string, { used: number; remaining: number }>>();
    for (const grant of grants) {
      if (!grant.transactionId) continue;
      const byUser = usageBySale.get(grant.transactionId) ?? new Map();
      const usage = byUser.get(grant.userId) ?? { used: 0, remaining: 0 };
      usage.used += grant.entries.reduce((seconds, entry) => seconds + entry.seconds, 0);
      usage.remaining += grant.remainingSeconds;
      byUser.set(grant.userId, usage);
      usageBySale.set(grant.transactionId, byUser);
    }
    const certificates = await this.prisma.giftCertificate.findMany({
      where: { saleId: { in: rows.map((row) => row.id) }, status: 'ACTIVATED' }, select: { saleId: true },
    });
    const activatedSales = new Set(certificates.map((row) => row.saleId));
    return {
      data: rows.map((row) => {
        const player = row.userId ? playersById.get(row.userId) : undefined;
        const ids = row.userIds.length ? row.userIds : row.userId ? [row.userId] : [];
        const usage = usageBySale.get(row.id);
        const used = usage ? [...usage.values()].reduce((total, item) => total + item.used, 0) : 0;
        return {
          ...row,
          operatorName: names.get(row.operatorId) ?? row.operatorId,
          playerNickname: player?.nickname ?? null,
          playerNicknames: ids.map((id) => playersById.get(id)?.nickname ?? '—'),
          playerPhone: maskPhone(player?.phone, filter.actorRole),
          usedMinutes: Math.ceil(used / 60),
          minuteUsage: ids.flatMap((id) => {
            const item = usage?.get(id);
            return item ? [{ nickname: playersById.get(id)?.nickname ?? '—', used: Math.ceil(item.used / 60), remaining: Math.floor(item.remaining / 60) }] : [];
          }),
          priceOverrideReason: row.comment?.startsWith('Цена изменена · ') ? row.comment.slice('Цена изменена · '.length) : null,
          canCancel: row.status === 'COMPLETED' && row.refundTenge === 0 && row.shift?.status === 'OPEN' &&
            row.operatorId === filter.actorId && used === 0 && !activatedSales.has(row.id),
          canRefund: filter.actorRole === Role.ADMIN && row.status === 'COMPLETED' && !row.isBarter && refundable(row) > 0,
        };
      }),
      meta: { total, page, limit },
      totals: {
        count: sum._count,
        unchecked,
        sum: (sum._sum.totalTenge ?? 0) - (sum._sum.refundTenge ?? 0),
        average: sum._count
          ? Math.round(((sum._sum.totalTenge ?? 0) - (sum._sum.refundTenge ?? 0)) / sum._count)
          : 0,
      },
    };
  }

  async report(shiftId: string, actorId: string, role: Role) {
    const isOwner = role === Role.ADMIN;
    const shift = await this.prisma.cashShift.findUnique({
      where: { id: shiftId },
      include: {
        sales: { where: isOwner ? undefined : { operatorId: actorId }, include: { lines: true, payments: true } },
        movements: { where: isOwner ? undefined : { operatorId: actorId, type: { not: 'EXPENSE' } } },
      },
    });
    if (!shift) throw new NotFoundException('Смена не найдена');
    if (!isOwner && (shift.openedById !== actorId || shift.status !== 'OPEN')) {
      throw new ForbiddenException('Итог доступен для своей открытой смены');
    }
    const expected = await this.expected(shift.id, shift.openingCash);
    const completed = shift.sales.filter((s) => s.status === 'COMPLETED');
    const unchecked = completed.filter((s) => !s.isBarter && !s.receiptChecked).length;
    const barterSales = completed.filter((s) => s.isBarter);
    const paidSales = completed.filter((s) => !s.isBarter);
    const byMethod = { CASH: 0, KASPI: 0, HALYK: 0, FREEDOM: 0 } as Record<string, number>;
    for (const sale of paidSales) {
      for (const pay of sale.payments) byMethod[pay.method] = (byMethod[pay.method] ?? 0) + pay.amountTenge;
    }
    const operatorIds = [...new Set(paidSales.map((sale) => sale.operatorId))];
    const operators = await this.prisma.user.findMany({
      where: { id: { in: operatorIds } },
      select: { id: true, name: true, nickname: true },
    });
    const sum = (rows: { amount: number }[]) => rows.reduce((t, r) => t + r.amount, 0);
    return {
      shift,
      expected,
      /** X-отчёт: промежуточный итог без закрытия смены */
      summary: {
        sales: paidSales.length,
        revenue: paidSales.reduce((t, s) => t + s.totalTenge - s.refundTenge, 0),
        refunds: paidSales.reduce((t, s) => t + s.refundTenge, 0),
        cancelled: shift.sales.filter((s) => s.status === 'CANCELLED').length,
        minutes: completed.reduce((t, s) => t + s.minutesCredited, 0),
        byMethod,
        cashIn: sum(shift.movements.filter((m) => m.type === 'IN')),
        cashOut: sum(shift.movements.filter((m) => m.type === 'OUT')),
        ...(isOwner ? { expenses: sum(shift.movements.filter((m) => m.type === 'EXPENSE')) } : {}),
      },
      operators: operators.map((operator) => {
        const sales = paidSales.filter((sale) => sale.operatorId === operator.id);
        return { id: operator.id, name: operator.name || operator.nickname, sales: sales.length,
          revenue: sales.reduce((total, sale) => total + sale.totalTenge - sale.refundTenge, 0) };
      }),
      uncheckedReceipts: unchecked,
      barter: {
        sales: barterSales.length,
        minutes: barterSales.reduce((sum, s) => sum + s.minutesCredited, 0),
      },
    };
  }

  async discrepancies(venueId?: string) {
    const shifts = await this.prisma.cashShift.findMany({
      where: { status: 'CLOSED', ...(venueId ? { venueId } : {}) },
      orderBy: { closedAt: 'desc' },
      take: 100,
    });
    const out: {
      shiftId: string;
      number: number;
      closedAt: Date | null;
      gaps: { cash: number; kaspi: number; halyk: number; freedom: number };
      note: string | null;
      openingNote: string | null;
    }[] = [];
    for (const shift of shifts) {
      const expected = await this.expected(shift.id, shift.openingCash);
      const gaps = {
        cash: (shift.closingCashActual ?? 0) - expected.cash,
        kaspi: (shift.closingKaspi ?? 0) - expected.kaspi,
        halyk: (shift.closingHalyk ?? 0) - expected.halyk,
        freedom: (shift.closingFreedom ?? 0) - expected.freedom,
      };
      if (Object.values(gaps).some((n) => n !== 0) || shift.openingNote) {
        out.push({ shiftId: shift.id, number: shift.number, closedAt: shift.closedAt, gaps, note: shift.closeComment, openingNote: shift.openingNote });
      }
    }
    return out;
  }

  private async barterUsage(tx: Prisma.TransactionClient, ids: string[], now: Date) {
    if (!ids.length) return new Map<string, number>();
    const { year, month } = almatyParts(now);
    const lines = await tx.saleLine.findMany({
      where: { itemId: { in: ids }, category: 'BARTER',
        sale: { status: 'COMPLETED', createdAt: { gte: almatyDate(year, month, 1), lt: almatyDate(year, month + 1, 1) } } },
      select: { itemId: true, qty: true, minutes: true },
    });
    const totals = new Map<string, number>();
    for (const line of lines) {
      if (line.itemId) totals.set(line.itemId, (totals.get(line.itemId) ?? 0) + line.qty * line.minutes);
    }
    return totals;
  }

  async barterContracts(venueId: string) {
    if (!venueId) throw new BadRequestException('Выберите площадку');
    await this.ensurePackagesFromPrices(venueId);
    const now = new Date();
    const items = await this.prisma.catalogItem.findMany({ where: { venueId, category: 'BARTER', active: true }, orderBy: { name: 'asc' } });
    const usage = await this.barterUsage(this.prisma, items.map((row) => row.id), now);
    return items.map((item) => {
      const used = usage.get(item.id) ?? 0;
      return { id: item.id, name: item.name, minutes: item.minutes, reference: item.barterReference, monthlyLimit: item.barterLimit,
        expiresAt: item.barterExpiresAt, used,
        status: item.barterExpiresAt && item.barterExpiresAt < now ? 'EXPIRED' : item.barterLimit != null && used >= item.barterLimit ? 'LIMIT' : 'ACTIVE' };
    });
  }

  async saveBarterContract(dto: BarterContractDto, actorId: string, id?: string) {
    const name = dto.name.trim();
    const reference = dto.reference.trim();
    if (!name || !reference || dto.minutes % 10 || dto.monthlyLimit % 10 || dto.minutes > dto.monthlyLimit) {
      throw new BadRequestException('Укажите партнёра, договор и минуты, кратные 10. Номинал не может превышать месячный лимит.');
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "venues" WHERE id = ${dto.venueId} FOR UPDATE`;
      if (!await tx.venue.count({ where: { id: dto.venueId } })) throw new NotFoundException('Площадка не найдена');
      const scope = { venueId: dto.venueId, category: 'BARTER' as const };
      const previous = id ? await tx.catalogItem.findFirst({ where: { ...scope, id } }) : null;
      if (id && !previous) throw new NotFoundException('Бартер не найден');
      if (await tx.catalogItem.count({ where: { ...scope, active: true, name, ...(id ? { id: { not: id } } : {}) } })) {
        throw new BadRequestException('Партнёр уже есть в прайсе');
      }
      const data = { ...scope, name, minutes: dto.minutes, barterReference: reference, barterLimit: dto.monthlyLimit,
        barterExpiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null, priceTenge: 0, priceWeekendTenge: 0 };
      if (previous) {
        await tx.pricePackage.updateMany({ where: { venueId: dto.venueId, costTenge: 0, name: previous.name,
          OR: [{ costWeekendTenge: 0 }, { costWeekendTenge: null }] }, data: { name, minutes: dto.minutes } });
      }
      const saved = id ? await tx.catalogItem.update({ where: { id }, data }) : await tx.catalogItem.create({ data });
      await tx.auditLog.create({ data: { actorId, action: id ? 'barter_update' : 'barter_create', entity: 'catalog_item',
        entityId: saved.id, detail: JSON.stringify({ name, reference, monthlyLimit: dto.monthlyLimit }) } });
      return saved;
    });
  }

  private async checkBarterLimit(tx: Prisma.TransactionClient, lines: ResolvedLine[], now: Date) {
    const requested = new Map<string, number>();
    for (const line of lines) {
      if (!line.itemId || line.priceTenge !== 0) throw new BadRequestException('Цена по бартеру должна быть 0 ₸');
      requested.set(line.itemId, (requested.get(line.itemId) ?? 0) + line.qty * line.minutes);
    }
    const ids = [...requested.keys()];
    const contracts = await tx.catalogItem.findMany({ where: { id: { in: ids }, active: true, category: 'BARTER' } });
    if (contracts.length !== ids.length) throw new BadRequestException('Бартерная позиция недоступна');
    const usage = await this.barterUsage(tx, ids, now);
    for (const item of contracts) {
      if (item.barterExpiresAt && item.barterExpiresAt < now) throw new BadRequestException(`Договор «${item.name}» истёк`);
      const previous = usage.get(item.id) ?? 0;
      if (item.barterLimit != null && previous + (requested.get(item.id) ?? 0) > item.barterLimit) {
        throw new BadRequestException(`Остаток по договору «${item.name}» — ${Math.max(0, item.barterLimit - previous)} мин`);
      }
    }
  }

  async catalog(venueId?: string) {
    if (venueId) {
      await this.ensureWater(venueId);
      await this.ensurePackagesFromPrices(venueId);
    }
    return this.prisma.catalogItem.findMany({
      where: { active: true, ...(venueId ? { OR: [{ venueId }, { venueId: null }] } : {}) },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
  }

  /** Подтягивает тарифы из прайса в кассовый справочник, чтобы на кассе были все минуты, не только вода. */
  private async ensurePackagesFromPrices(venueId: string) {
    const packages = await this.prisma.pricePackage.findMany({ where: { venueId } });
    for (const pkg of packages) {
      const name = pkg.name?.trim() || `${pkg.minutes} мин`;
      const weekend = pkg.costWeekendTenge ?? pkg.costTenge;
      // 0 ₸ — бартер (RC Race Lab), «День рождения»/«Тимбилдинг» — своя группа
      const category = packageCategory(name, pkg.costTenge, weekend);
      const existing = await this.prisma.catalogItem.findFirst({
        where: { venueId, name, category: { in: ['GAMES', 'BARTER', 'PACKAGES'] } },
      });
      if (existing) {
        if (
          existing.category !== category ||
          existing.priceTenge !== pkg.costTenge ||
          existing.priceWeekendTenge !== weekend ||
          existing.minutes !== pkg.minutes
        ) {
          await this.prisma.catalogItem.update({
            where: { id: existing.id },
            data: {
              category,
              priceTenge: pkg.costTenge,
              priceWeekendTenge: weekend,
              minutes: pkg.minutes,
              active: true,
            },
          });
        }
        continue;
      }
      await this.prisma.catalogItem.create({
        data: {
          venueId,
          name,
          category,
          priceTenge: pkg.costTenge,
          priceWeekendTenge: weekend,
          minutes: pkg.minutes,
          active: true,
        },
      });
    }
  }

  createItem(dto: CatalogDto) {
    return this.prisma.catalogItem.create({ data: dto });
  }

  updateItem(id: string, dto: CatalogDto, actorId: string) {
    const { venueId, ...values } = dto;
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.catalogItem.findFirst({ where: { id, ...(venueId ? { OR: [{ venueId }, { venueId: null }] } : {}) } });
      if (!before) throw new NotFoundException('Товар не найден');
      const after = await tx.catalogItem.update({ where: { id }, data: { ...values, priceWeekendTenge: values.priceWeekendTenge ?? null } });
      await tx.auditLog.create({ data: { actorId, action: 'catalog_update', entity: 'catalog_item', entityId: id, detail: JSON.stringify({ before, after }) } });
      return after;
    });
  }

  adjustStock(id: string, dto: CatalogStockDto, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.catalogItem.findUnique({ where: { id } });
      if (!item?.trackStock) throw new BadRequestException('Включите учёт остатка для товара');
      const reason = dto.reason.trim();
      const qty = dto.kind === 'INVENTORY' ? dto.quantity - item.stockQty : dto.kind === 'RECEIPT' ? dto.quantity : -dto.quantity;
      const stockQty = item.stockQty + qty;
      if (!reason || (!qty && dto.kind !== 'INVENTORY')) throw new BadRequestException('Укажите количество и комментарий');
      if (stockQty < 0) throw new BadRequestException('Недостаточно товара на складе');
      const updated = await tx.catalogItem.updateMany({ where: { id, trackStock: true, stockQty: item.stockQty }, data: { stockQty } });
      if (!updated.count) throw new BadRequestException('Остаток изменился. Обновите данные и повторите.');
      await tx.stockMove.create({ data: { itemId: id, kind: dto.kind, qty, reason, operatorId: actorId } });
      await tx.auditLog.create({ data: { actorId, action: 'stock_' + dto.kind.toLowerCase(), entity: 'catalog_item',
        entityId: id, detail: JSON.stringify({ before: item.stockQty, after: stockQty, reason }) } });
      return { ...item, stockQty };
    });
  }

  async operatorSummary(venueId?: string, from?: string, to?: string) {
    const createdAt =
      from || to
        ? { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) }
        : undefined;
    const sales = await this.prisma.sale.findMany({
      where: { ...(venueId ? { venueId } : {}), ...(createdAt ? { createdAt } : {}) },
      include: { payments: true },
    });
    const shifts = await this.prisma.cashShift.findMany({
      where: { ...(venueId ? { venueId } : {}), ...(createdAt ? { openedAt: createdAt } : {}) },
    });
    const manuals = await this.prisma.minuteGrant.groupBy({
      by: ['createdById'],
      where: { kind: 'MANUAL', createdById: { not: null }, ...(createdAt ? { createdAt } : {}) },
      _sum: { seconds: true },
      _count: true,
    });
    const byOp = new Map<
      string,
      {
        shifts: number;
        sales: number;
        cancelled: number;
        cancelledSum: number;
        unchecked: number;
        cash: number;
        kaspi: number;
        halyk: number;
        freedom: number;
        gaps: number;
        manualMinutes: number;
        compensations: number;
        compensationMinutes: number;
      }
    >();
    const bucket = (id: string) => {
      const row = byOp.get(id) ?? {
        shifts: 0,
        sales: 0,
        cancelled: 0,
        cancelledSum: 0,
        unchecked: 0,
        cash: 0,
        kaspi: 0,
        halyk: 0,
        freedom: 0,
        gaps: 0,
        manualMinutes: 0,
        compensations: 0,
        compensationMinutes: 0,
      };
      byOp.set(id, row);
      return row;
    };
    for (const sale of sales) {
      const row = bucket(sale.operatorId);
      if (sale.status === 'CANCELLED') {
        row.cancelled += 1;
        row.cancelledSum += sale.totalTenge;
      } else {
        row.sales += 1;
        if (!sale.isBarter && !sale.receiptChecked) row.unchecked += 1;
        for (const pay of sale.payments) {
          if (pay.method === 'CASH') row.cash += pay.amountTenge;
          if (pay.method === 'KASPI') row.kaspi += pay.amountTenge;
          if (pay.method === 'HALYK') row.halyk += pay.amountTenge;
          if (pay.method === 'FREEDOM') row.freedom += pay.amountTenge;
        }
      }
    }
    for (const shift of shifts) {
      const row = bucket(shift.openedById);
      row.shifts += 1;
      if (shift.status === 'CLOSED') {
        const expected = await this.expected(shift.id, shift.openingCash);
        const gaps = [
          (shift.closingCashActual ?? 0) - expected.cash,
          (shift.closingKaspi ?? 0) - expected.kaspi,
          (shift.closingHalyk ?? 0) - expected.halyk,
          (shift.closingFreedom ?? 0) - expected.freedom,
        ];
        if (gaps.some((n) => n !== 0)) row.gaps += 1;
      }
    }
    const comps = await this.prisma.sessionCompensation.findMany({
      where: createdAt ? { createdAt } : {},
      select: { actorId: true, minutes: true, userIds: true },
    });
    for (const comp of comps) {
      const row = bucket(comp.actorId);
      row.compensations += 1;
      row.compensationMinutes += comp.minutes * comp.userIds.length;
    }
    for (const manual of manuals) {
      if (!manual.createdById) continue;
      bucket(manual.createdById).manualMinutes += Math.floor((manual._sum.seconds ?? 0) / 60);
    }
    const attendance = await this.prisma.staffSchedule.findMany({ where: {
      ...(venueId ? { venueId } : {}), ...(createdAt ? { startsAt: createdAt } : {}),
    } });
    const byAttendance = new Map(monthTotals(attendance, new Date()).map((item) => [item.userId, item]));
    for (const id of byAttendance.keys()) bucket(id);
    const people = await this.prisma.user.findMany({
      where: { id: { in: [...byOp.keys()] } },
      select: { id: true, name: true, nickname: true, role: true },
    });
    const names = new Map(people.map((p) => [p.id, { name: p.name || p.nickname, role: p.role }]));
    return [...byOp.entries()].map(([operatorId, row]) => ({
      operatorId,
      operatorName: names.get(operatorId)?.name ?? operatorId,
      role: names.get(operatorId)?.role,
      attendance: byAttendance.get(operatorId),
      ...row,
    }));
  }

  private async expected(shiftId: string, openingCash: number) {
    const [payments, movements] = await Promise.all([
      this.prisma.salePayment.findMany({
        where: { sale: { shiftId, status: 'COMPLETED' } },
      }),
      this.prisma.cashMovement.findMany({ where: { shiftId } }),
    ]);
    const by = { cash: openingCash, kaspi: 0, halyk: 0, freedom: 0 };
    for (const pay of payments) {
      if (pay.method === 'CASH') by.cash += pay.amountTenge;
      if (pay.method === 'KASPI') by.kaspi += pay.amountTenge;
      if (pay.method === 'HALYK') by.halyk += pay.amountTenge;
      if (pay.method === 'FREEDOM') by.freedom += pay.amountTenge;
    }
    for (const move of movements) {
      if (move.type === 'IN') by.cash += move.amount;
      if (move.type === 'OUT' || move.type === 'EXPENSE') by.cash -= move.amount;
    }
    return by;
  }

  /** Бартер — отдельный чек только из бартерных позиций, с комментарием «кто / по какому договору». */
  private checkBarter(lines: ResolvedLine[], comment?: string) {
    const barter = lines.filter((l) => l.category === 'BARTER');
    if (!barter.length) return false;
    if (barter.length !== lines.length) {
      throw new BadRequestException('Бартер проводится отдельным чеком');
    }
    if (!comment?.trim()) {
      throw new BadRequestException('Бартер: напишите, кто и по какому договору');
    }
    return true;
  }

  private async mustShift(id: string) {
    const shift = await this.prisma.cashShift.findUnique({ where: { id } });
    if (!shift) throw new NotFoundException('Смена не найдена');
    return shift;
  }

  private legacyDescription(dto: CreateSaleDto, minutes: number) {
    const method = dto.payments[0]?.method.toLowerCase() ?? 'cash';
    return `Пополнение (sale, ${method}) ${minutes} мин. ${dto.comment ?? ''}`.trim();
  }


}

function maskPhone(phone: string | undefined, role: Role): string | null {
  if (!phone) return null;
  if (role === Role.ADMIN) return phone;
  return phone.length <= 4 ? phone : `···${phone.slice(-4)}`;
}
