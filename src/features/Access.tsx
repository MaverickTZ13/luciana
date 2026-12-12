import { useState } from "react";
import {
  ArrowRight,
  ShieldCheck,
  FileCheck2,
  Eye,
  EyeOff,
  UserCheck,
  Briefcase,
} from "lucide-react";
import { Brand, Field, FormError } from "../components/ui";
import { send, setCsrf } from "../lib/api";
import type { User } from "../types";

const QUICK_ACCOUNTS = [
  {
    id: "owner",
    roleLabel: "Gerente (Administrador)",
    hint: "Gráfico anual, métodos de pago, reportes PDF y equipo",
    email: "gerente@luciana.local",
    password: "LucianaDemo2026!",
  },
  {
    id: "assistant",
    roleLabel: "Asistente",
    hint: "Registro de recibos, pagos a proveedores y efectivo",
    email: "asistente@luciana.local",
    password: "LucianaDemo2026!",
  },
] as const;

export function Login({
  onLogin,
  notice,
}: {
  onLogin: (user: User) => void;
  notice?: string;
}) {
  const [email, setEmail] = useState<string>(QUICK_ACCOUNTS[0].email),
    [password, setPassword] = useState<string>(QUICK_ACCOUNTS[0].password),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [visible, setVisible] = useState(false);
  async function login(body: unknown, path = "/auth/login") {
    setBusy(true);
    setError("");
    try {
      const x = await send<{ user: User; csrf: string }>(path, body);
      setCsrf(x.csrf);
      onLogin(x.user);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function selectAccount(account: (typeof QUICK_ACCOUNTS)[number]) {
    setEmail(account.email);
    setPassword(account.password);
    setError("");
  }
  return (
    <div className="login-page">
      <section className="login-story">
        <Brand />
        <div>
          <h1>
            Todo en orden,
            <br />
            cada mes.
          </h1>
          <p>Tus pagos, vencimientos y comprobantes en un solo lugar.</p>
          <div className="story-feature">
            <ShieldCheck />
            Tú decides. Tu asistente se encarga.
          </div>
          <div className="story-feature">
            <FileCheck2 />
            Cada pago con su comprobante.
          </div>
        </div>
        <small>Montos en soles · Horario de Lima, Perú</small>
      </section>
      <section className="login-panel">
        <div className="login-form">
          <h2>Bienvenido a Luciana</h2>
          <p className="muted">Elige una cuenta de acceso o ingresa tus datos.</p>
          <div
            className="quick-login-grid"
            role="group"
            aria-label="Credenciales rápidas"
          >
            {QUICK_ACCOUNTS.map((acc) => {
              const active = email === acc.email && password === acc.password;
              return (
                <button
                  key={acc.id}
                  type="button"
                  disabled={busy}
                  className={`quick-login-card ${active ? "active" : ""}`}
                  onClick={() => selectAccount(acc)}
                >
                  <span className="quick-login-icon">
                    {acc.id === "owner" ? (
                      <Briefcase size={17} />
                    ) : (
                      <UserCheck size={17} />
                    )}
                  </span>
                  <span className="quick-login-copy">
                    <strong>{acc.roleLabel}</strong>
                    <small>{acc.hint}</small>
                    <code>
                      {acc.email} · {acc.password}
                    </code>
                  </span>
                </button>
              );
            })}
          </div>
          {notice ? (
            <p className="login-notice" role="status">
              {notice}
            </p>
          ) : null}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void login({
                email: email.trim(),
                password,
              });
            }}
          >
            <Field label="Correo electrónico">
              <input
                name="email"
                type="email"
                autoComplete="username"
                placeholder="tu@correo.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                maxLength={150}
              />
            </Field>
            <Field label="Contraseña">
              <div className="password-input">
                <input
                  name="password"
                  type={visible ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Tu contraseña"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  maxLength={128}
                />
                <button
                  type="button"
                  aria-label={
                    visible ? "Ocultar contraseña" : "Mostrar contraseña"
                  }
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
            </Field>
            <FormError message={error} />
            <button className="button primary full" disabled={busy}>
              {busy ? "Ingresando…" : "Iniciar sesión"}
              <ArrowRight size={19} />
            </button>
          </form>
          <p className="login-foot">
            Luciana Gestión de Pagos · Acceso al equipo de trabajo
          </p>
        </div>
      </section>
    </div>
  );
}
