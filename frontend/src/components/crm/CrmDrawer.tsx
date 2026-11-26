"use client";

import Drawer from "@mui/material/Drawer";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export function CrmDrawer({ open = true, title, onClose, children, footer, actions }: {
  open?: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <Drawer anchor="right" open={open} onClose={onClose} slotProps={{
      paper: { className: "crm-payment-drawer", role: "dialog", "aria-label": title },
      backdrop: { sx: { backgroundColor: "rgba(0,0,0,.62)" } },
    }}>
      <header>
        <button type="button" onClick={onClose} aria-label="Закрыть"><X size={21} /></button>
        <h2>{title}</h2>
        {actions && <div className="ml-auto">{actions}</div>}
      </header>
      <div className="crm-payment-drawer-body">{children}</div>
      {footer && <footer className="crm-drawer-footer">{footer}</footer>}
    </Drawer>
  );
}
