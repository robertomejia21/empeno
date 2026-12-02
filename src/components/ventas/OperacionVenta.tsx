"use client";

import { createContext, useActionState, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { Bookmark, CheckCircle2, Package, Search, ShoppingCart, X } from "lucide-react";
import { venderArticulo, apartarArticulo, type ResultadoOperacion } from "@/lib/actions";

export type ArticuloOperacion = {
  id: string;
  folio: string;
  descripcion: string;
  categoria: string;
  valorAvaluo: number;
  precio: number; // precio publicado (o avalúo)
  foto: string | null;
};

export type ClienteOpcion = { id: string; nombre: string; telefono: string | null };

type Modo = "vender" | "apartar";
type Ctx = { abrir: (a: ArticuloOperacion, modo: Modo) => void };

const OperacionCtx = createContext<Ctx | null>(null);

const mxn = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const fmt = (n: number) => mxn.format(Number.isFinite(n) ? n : 0);

const inputCls =
  "w-full rounded-lg border border-border bg-surface-2 px-2.5 py-2 text-sm text-foreground outline-none transition focus:border-primary-2 focus:bg-surface focus:ring-2 focus:ring-primary-2/20";

const METODOS = [
  ["efectivo", "Efectivo"],
  ["transferencia", "Transferencia"],
  ["tarjeta", "Tarjeta"],
  ["cheque", "Cheque"],
] as const;

const TOPE_DESCUENTO = 40;

function isoLocal(d: Date) {
  const z = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

/** Envuelve la lista de artículos: un solo modal para vender o apartar cualquiera de ellos. */
export function OperacionVentaProvider({
  children, clientes, habilitado,
}: {
  children: React.ReactNode; clientes: ClienteOpcion[]; habilitado: boolean;
}) {
  const [actual, setActual] = useState<{ art: ArticuloOperacion; modo: Modo; n: number } | null>(null);
  const dlg = useRef<HTMLDialogElement>(null);

  const ctx = useMemo<Ctx>(
    () => ({
      abrir: (art, modo) => {
        if (!habilitado) {
          alert("Modo demo: no se registran ventas ni apartados.");
          return;
        }
        setActual((prev) => ({ art, modo, n: (prev?.n ?? 0) + 1 }));
      },
    }),
    [habilitado]
  );

  useEffect(() => {
    if (actual && dlg.current && !dlg.current.open) dlg.current.showModal();
  }, [actual]);

  return (
    <OperacionCtx.Provider value={ctx}>
      {children}
      <dialog
        ref={dlg}
        onClose={() => setActual(null)}
        className="m-auto w-[min(560px,94vw)] max-h-[92vh] overflow-y-auto rounded-2xl border border-border bg-surface p-0 text-foreground shadow-elevated backdrop:bg-black/40"
      >
        {actual && (
          // key: cada apertura empieza con el formulario limpio
          <FormOperacion
            key={actual.n}
            art={actual.art}
            modoInicial={actual.modo}
            clientes={clientes}
            cerrar={() => dlg.current?.close()}
          />
        )}
      </dialog>
    </OperacionCtx.Provider>
  );
}

/** Botón doble Vender | Apartar de cada artículo. */
export function BotonesOperacion({ art, compacto = false }: { art: ArticuloOperacion; compacto?: boolean }) {
  const ctx = useContext(OperacionCtx);
  const base = `inline-flex min-w-0 items-center justify-center font-medium transition ${compacto ? "gap-1.5 px-2.5 py-1.5 text-xs" : "gap-1 px-1.5 py-1.5 text-[11px]"}`;
  return (
    <div className={`flex overflow-hidden rounded-lg shadow-soft ${compacto ? "" : "w-full"}`}>
      <button
        type="button"
        onClick={() => ctx?.abrir(art, "vender")}
        className={`${base} flex-1 bg-primary text-primary-fg hover:brightness-105`}
      >
        <ShoppingCart className="h-3.5 w-3.5 shrink-0" aria-hidden /> Vender
      </button>
      <button
        type="button"
        onClick={() => ctx?.abrir(art, "apartar")}
        className={`${base} flex-1 border-l border-white/25 bg-brand text-brand-fg hover:brightness-110`}
      >
        <Bookmark className="h-3.5 w-3.5 shrink-0" aria-hidden /> Apartar
      </button>
    </div>
  );
}

function FormOperacion({
  art, modoInicial, clientes, cerrar,
}: {
  art: ArticuloOperacion; modoInicial: Modo; clientes: ClienteOpcion[]; cerrar: () => void;
}) {
  const [modo, setModo] = useState<Modo>(modoInicial);
  const [resVenta, accionVenta] = useActionState<ResultadoOperacion | null, FormData>(venderArticulo, null);
  const [resApartado, accionApartado] = useActionState<ResultadoOperacion | null, FormData>(apartarArticulo, null);
  const res = modo === "vender" ? resVenta : resApartado;

  // Fechas calculadas una sola vez al abrir el modal.
  const [{ hoy, limiteDefault }] = useState(() => {
    const d = new Date();
    const lim = new Date(d);
    lim.setDate(lim.getDate() + 30);
    return { hoy: isoLocal(d), limiteDefault: isoLocal(lim) };
  });

  // Comprador
  const [clienteId, setClienteId] = useState("");
  const [busca, setBusca] = useState("");
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const coincidencias = useMemo(() => {
    const t = busca.trim().toLowerCase();
    if (t.length < 2) return [];
    return clientes.filter((c) => `${c.nombre} ${c.telefono ?? ""}`.toLowerCase().includes(t)).slice(0, 6);
  }, [busca, clientes]);
  const elegir = (c: ClienteOpcion) => {
    setClienteId(c.id);
    setNombre(c.nombre);
    setTelefono(c.telefono ?? "");
    setBusca("");
  };

  // Importes
  const [precioLista, setPrecioLista] = useState(String(art.precio));
  const [descTipo, setDescTipo] = useState<"monto" | "pct">("monto");
  const [descValor, setDescValor] = useState("");
  const lista = Number(precioLista) || 0;
  const descMonto = Math.max(
    0,
    Math.round((descTipo === "pct" ? (lista * (Number(descValor) || 0)) / 100 : Number(descValor) || 0) * 100) / 100
  );
  const total = Math.max(0, Math.round((lista - descMonto) * 100) / 100);
  const pctSobreAvaluo = art.valorAvaluo > 0 && total < art.valorAvaluo ? ((art.valorAvaluo - total) / art.valorAvaluo) * 100 : 0;
  const [enganche, setEnganche] = useState(String(Math.round(art.precio * 0.2)));
  const saldo = Math.max(0, total - (Number(enganche) || 0));
  const [metodo, setMetodo] = useState("efectivo");

  if (res?.ok) {
    return (
      <div className="p-6 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-success" aria-hidden />
        <p className="mt-3 text-lg font-bold">{modo === "vender" ? "Venta registrada" : "Artículo apartado"}</p>
        <p className="mt-1 text-sm text-muted">{res.mensaje}</p>
        <div className="mt-5 flex justify-center gap-2">
          {modo === "apartar" && (
            <a href="/apartados" className="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-surface-2">
              Ver apartados
            </a>
          )}
          <button type="button" onClick={cerrar} className="rounded-lg bg-primary px-5 py-2 text-sm font-medium text-primary-fg">
            Listo
          </button>
        </div>
      </div>
    );
  }

  return (
    <form action={modo === "vender" ? accionVenta : accionApartado}>
      <input type="hidden" name="prendaId" value={art.id} />
      <input type="hidden" name="clienteId" value={clienteId} />
      <input type="hidden" name="descuento" value={descMonto} />
      <input type="hidden" name="metodoPago" value={metodo} />

      {/* Encabezado */}
      <div className="flex items-start gap-3 border-b border-border p-4">
        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-border bg-surface-2">
          {art.foto ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={art.foto} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full items-center justify-center text-muted">
              <Package className="h-6 w-6" strokeWidth={1.5} aria-hidden />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm font-semibold">{art.descripcion}</p>
          <p className="text-xs text-muted">
            {art.folio} · {art.categoria} · avalúo {fmt(art.valorAvaluo)}
          </p>
        </div>
        <button type="button" onClick={cerrar} className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-foreground" aria-label="Cerrar">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="space-y-4 p-4">
        {/* Vender / Apartar */}
        <div className="grid grid-cols-2 rounded-lg border border-border bg-surface-2 p-0.5 text-sm font-medium">
          {(
            [
              ["vender", "Vender", ShoppingCart],
              ["apartar", "Apartar", Bookmark],
            ] as const
          ).map(([m, l, Icono]) => (
            <button
              key={m}
              type="button"
              onClick={() => setModo(m)}
              aria-pressed={modo === m}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
                modo === m ? "bg-surface text-foreground shadow-soft" : "text-muted hover:text-foreground"
              }`}
            >
              <Icono className="h-4 w-4" aria-hidden /> {l}
            </button>
          ))}
        </div>

        {/* Comprador */}
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Comprador</legend>
          {clientes.length > 0 && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar cliente registrado (opcional)"
                className={`${inputCls} pl-8`}
                autoComplete="off"
              />
              {coincidencias.length > 0 && (
                <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-border bg-surface shadow-elevated">
                  {coincidencias.map((c) => (
                    <li key={c.id}>
                      <button type="button" onClick={() => elegir(c)} className="flex w-full justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-surface-2">
                        <span className="truncate">{c.nombre}</span>
                        <span className="shrink-0 text-xs text-muted">{c.telefono ?? ""}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {clienteId && (
            <p className="flex items-center justify-between rounded-lg bg-success-soft px-3 py-1.5 text-xs text-success">
              Cliente registrado seleccionado
              <button type="button" onClick={() => setClienteId("")} className="font-medium underline">
                quitar
              </button>
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-[11px] font-medium text-muted">Nombre completo *</span>
              <input name="compradorNombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required maxLength={120} className={inputCls} />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">Teléfono {modo === "apartar" ? "*" : ""}</span>
              <input
                name="compradorTelefono"
                type="tel"
                value={telefono}
                onChange={(e) => setTelefono(e.target.value)}
                required={modo === "apartar"}
                placeholder="686 000 0000"
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">Correo</span>
              <input name="compradorEmail" type="email" placeholder="Opcional" className={inputCls} />
            </label>
          </div>
        </fieldset>

        {/* Importes */}
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Importe</legend>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">Precio</span>
              <input
                name="precioLista"
                type="number"
                min={0}
                step="0.01"
                required
                value={precioLista}
                onChange={(e) => setPrecioLista(e.target.value)}
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">Descuento</span>
              <div className="flex">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={descValor}
                  onChange={(e) => setDescValor(e.target.value)}
                  placeholder="0"
                  className={`${inputCls} rounded-r-none`}
                />
                <button
                  type="button"
                  onClick={() => setDescTipo(descTipo === "monto" ? "pct" : "monto")}
                  title="Cambiar entre monto y porcentaje"
                  className="w-11 shrink-0 rounded-r-lg border border-l-0 border-border bg-surface text-sm font-semibold text-muted hover:text-foreground"
                >
                  {descTipo === "monto" ? "$" : "%"}
                </button>
              </div>
            </label>
          </div>
          <div className="flex items-baseline justify-between rounded-lg bg-surface-2 px-3 py-2">
            <span className="text-sm text-muted">
              Total{descMonto > 0 && <span className="ml-1 text-xs">(− {fmt(descMonto)})</span>}
            </span>
            <span className="text-xl font-bold tabular-nums">{fmt(total)}</span>
          </div>
          {pctSobreAvaluo > TOPE_DESCUENTO && (
            <p className="text-[11px] text-warning">
              Queda {Math.round(pctSobreAvaluo)}% debajo del avalúo: requiere usuario de Gerencia o Dirección General.
            </p>
          )}
        </fieldset>

        {modo === "apartar" && (
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Apartado</legend>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">Monto del apartado *</span>
              <input
                name="enganche"
                type="number"
                min={1}
                step="0.01"
                required
                value={enganche}
                onChange={(e) => setEnganche(e.target.value)}
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">Liquidar a más tardar</span>
              <input name="fechaLimite" type="date" min={hoy} defaultValue={limiteDefault} className={inputCls} />
            </label>
            <p className="col-span-2 text-xs text-muted">
              Saldo por liquidar: <span className="font-semibold text-foreground">{fmt(saldo)}</span>
            </p>
          </fieldset>
        )}

        {/* Pago y fecha */}
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
            {modo === "vender" ? "Pago" : "Pago del apartado"}
          </legend>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {METODOS.map(([v, l]) => (
              <button
                key={v}
                type="button"
                onClick={() => setMetodo(v)}
                aria-pressed={metodo === v}
                className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition ${
                  metodo === v ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-muted hover:text-foreground"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">Fecha</span>
              <input name="fecha" type="date" max={hoy} defaultValue={hoy} required className={inputCls} />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted">Notas / referencia</span>
              <input name="notas" maxLength={300} placeholder="Opcional" className={inputCls} />
            </label>
          </div>
        </fieldset>

        {res && !res.ok && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{res.mensaje}</p>}
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-border bg-surface-2/50 p-4">
        <button type="button" onClick={cerrar} className="rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-2">
          Cancelar
        </button>
        <Enviar etiqueta={modo === "vender" ? `Registrar venta · ${fmt(total)}` : `Apartar con ${fmt(Number(enganche) || 0)}`} />
      </div>
    </form>
  );
}

function Enviar({ etiqueta }: { etiqueta: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-fg shadow-soft hover:brightness-105 disabled:opacity-60"
    >
      {pending ? "Guardando…" : etiqueta}
    </button>
  );
}
