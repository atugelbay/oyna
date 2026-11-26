"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export type CrmTab = { href: string; label: string; match?: boolean };
const ActionsContext = createContext<HTMLDivElement | null>(null);

export function CrmSection({ title, subtitle, tabs, children }: {
  title: string; subtitle?: string; tabs: readonly CrmTab[]; children: ReactNode;
}) {
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  return (
    <ActionsContext.Provider value={actions}>
      <CrmSectionHeader title={title} subtitle={subtitle} tabs={tabs} action={<div className="crm-section-actions" ref={setActions} />} />
      <div className="crm-hall-content">{children}</div>
    </ActionsContext.Provider>
  );
}

export function CrmSectionActions({ children }: { children: ReactNode }) {
  const target = useContext(ActionsContext);
  return target ? createPortal(children, target) : null;
}

export function CrmSectionHeader({ title, subtitle, tabs, action }: {
  title: string; subtitle?: string; tabs: readonly CrmTab[]; action?: ReactNode;
}) {
  const pathname = usePathname();
  return (
    <header className="crm-hall-header crm-section-header">
      <div className="crm-hall-title"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{action}</div>
      <nav aria-label={title}>
        {tabs.map(({ href, label, match }) => {
          const path = href.split("?")[0];
          return <Link key={href} href={href} aria-current={(match ?? (pathname === path || pathname.startsWith(`${path}/`))) ? "page" : undefined}>{label}</Link>;
        })}
      </nav>
    </header>
  );
}

export function CrmChips<T extends string>({ options, value, onChange, label }: {
  options: readonly { value: T; label: string }[]; value: T; onChange: (value: T) => void; label?: string;
}) {
  return <div className="crm-cash-chips" role={label ? "group" : undefined} aria-label={label}>
    {options.map((option) => <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
      {value === option.value && <Check size={14} />}{option.label}
    </button>)}
  </div>;
}

export function CrmMetric({ label, value, detail, icon }: { label: string; value: ReactNode; detail?: ReactNode; icon?: ReactNode }) {
  return <div className="crm-stat-card crm-section-metric">{icon}<div><small>{label}</small><b>{value}</b>{detail != null && <small>{detail}</small>}</div></div>;
}

export function CrmField({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="crm-form-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function CrmDetailRow({ children, value }: { children: ReactNode; value: ReactNode }) {
  return <div className="crm-drawer-row"><div>{children}</div><div className="shrink-0 font-medium">{value}</div></div>;
}

export function CrmMonth({ value, max, label, selected = false, onChange, onActivate }: {
  value: string; max?: string; label: string; selected?: boolean; onChange: (value: string) => void; onActivate?: () => void;
}) {
  const month = new Intl.DateTimeFormat("ru-RU", { month: "long", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));
  return <label className={`crm-report-month crm-month-control ${selected ? "is-selected" : ""}`}>
    {selected && <Check size={14} />}<span className="capitalize">{month} {value.slice(0, 4)}</span><ChevronDown size={14} />
    <input type="month" aria-label={label} value={value} max={max} onChange={(e) => onChange(e.target.value)} onClick={onActivate} />
  </label>;
}
