export type Segment = "GOLD" | "SILVER" | "BRONZE" | "PLATINUM" | "LEGEND";
export type VisitStatus = "Новый" | "Постоянный" | "Нечастый" | "Неактивный";

export interface Player {
  id: string;
  nickname: string;
  name: string;
  phone: string;
  birthDate: string;
  age?: string;
  status: VisitStatus;
  sessionsCount: number;
  balanceMinutes: number;
  paidMinutes?: number;
  paidExpiresAt?: string;
  bonusMinutes?: number;
  legacyMinutes?: number;
  segment: Segment;
}
