"use client";

import { usePathname } from "next/navigation";
import { CrmSection } from "@/components/crm/CrmSection";

const tabs = [
  { href: "/tournaments", label: "Командные турниры" },
  { href: "/month-tournament", label: "Турнир месяца" },
  { href: "/promos", label: "Акции" },
];

export default function Layout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (/^[/]tournaments[/](?!new$)[^/]+$/.test(pathname)) return children;
  return <CrmSection title="События" tabs={tabs}>{children}</CrmSection>;
}
