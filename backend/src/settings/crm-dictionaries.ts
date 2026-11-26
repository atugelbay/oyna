import { BadRequestException } from '@nestjs/common';
import { EXPENSE_CATEGORIES } from '../finance/finance-rules';
import { COMPENSATION_REASONS } from '../ops/compensation-rules';
import type { PrismaService } from '../prisma/prisma.service';

export const DICTIONARY_GROUPS = ['sources', 'expenses', 'compensation', 'cancellation', 'manual-price'] as const;
export type DictionaryGroup = (typeof DICTIONARY_GROUPS)[number];
export type DictionaryEntry = { id: string; label: string; description: string; active: boolean };

const defaults: Record<DictionaryGroup, readonly (readonly [string, string])[]> = {
  sources: [],
  expenses: EXPENSE_CATEGORIES.map((label, index) => [`default-${index}`, label]),
  compensation: Object.entries(COMPENSATION_REASONS),
  cancellation: [['operator', 'Ошибка оператора'], ['changed', 'Игрок передумал'], ['room', 'Сбой комнаты'], ['double', 'Двойная оплата'], ['other', 'Другое']],
  'manual-price': [['regular', 'Постоянный гость'], ['compensation', 'Компенсация неудобства'], ['corporate', 'Корпоратив'], ['other', 'Другое']],
};

export function dictionaryGroup(group: string): DictionaryGroup {
  const key = DICTIONARY_GROUPS.find((value) => value === group);
  if (!key) throw new BadRequestException('Неизвестный справочник');
  return key;
}

export const dictionaryKey = (group: DictionaryGroup, id = '') => `crm_dictionary:${group}:${id}`;

export async function dictionaryEntries(prisma: PrismaService, group: DictionaryGroup): Promise<DictionaryEntry[]> {
  const prefix = dictionaryKey(group);
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: prefix } }, orderBy: { updatedAt: 'asc' } });
  const saved = rows.map((row) => JSON.parse(row.value) as DictionaryEntry);
  if (group === 'sources') {
    const sources = await prisma.clientSource.findMany({ orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }] });
    const descriptions = new Map(saved.map((row) => [row.id, row.description]));
    return sources.map(({ id, label, active }) => ({ id, label, active, description: descriptions.get(id) ?? '' }));
  }
  const entries = new Map(defaults[group].map(([id, label]) => [id, { id, label, active: true, description: '' }]));
  for (const row of saved) entries.set(row.id, row);
  return [...entries.values()];
}
