import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const LOCK_MS = 5 * 60 * 1000;
const MAX_FAILURES = 5;

@Injectable()
export class RateLimitService {
  constructor(private prisma: PrismaService) {}

  async assertRegister(_ip: string) {
    // Лимит регистраций с IP отключён: мешает кассе и тестам на общей сети.
  }

  async assertLoginIp(ip: string) {
    await this.hitWindow(`login-ip:${ip}`, 100, 60 * 1000, 'Слишком много попыток входа');
  }

  async assertNotLocked(key: string) {
    const row = await this.prisma.authRateLimit.findUnique({ where: { key } });
    if (row?.lockedUntil && row.lockedUntil.getTime() > Date.now()) {
      const retryAfterSeconds = Math.ceil((row.lockedUntil.getTime() - Date.now()) / 1000);
      throw new HttpException(
        { code: 'LOCKED', message: 'Вход временно заблокирован', retryAfterSeconds },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async recordFailure(key: string) {
    const now = new Date();
    const [row] = await this.prisma.$queryRaw<{ failCount: number; lockedUntil: Date | null }[]>`
      INSERT INTO "auth_rate_limits" AS attempts ("key", "failCount", "windowStart", "updatedAt")
      VALUES (${key}, 1, ${now}, ${now})
      ON CONFLICT ("key") DO UPDATE SET
        "failCount" = CASE
          WHEN attempts."lockedUntil" <= ${now} THEN 1
          WHEN attempts."lockedUntil" > ${now} THEN attempts."failCount"
          ELSE attempts."failCount" + 1
        END,
        "lockedUntil" = CASE
          WHEN attempts."lockedUntil" <= ${now} THEN NULL
          WHEN attempts."lockedUntil" > ${now} THEN attempts."lockedUntil"
          WHEN attempts."failCount" + 1 >= ${MAX_FAILURES} THEN ${new Date(now.getTime() + LOCK_MS)}
          ELSE NULL
        END,
        "updatedAt" = ${now}
      RETURNING "failCount", "lockedUntil"
    `;
    return { locked: Boolean(row.lockedUntil), attemptsLeft: Math.max(0, MAX_FAILURES - row.failCount) };
  }

  async clearFailures(key: string) {
    await this.prisma.authRateLimit.deleteMany({ where: { key, OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }] } });
  }

  private async hitWindow(key: string, limit: number, windowMs: number, message: string) {
    const now = new Date();
    const row = await this.prisma.authRateLimit.findUnique({ where: { key } });
    if (!row || now.getTime() - row.windowStart.getTime() >= windowMs) {
      await this.prisma.authRateLimit.upsert({
        where: { key },
        create: { key, failCount: 1, windowStart: now, lockedUntil: null },
        update: { failCount: 1, windowStart: now, lockedUntil: null },
      });
      return;
    }
    if (row.failCount >= limit) {
      const retryAfterSeconds = Math.ceil((row.windowStart.getTime() + windowMs - now.getTime()) / 1000);
      throw new HttpException({ message, retryAfterSeconds }, HttpStatus.TOO_MANY_REQUESTS);
    }
    await this.prisma.authRateLimit.update({
      where: { key },
      data: { failCount: { increment: 1 } },
    });
  }
}

export function clientIp(req: { headers?: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } }): string {
  const remote = req.socket?.remoteAddress ?? '';
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (loopback) {
    const xff = req.headers?.['x-forwarded-for'];
    const raw = Array.isArray(xff) ? xff[0] : xff;
    const first = raw?.split(',')[0]?.trim();
    if (first) return first;
  }
  return remote || 'unknown';
}
