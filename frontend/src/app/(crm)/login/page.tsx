"use client";

import { useState, FormEvent } from "react";
import axios from "axios";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { readApiUserError } from "@/lib/api-error-message";
import Image from "next/image";
import { Input, Button, Tabs, PhoneInput } from "@/components/ui";

const LOGIN_TABS = [
  { id: "owner", label: "Владелец" },
  { id: "employee", label: "Сотрудник" },
];

export default function LoginPage() {
  const router = useRouter();
  const { crmLogin, crmEmployeeLogin } = useAuth();
  const [activeTab, setActiveTab] = useState("owner");
  const [phone, setPhone] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const isOwner = activeTab === "owner";

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!phone || !secret.trim()) {
      setError(!phone ? "Введите номер телефона" : isOwner ? "Введите пароль" : "Введите код точки");
      return;
    }
    setLoading(true);
    try {
      if (isOwner) {
        await crmLogin(phone, secret);
      } else {
        await crmEmployeeLogin(phone, secret);
      }
      router.push("/dashboard");
    } catch (err: unknown) {
      const details = axios.isAxiosError(err) ? err.response?.data : undefined;
      const message = readApiUserError(err, "Ошибка входа");
      if (details?.code === "LOCKED" && typeof details.retryAfterSeconds === "number") {
        setError(`${message}. Повторите через ${details.retryAfterSeconds} с.`);
      } else if (typeof details?.attemptsLeft === "number") {
        setError(`${message}. Осталось попыток: ${details.attemptsLeft}.`);
      } else {
        setError(message);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="crm-login">
      <div className="crm-login-panel">
        <div className="crm-login-form">
          <Image src="/brand/oyna-crm-wordmark.svg" alt="OYNA" width={182} height={42} priority className="crm-login-logo" />
          <h1>Вход в админ–систему</h1>
          <Tabs
            tabs={LOGIN_TABS}
            activeTab={activeTab}
            onChange={(id) => {
              setActiveTab(id);
              setSecret("");
              setError("");
            }}
          />

          {/* Form */}
          <form onSubmit={handleSubmit} className="crm-login-fields">
            <PhoneInput
              value={phone}
              onChange={setPhone}
              aria-label="Номер телефона"
              autoComplete="tel"
            />
            <Input
              label={isOwner ? "Пароль" : "Код системы"}
              aria-label={isOwner ? "Пароль" : "Код системы"}
              isPassword
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              autoComplete={isOwner ? "current-password" : "off"}
            />
            {error && (
              <p role="alert" className="text-danger text-sm text-center">{error}</p>
            )}
            <Button type="submit" disabled={loading} className="crm-login-submit">
              {loading ? "Вход..." : "Войти в систему"}
            </Button>
          </form>
        </div>
      </div>
    </main>
  );
}
