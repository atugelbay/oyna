import type { Room, TournamentMatchStatus } from '@prisma/client';

export const liveTournamentMatches: TournamentMatchStatus[] = ['PREPARING', 'PREPARED', 'PLAYING'];

export function tournamentRoomKey(room: Pick<Room, 'engineRoomId' | 'type' | 'name'>): string | undefined {
  const text = [room.engineRoomId, room.type, room.name].join(' ').toLowerCase().replace(/[^a-z]/g, '');
  if (text.includes('megagrid')) return 'megagrid';
  if (text.includes('hide')) return 'hide';
  if (text.includes('arena')) return 'arena';
}

export function tournamentObject(payload: Record<string, unknown> | undefined): Record<string, unknown> | null {
  const value = payload?.tournament;
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
