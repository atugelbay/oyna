require('dotenv/config');
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const bcrypt = require('bcrypt');

const database = new URL(
  process.env.DATABASE_URL ?? 'postgresql://invalid/invalid',
);
if (
  !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
  !/^\/oyna_demo(?:_[a-z0-9]+)?$/.test(database.pathname)
) {
  console.error('Для демоданных нужна локальная база oyna_demo.');
  process.exit(1);
}
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: database.toString() }),
});
const now = new Date();
const local = new Date(now.getTime() + 5 * 3600000);
const year = local.getUTCFullYear(),
  month = local.getUTCMonth() + 1,
  day = local.getUTCDate();
const at = (offset, hour, min = 0) =>
  new Date(Date.UTC(year, month - 1, day + offset, hour - 5, min));
async function seed(p) {
  const venue = await p.venue.findFirstOrThrow({
    where: { name: { contains: 'Riviera' } },
  });
  if (await p.user.findUnique({ where: { nickname: 'demo_aydana' } })) {
    console.log('Демоданные уже загружены.');
    return;
  }
  const venueId = venue.id;
  const hash = await bcrypt.hash('OynaDemo!2026', 10);
  await p.user.update({
    where: { phone: '+77000000001' },
    data: { name: 'Азамат · владелец', passwordHash: hash },
  });
  const staff = [];
  for (const [i, name, nick, role] of [
    [11, 'Айдана Сейтен', 'demo_aydana', 'OPERATOR'],
    [12, 'Данияр Али', 'demo_daniyar', 'OPERATOR'],
    [13, 'Алия Нур', 'demo_aliya', 'MANAGER'],
  ]) {
    staff.push(
      await p.user.create({
        data: {
          name,
          nickname: nick,
          phone: '+770000000' + i,
          role,
          staffVenues: { create: { venueId } },
        },
      }),
    );
  }
  for (const role of ['OPERATOR', 'MANAGER']) {
    await p.venueAccessCode.upsert({
      where: { venueId_role: { venueId, role } },
      create: { venueId, role, code: 'OYNA26' },
      update: { code: 'OYNA26' },
    });
  }
  const names = [
    'Аружан Толеу',
    'Мирас Касым',
    'Амина Ержан',
    'Дамир Олжас',
    'София Ким',
    'Алихан Марат',
    'Диана Асан',
    'Арсен Рахим',
    'Лаура Садык',
    'Тимур Кенже',
    'Дана Ким',
    'Амир Серик',
    'Айлин Нур',
    'Санжар Али',
    'Аделя Болат',
    'Ернар Абай',
  ];
  const players = await Promise.all(
    names.map((name, i) =>
      p.user.create({
        data: {
          name,
          nickname: [
            'aru.play',
            'miras.gg',
            'amina.star',
            'damir_x',
            'sofi',
            'alikhan',
            'diana',
            'arsen',
            'laura',
            'timur',
            'dana',
            'amir',
            'aylin',
            'sanzhar',
            'adelya',
            'ernar',
          ][i],
          phone: '+77000001' + String(i + 10).padStart(3, '0'),
          birthDate:
            i === 0
              ? new Date(Date.UTC(2004, month - 1, day))
              : new Date(Date.UTC(1995 + i, i % 12, 12)),
          createdAt: i < 3 ? at(0, 10, i) : at(-30 + i, 12),
          balance: { create: { availableSeconds: ((i % 6) + 1) * 600 } },
        },
      }),
    ),
  );
  const rooms = await p.room.findMany({
    where: { venueId },
    include: { modes: true },
  });
  const catalog = await p.catalogItem.create({
    data: {
      venueId,
      name: 'Вода 0,5 л',
      category: 'WATER',
      priceTenge: 500,
      trackStock: true,
      stockQty: 7,
    },
  });
  let saleNumber = 0;
  for (let offset = -8; offset <= 0; offset++) {
    const operator = staff[Math.abs(offset) % 2];
    const current = offset === 0;
    const shift = await p.cashShift.create({
      data: {
        venueId,
        number: 41 + offset,
        openedById: operator.id,
        openingCash: 25000,
        openedAt: at(offset, 10),
        status: current ? 'OPEN' : 'CLOSED',
        ...(current
          ? {}
          : {
              closedAt: at(offset, 22),
              closedById: operator.id,
              closingCashActual: 25000,
            }),
      },
    });
    for (let j = 0; j < (current ? 7 : 4); j++) {
      const amount = [5000, 8000, 12000, 500][j % 4],
        player = players[(Math.abs(offset) * 3 + j) % players.length];
      await p.sale.create({
        data: {
          venueId,
          shiftId: shift.id,
          operatorId: operator.id,
          userId: player.id,
          userIds: [player.id],
          number: ++saleNumber,
          totalTenge: amount,
          minutesCredited: amount === 500 ? 0 : 20,
          receiptChecked: j !== 2,
          createdAt: at(offset, 10, j * 12),
          lines: {
            create: {
              name: amount === 500 ? catalog.name : '20 минут · игровой пакет',
              qty: 1,
              priceTenge: amount,
              minutes: amount === 500 ? 0 : 20,
            },
          },
          payments: {
            create: {
              amountTenge: amount,
              method: ['KASPI', 'CASH', 'HALYK', 'FREEDOM'][j % 4],
            },
          },
        },
      });
    }
  }
  for (let off = -2; off <= 4; off++)
    for (let i = 0; i < 2; i++)
      await p.staffSchedule.create({
        data: {
          venueId,
          userId: staff[i].id,
          startsAt: at(off, i === 0 ? 10 : 15),
          endsAt: at(off, i === 0 ? 17 : 22),
          arrivedAt: off === 0 && i === 0 ? at(0, 10, 3) : undefined,
        },
      });
  for (let i = 0; i < 6; i++) {
    const player = players[i];
    const birthday = i % 2 === 0;
    await p.booking.create({
      data: {
        venueId,
        type: birthday ? 'BIRTHDAY' : 'TEAMBUILDING',
        startsAt: at(i < 4 ? 0 : 1, 14 + i),
        contactName: player.name,
        contactPhone: player.phone,
        packageName: birthday ? 'LEVEL UP' : 'Тимбилдинг',
        packageMinutes: 60,
        priceLocked: 55000,
        people: 8 + i,
        amountTenge: 55000,
        prepayTenge: 10000,
        paidTenge: i % 3 === 0 ? 0 : 10000,
        broughtById: staff[0].id,
        sourceCode: 'INSTAGRAM',
        status: i % 3 === 0 ? 'NEW' : i === 2 ? 'ARRIVED' : 'CONFIRMED',
        createdById: staff[0].id,
        participants: {
          create: {
            userId: player.id,
            displayName: player.name,
            role: birthday ? 'BIRTHDAY_PERSON' : 'ORGANIZER',
          },
        },
      },
    });
  }
  for (let i = 0; i < 24 && rooms.length; i++) {
    const room = rooms[i % rooms.length],
      mode = room.modes[0];
    if (!mode) continue;
    const player = players[i % players.length],
      started = at(i < 8 ? 0 : -1 - (i % 6), 11, i % 60);
    const game = await p.gameSession.create({
      data: {
        venueId,
        roomId: room.id,
        modeId: mode.id,
        status: 'COMPLETED',
        startTime: started,
        endTime: new Date(started.getTime() + 600000),
        createdAt: started,
        deductedSeconds: 600,
        launchedById: staff[0].id,
        players: { create: { userId: player.id } },
      },
    });
    await p.score.create({
      data: {
        userId: player.id,
        sessionId: game.id,
        roomId: room.id,
        modeId: mode.id,
        score: 1300 - i * 24,
        createdAt: started,
      },
    });
  }
  await p.monthlyPlan.create({
    data: {
      venueId,
      year,
      month,
      planTenge: 800000,
      overplanTenge: 1100000,
      rateBelow: 2,
      rateAt: 3,
      rateOver: 5,
    },
  });
  await p.promo.create({
    data: {
      venueId,
      title: 'Будний бонус',
      headline: 'Плюс 10 минут в будни',
      type: 'Бонусные минуты',
      reward: '10 минут',
      dateStart: at(-7, 10),
      dateEnd: at(14, 22),
    },
  });
  await p.tournament.create({
    data: {
      venueId,
      name: 'Riviera Cup',
      description: 'Демонстрационный командный турнир',
      dateStart: at(2, 15),
      dateEnd: at(2, 20),
      maxTeams: 8,
    },
  });
  console.log(
    JSON.stringify({
      venue: venue.name,
      players: players.length,
      sales: saleNumber,
      bookings: 6,
      sessions: await p.gameSession.count({ where: { venueId } }),
    }),
  );
}
prisma
  .$transaction(seed, { timeout: 30_000 })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
