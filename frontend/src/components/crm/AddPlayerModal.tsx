"use client";

import { useState, useEffect, FormEvent } from "react";
import { CrmDrawer } from "@/components/crm/CrmDrawer";
import { Plus } from "lucide-react";
import { readApiUserError } from "@/lib/api-error-message";
import { authService } from "@/services/auth.service";
import { playersService } from "@/services/players.service";

export type EditPlayerPayload = {
  id: string;
  phone: string;
  nickname: string;
  name: string;
  birthDate?: string | null;
};

interface AddPlayerModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** После успешной регистрации */
  onAdded?: (playerId: string, nickname: string) => void;
  onExisting?: (playerId: string) => void;
  /** Режим редактирования */
  editPlayer?: EditPlayerPayload | null;
  onUpdated?: () => void;
}

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

export function AddPlayerModal({
  isOpen,
  onClose,
  onAdded,
  onExisting,
  editPlayer,
  onUpdated,
}: AddPlayerModalProps) {
  const [phone, setPhone] = useState("");
  const [nickname, setNickname] = useState("");
  const [name, setName] = useState("");
  const [birthday, setBirthday] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isEdit = !!editPlayer;

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setSubmitting(false);

    if (editPlayer) {
      setPhone(editPlayer.phone);
      setNickname(editPlayer.nickname);
      setName(editPlayer.name);
      setBirthday(toDateInputValue(editPlayer.birthDate ?? undefined));
    } else {
      setPhone("");
      setNickname("");
      setName("");
      setBirthday("");
    }
  }, [isOpen, editPlayer]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const trimmedNickname = String(nickname || "").trim();
    const trimmedName = String(name || "").trim();
    const birthDate = birthday || undefined;

    if (trimmedNickname.length < 2) {
      setError("Укажите никнейм (минимум 2 символа)");
      return;
    }
    if (!trimmedName) {
      setError("Укажите ФИО");
      return;
    }

    if (isEdit && editPlayer) {
      setSubmitting(true);
      playersService
        .update(editPlayer.id, {
          nickname: trimmedNickname,
          name: trimmedName,
          birthDate: birthDate !== toDateInputValue(editPlayer.birthDate) ? birthDate : undefined,
        })
        .then(() => {
          onUpdated?.();
          onClose();
        })
        .catch((err: unknown) => {
          setError(readApiUserError(err, "Не удалось сохранить игрока"));
        })
        .finally(() => setSubmitting(false));
      return;
    }

    const phoneDigits = String(phone || "").replace(/\D/g, "");
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      setError("Проверьте номер телефона");
      return;
    }

    setSubmitting(true);
    authService
      .register({
        phone: phoneDigits.length === 10 || /^(7|8)\d{10}$/.test(phoneDigits) ? `+7${phoneDigits.slice(-10)}` : phone.trim().startsWith("+") ? `+${phoneDigits}` : phoneDigits,
        nickname: trimmedNickname,
        name: trimmedName,
        birthDate,
      })
      .then((data: { user?: { id?: string } }) => {
        const id = data?.user?.id;
        if (id) onAdded?.(id, trimmedNickname);
        onClose();
        setPhone("");
        setNickname("");
        setName("");
        setBirthday("");
      })
      .catch(async (err: unknown) => {
        const message = readApiUserError(err, "Ошибка добавления игрока");
        if (onExisting && message === "Этот номер телефона уже зарегистрирован") {
          const match = await playersService.list({ q: phoneDigits.slice(-10), limit: 2 }).catch(() => null);
          if (match?.data?.length === 1) {
            onExisting(match.data[0].id);
            onClose();
            return;
          }
        }
        setError(message);
      })
      .finally(() => {
        setSubmitting(false);
      });
  }

  if (!isOpen) return null;

  return (
    <CrmDrawer title={isEdit ? "Редактирование игрока" : "Новый игрок"} onClose={onClose} footer={
      <button type="submit" form="crm-add-player" className="crm-cash-cta inline-flex items-center justify-center gap-2" disabled={submitting}>
        {!isEdit && <Plus size={18} />}{submitting ? "Сохраняем…" : isEdit ? "Сохранить" : "Создать игрока"}
      </button>
    }>
      <form id="crm-add-player" className="crm-drawer-stack" onSubmit={handleSubmit}>
        <section>
          <h3 className="crm-field-heading">Данные игрока</h3>
          <label className="crm-form-field"><span>Номер телефона</span><input type="tel" required disabled={isEdit} value={phone} onChange={(e) => setPhone(e.target.value)} /><small>Номер — логин игрока в приложении.{onExisting && " Если номер уже есть в базе, откроется его карточка."}</small></label>
          <label className="crm-form-field"><span>Никнейм</span><input required minLength={2} value={nickname} onChange={(e) => setNickname(e.target.value)} /><small>Виден в рейтинге и на экранах комнат</small></label>
          <label className="crm-form-field"><span>ФИО</span><input required value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="crm-form-field"><span>Дата рождения</span><input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} /><small>Для поздравлений и статуса. Можно пропустить</small></label>
          {error && <p className="text-danger" role="alert">{error}</p>}
        </section>
      </form>
    </CrmDrawer>
  );
}
