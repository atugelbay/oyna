import api from "@/lib/api";
import type { Segment, VisitStatus } from "@/app/(crm)/(panel)/players/types";

export const playersService = {
  async list(params?: {
    q?: string;
    page?: number;
    limit?: number;
    filter?: "newToday" | "birthdayToday";
    segment?: Segment;
    status?: VisitStatus;
    balances?: boolean;
  }) {
    const { data } = await api.get("/users/search", { params });
    return data;
  },

  async getById(id: string) {
    const { data } = await api.get(`/users/${id}`);
    return data;
  },

  async getStats(venueId?: string) {
    const { data } = await api.get("/users/stats", {
      params: { venueId },
    });
    return data;
  },

  async update(
    id: string,
    payload: {
      nickname?: string;
      name?: string;
      birthDate?: string;
      role?: string;
      isActive?: boolean;
    },
  ) {
    const { data } = await api.patch(`/users/${id}`, payload);
    return data;
  },

  /** Мягкое удаление: игрок скрывается из списка CRM */
  async deactivate(id: string) {
    const { data } = await api.patch(`/users/${id}`, { isActive: false });
    return data;
  },
};
