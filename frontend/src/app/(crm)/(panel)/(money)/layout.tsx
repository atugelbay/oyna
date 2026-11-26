"use client";

import { usePathname } from "next/navigation";
import { CrmSection } from "@/components/crm/CrmSection";

const tabs = [
  { href: "/cash", label: "Новая продажа" },
  { href: "/payments", label: "Оплаты" },
];

export default function Layout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  if (pathname === "/cash") return children;

  return <CrmSection title="Касса" tabs={tabs.map((tab) => ({ ...tab, match: pathname === "/certificates" && tab.href === "/payments" ? true : undefined }))}>{children}</CrmSection>;
}
