"use client";

import { usePathname } from "next/navigation";
import { SectionSwitch } from "@/components/crm/SectionSwitch";

const ITEMS = [
  { href: "/cash", label: "Новая продажа" },
  { href: "/payments", label: "Оплаты" },
  { href: "/certificates", label: "Сертификаты" },
];

export default function MoneyLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/cash") return children;
  return (
    <div className="space-y-6">
      <SectionSwitch label="Касса" items={ITEMS} />
      {children}
    </div>
  );
}
