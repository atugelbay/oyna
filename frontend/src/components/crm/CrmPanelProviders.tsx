"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { CrmSidebarLayoutProvider } from "@/lib/crm-sidebar-layout-context";
import { CrmVenueProvider } from "@/lib/venue-context";

export function CrmPanelProviders({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { user, isLoading } = useAuth();
  const hasCrmAccess = Boolean(user && (["ADMIN", "MANAGER", "OPERATOR"].includes(user.role) || /^CRM_EXTRA_[1-5]$/.test(user.role)));

  useEffect(() => {
    if (!isLoading && !hasCrmAccess) router.replace("/login");
  }, [hasCrmAccess, isLoading, router]);

  if (!hasCrmAccess) return <p role="status" className="p-4 text-text-secondary">Проверяем доступ…</p>;

  return (
    <CrmVenueProvider>
      <CrmSidebarLayoutProvider>{children}</CrmSidebarLayoutProvider>
    </CrmVenueProvider>
  );
}
