import { useState } from "react";
import {
  Plus,
  Pause,
  Play,
  Pencil,
  Repeat2,
  Landmark,
  ExternalLink,
  Building2,
  Search,
} from "lucide-react";
import { money, dateTime, send } from "../lib/api";
import { Empty, Field, FormError, Submit } from "../components/ui";
import type { Supplier, Template, Activity, User } from "../types";

const SUPPLIER_CATEGORIES = [
  "Proveedores",
  "Servicios",
  "Impuestos",
  "Alquiler",
  "Préstamos",
  "Otros",
] as const;

export function Suppliers({
  items,
  user,
  onNew,
  onEdit,
  standalone = false,
  onCreated,
  notify,
}: {
  items: Supplier[];
  user: User;
  onNew: () => void;
  onEdit: (supplier: Supplier) => void;
  standalone?: boolean;
  onCreated?: (supplier: Supplier) => void;
  notify?: (message: string) => void;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<string>("Proveedores");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filterCat, setFilterCat] = useState("Todas");

  async function handleQuickCreate(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const created = await send<Supplier>("/suppliers", {
        name: name.trim(),
        category,
        receipt_format: "alphanumeric",
        reference: reference.trim(),
      });
      setName("");
      setReference("");
      onCreated?.(created);
      notify?.(
        `¡${created.name} (${created.category}) agregado! Ya aparece en la lista al registrar nuevas deudas.`,
      );
    } catch (err) {
      setError((err as Error).message || "No se pudo guardar la entidad.");
    } finally {
      setBusy(false);
    }
  }

  if (!standalone) {
    return (
      <section className="panel">
        <div className="panel-title">
          <h2>Servicios y proveedores</h2>
          {user.role === "assistant" ? (
            <button className="button primary" onClick={onNew}>
              Nueva entidad
            </button>
          ) : null}
        </div>
        <p className="section-description">
          Entidades registradas para tus recibos y obligaciones.
        </p>
        <div className="supplier-list">
          {items.map((s) => (
            <article className="supplier-row" key={s.id}>
              <div className="supplier-info">
                <strong>{s.name}</strong>
                <p>
                  {s.category}
                  {s.reference ? ` · ${s.reference}` : ""}
                </p>
              </div>
              {user.role === "assistant" ? (
                <button className="button" onClick={() => onEdit(s)}>
                  Editar entidad
                </button>
              ) : null}
            </article>
          ))}
        </div>
        {!items.length ? (
          <Empty text="Aún no hay entidades registradas." />
        ) : null}
      </section>
    );
  }

  const filtered = items.filter((s) => {
    if (filterCat !== "Todas" && s.category !== filterCat) return false;
    if (!query.trim()) return true;
    const q = query.trim().toLocaleLowerCase("es-PE");
    return `${s.name} ${s.category} ${s.reference || ""}`
      .toLocaleLowerCase("es-PE")
      .includes(q);
  });

  return (
    <div className="settings-grid">
      {user.role === "assistant" ? (
      <section className="panel full-span">
        <div className="panel-title">
          <h2>
            <Building2 size={20} /> Registrar nuevo proveedor o entidad
          </h2>
          <span className="badge green">
            Aparece al instante al crear deudas
          </span>
        </div>
        <p className="section-description">
          Crea aquí nuevos proveedores (para pagos directos con tarjeta Culqi),
          servicios, impuestos, alquileres o entidades financieras. Quedarán
          disponibles automáticamente en el selector desplegable al registrar
          nuevas deudas.
        </p>
        <form onSubmit={handleQuickCreate} className="form-body">
          <div className="autofill-inputs-grid">
            <Field label="Nombre del proveedor o entidad">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={2}
                maxLength={120}
                placeholder="Ej. Distribuidora Norte SAC, Enel, Proveedor Juan…"
                required
                disabled={busy}
              />
            </Field>
            <Field
              label="Categoría"
              hint="Elige Proveedores para habilitar el pago directo con tarjeta."
            >
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                disabled={busy}
              >
                {SUPPLIER_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Referencia administrativa / RUC / suministro (opcional)">
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              maxLength={160}
              placeholder="Ej. RUC 20123456789 o código de cliente"
              disabled={busy}
            />
          </Field>
          <FormError message={error} />
          <div className="form-actions">
            <Submit busy={busy}>
              <Plus size={16} />
              Guardar proveedor o entidad
            </Submit>
          </div>
        </form>
      </section>
      ) : null}

      <section className="panel full-span">
        <div className="panel-title">
          <h2>Proveedores y entidades registrados ({filtered.length})</h2>
        </div>
        <div className="table-filters" style={{ marginBottom: 14 }}>
          <label className="search">
            <Search size={17} />
            <input
              aria-label="Buscar proveedor o entidad"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por nombre, categoría o referencia…"
            />
          </label>
          <div className="complete-status-pills" role="group" aria-label="Filtrar por categoría">
            {["Todas", ...SUPPLIER_CATEGORIES].map((cat) => {
              const count =
                cat === "Todas"
                  ? items.length
                  : items.filter((s) => s.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  className={`chart-pill ${filterCat === cat ? "active" : ""}`}
                  onClick={() => setFilterCat(cat)}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>
        </div>
        <div className="supplier-list">
          {filtered.map((s) => (
            <article className="supplier-row" key={s.id}>
              <div className="supplier-info">
                <strong>{s.name}</strong>
                <p>
                  <span
                    className={`badge ${s.category === "Proveedores" ? "green" : ""}`}
                    style={{ marginRight: 8 }}
                  >
                    {s.category}
                  </span>
                  {s.reference ? s.reference : "Sin referencia adicional"}
                </p>
              </div>
              {user.role === "assistant" ? (
                <button className="button" onClick={() => onEdit(s)}>
                  <Pencil size={14} />
                  Editar entidad
                </button>
              ) : null}
            </article>
          ))}
        </div>
        {!filtered.length ? (
          <Empty text="No hay proveedores ni entidades que coincidan con el filtro." />
        ) : null}
      </section>
    </div>
  );
}
export function Templates({
  items,
  user,
  onNew,
  onToggle,
  onPrepare,
  busy,
}: {
  items: Template[];
  user: User;
  onNew: () => void;
  onToggle: (t: Template) => void;
  onPrepare: () => void;
  busy: boolean;
}) {
  return (
    <section className="panel">
      <div className="panel-title">
        <h2>Los gastos que vuelven cada mes</h2>
        {user.role === "owner" ? (
          <button className="button primary" onClick={onNew}>
            <Plus size={16} />
            Nuevo recurrente
          </button>
        ) : null}
      </div>
      <p className="section-description">
        Define una vez. Genera el mes sin duplicados. Los montos variables
        quedan por definir.
      </p>
      <div className="table-scroll">
        <table className="management-table">
          <thead>
            <tr>
              <th>Concepto</th>
              <th>Proveedor</th>
              <th>Vence cada mes</th>
              <th>Monto</th>
              <th>Estado</th>
              <th>
                <span className="sr-only">Acción</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((t) => (
              <tr key={t.id}>
                <td>
                  <span className="inline-icon">
                    <Repeat2 size={16} />
                    <strong>{t.title}</strong>
                  </span>
                </td>
                <td>{t.supplier}</td>
                <td>Día {t.day}</td>
                <td>
                  {t.amount_cents === null
                    ? "Variable · por definir"
                    : money(t.amount_cents)}
                </td>
                <td>
                  <span className={`badge ${t.active ? "green" : "gray"}`}>
                    {t.active ? "Activo" : "Pausado"}
                  </span>
                </td>
                <td>
                  {user.role === "owner" ? (
                    <button
                      className="icon-button"
                      disabled={busy}
                      aria-label={`${t.active ? "Pausar" : "Activar"} ${t.title}`}
                      onClick={() => onToggle(t)}
                    >
                      {t.active ? <Pause size={17} /> : <Play size={17} />}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="section-footer">
        <p>El día 31 se ajusta al último día en meses cortos.</p>
        <button
          className="button outline-green"
          onClick={onPrepare}
          disabled={busy}
        >
          {busy ? "Preparando…" : "Preparar el mes seleccionado"}
        </button>
      </div>
    </section>
  );
}
export function HistoryView({ items }: { items: Activity[] }) {
  return (
    <section className="panel">
      <div className="panel-title">
        <h2>Historial de actividad</h2>
        <span className="muted">Últimos 300 eventos</span>
      </div>
      <p className="section-description">
        Quién hizo cada cambio y cuándo. Horario de Lima, Perú.
      </p>
      <div className="history-list">
        {items.map((a) => (
          <article className="history-row" key={a.id}>
            <span className="history-dot" />
            <div>
              <strong>{a.action}</strong>
              <p>{a.detail}</p>
              <small>{a.actor || "Sistema"}</small>
            </div>
            <time>{dateTime(a.created_at)}</time>
          </article>
        ))}
      </div>
      {!items.length ? <Empty text="Sin movimientos registrados." /> : null}
    </section>
  );
}
