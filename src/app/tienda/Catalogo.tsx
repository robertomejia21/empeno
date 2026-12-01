"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Package, Search, SlidersHorizontal, Sparkles, X } from "lucide-react";

export interface ArticuloCatalogo {
  id: string;
  categoria: string;
  titulo: string;
  descripcion: string | null;
  precio: number;
  precioReferencia: number | null;
  foto: string | null;
  destacado: boolean;
  publicadoEn: string;
  busqueda: string; // texto normalizado para filtrar
}

type Orden = "destacados" | "recientes" | "precio_asc" | "precio_desc";

const mxn = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const CTRL =
  "rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";

export function Catalogo({ articulos }: { articulos: ArticuloCatalogo[] }) {
  const [q, setQ] = useState("");
  const [categoria, setCategoria] = useState("");
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [orden, setOrden] = useState<Orden>("destacados");
  const [soloOfertas, setSoloOfertas] = useState(false);
  const [filtrosAbiertos, setFiltrosAbiertos] = useState(false);

  const categorias = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of articulos) m.set(a.categoria, (m.get(a.categoria) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [articulos]);

  const lista = useMemo(() => {
    const palabras = normalizar(q).split(/\s+/).filter(Boolean);
    const pMin = parseFloat(min);
    const pMax = parseFloat(max);
    const r = articulos.filter(
      (a) =>
        (!categoria || a.categoria === categoria) &&
        (!soloOfertas || a.precioReferencia != null) &&
        (!Number.isFinite(pMin) || a.precio >= pMin) &&
        (!Number.isFinite(pMax) || a.precio <= pMax) &&
        palabras.every((p) => a.busqueda.includes(p))
    );
    const cmp: Record<Orden, (a: ArticuloCatalogo, b: ArticuloCatalogo) => number> = {
      destacados: (a, b) => Number(b.destacado) - Number(a.destacado) || b.publicadoEn.localeCompare(a.publicadoEn),
      recientes: (a, b) => b.publicadoEn.localeCompare(a.publicadoEn),
      precio_asc: (a, b) => a.precio - b.precio,
      precio_desc: (a, b) => b.precio - a.precio,
    };
    return r.sort(cmp[orden]);
  }, [articulos, q, categoria, min, max, orden, soloOfertas]);

  const hayFiltros = q || categoria || min || max || soloOfertas;
  const limpiar = () => {
    setQ("");
    setCategoria("");
    setMin("");
    setMax("");
    setSoloOfertas(false);
  };

  return (
    <div>
      {/* Búsqueda y orden */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="¿Qué estás buscando? Ej. iPhone, anillo, taladro…"
            aria-label="Buscar artículos"
            className={`${CTRL} w-full py-2.5 pl-9`}
          />
        </label>
        <select value={orden} onChange={(e) => setOrden(e.target.value as Orden)} aria-label="Ordenar" className={`${CTRL} py-2.5`}>
          <option value="destacados">Destacados primero</option>
          <option value="recientes">Más recientes</option>
          <option value="precio_asc">Precio: menor a mayor</option>
          <option value="precio_desc">Precio: mayor a menor</option>
        </select>
        <button
          type="button"
          onClick={() => setFiltrosAbiertos((v) => !v)}
          className={`${CTRL} inline-flex items-center gap-1.5 py-2.5 font-medium md:hidden`}
          aria-expanded={filtrosAbiertos}
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden /> Filtros
        </button>
      </div>

      <div className="mt-5 grid gap-6 md:grid-cols-[220px_1fr] lg:grid-cols-[240px_1fr]">
        {/* Filtros */}
        <aside className={`${filtrosAbiertos ? "block" : "hidden"} space-y-5 md:block`}>
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Categoría</p>
            <div className="flex flex-wrap gap-1.5 md:flex-col md:gap-0.5">
              <BotonCategoria activo={!categoria} onClick={() => setCategoria("")} label="Todas" cuenta={articulos.length} />
              {categorias.map(([c, n]) => (
                <BotonCategoria key={c} activo={categoria === c} onClick={() => setCategoria(c)} label={c} cuenta={n} />
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Precio (MXN)</p>
            <div className="flex items-center gap-2">
              <input value={min} onChange={(e) => setMin(e.target.value)} type="number" min={0} placeholder="Mín." aria-label="Precio mínimo" className={`${CTRL} w-full`} />
              <span className="text-muted">–</span>
              <input value={max} onChange={(e) => setMax(e.target.value)} type="number" min={0} placeholder="Máx." aria-label="Precio máximo" className={`${CTRL} w-full`} />
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" checked={soloOfertas} onChange={(e) => setSoloOfertas(e.target.checked)} className="h-4 w-4 accent-primary" />
            Solo con descuento
          </label>
          {hayFiltros && (
            <button type="button" onClick={limpiar} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
              <X className="h-4 w-4" aria-hidden /> Limpiar filtros
            </button>
          )}
        </aside>

        {/* Resultados */}
        <div className="min-w-0">
          <p className="mb-3 text-sm text-muted">
            {lista.length === articulos.length ? `${lista.length} artículo(s) disponibles` : `${lista.length} de ${articulos.length} artículo(s)`}
          </p>
          {lista.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface px-6 py-16 text-center">
              <p className="font-semibold">No encontramos artículos con esos filtros</p>
              <p className="mt-1 text-sm text-muted">Prueba con otra búsqueda o quita algún filtro.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 2xl:grid-cols-4">
              {lista.map((a) => (
                <Tarjeta key={a.id} a={a} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function BotonCategoria({ activo, onClick, label, cuenta }: { activo: boolean; onClick: () => void; label: string; cuenta: number }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left text-sm transition ${
        activo ? "bg-primary text-primary-fg" : "border border-border bg-surface text-foreground hover:bg-surface-2 md:border-transparent md:bg-transparent"
      }`}
    >
      <span className="truncate">{label}</span>
      <span className={`text-xs tabular-nums ${activo ? "text-primary-fg/80" : "text-muted"}`}>{cuenta}</span>
    </button>
  );
}

function Tarjeta({ a }: { a: ArticuloCatalogo }) {
  const ahorro = a.precioReferencia ? Math.round((1 - a.precio / a.precioReferencia) * 100) : 0;
  return (
    <Link
      href={`/tienda/${a.id}`}
      className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-soft transition hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-card"
    >
      <div className="relative aspect-square w-full overflow-hidden bg-surface-2">
        {a.foto ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={a.foto} alt={a.titulo} loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted">
            <Package className="h-10 w-10" strokeWidth={1.5} aria-hidden />
          </div>
        )}
        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
          {a.destacado && (
            <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-fg shadow-soft">
              <Sparkles className="h-3 w-3" aria-hidden /> Destacado
            </span>
          )}
          {ahorro >= 5 && (
            <span className="rounded-full bg-success px-2 py-0.5 text-[11px] font-semibold text-white shadow-soft">-{ahorro}%</span>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col p-3 sm:p-4">
        <span className="truncate text-[11px] font-medium uppercase tracking-wide text-muted">{a.categoria}</span>
        <p className="mt-0.5 line-clamp-2 text-sm font-semibold text-foreground">{a.titulo}</p>
        <div className="mt-auto pt-2">
          {a.precioReferencia && <p className="text-xs text-muted line-through tabular-nums">{mxn.format(a.precioReferencia)}</p>}
          <p className="text-base font-bold tabular-nums text-primary sm:text-lg">{mxn.format(a.precio)}</p>
        </div>
      </div>
    </Link>
  );
}
