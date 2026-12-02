import Link from "next/link";
import { listarVentas, listarPrendas, listarApartados } from "@/lib/db/repo";
import { formatMXN, formatFechaHora } from "@/lib/format";
import { Card, PageHeader, EmptyState, Badge, ResumenChips, VolverLink } from "@/components/ui";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";

export const metadata = { title: "Historial de ventas" };

const POR_PAGINA = 15;

type Params = { q?: string; desde?: string; hasta?: string; pag?: string };

export default async function HistorialVentasPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { q = "", desde = "", hasta = "", pag } = await searchParams;
  const [ventas, prendas, apartados] = await Promise.all([listarVentas(), listarPrendas(), listarApartados()]);
  const prendaPorId = new Map(prendas.map((p) => [p.id, p]));
  const apartadoPorId = new Map(apartados.map((a) => [a.id, a]));

  const texto = q.trim().toLowerCase();
  const lista = ventas.filter((v) => {
    const dia = (v.fecha ?? "").slice(0, 10);
    if (desde && dia < desde) return false;
    if (hasta && dia > hasta) return false;
    if (texto) {
      const p = prendaPorId.get(v.prendaId);
      const campos = `${v.folio} ${p?.folio ?? ""} ${p?.descripcion ?? ""} ${v.compradorNombre ?? ""} ${v.compradorTelefono ?? ""} ${v.vendedor ?? ""}`;
      if (!campos.toLowerCase().includes(texto)) return false;
    }
    return true;
  });

  const total = lista.reduce((s, v) => s + v.precio, 0);
  const descuentos = lista.reduce((s, v) => s + (v.descuento ?? 0), 0);
  const totalPaginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  const pagina = Math.min(Math.max(1, Number(pag) || 1), totalPaginas);
  const pagLista = lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);

  const url = (n: number) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (desde) sp.set("desde", desde);
    if (hasta) sp.set("hasta", hasta);
    if (n > 1) sp.set("pag", String(n));
    const s = sp.toString();
    return s ? `/ventas/historial?${s}` : "/ventas/historial";
  };

  const inputCls =
    "rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 text-sm outline-none focus:border-primary-2 focus:bg-surface focus:ring-2 focus:ring-primary-2/20";

  return (
    <div>
      <div className="mb-3">
        <VolverLink href="/ventas" label="Ventas y tienda" />
      </div>
      <PageHeader title="Historial de ventas" subtitle="A quién se vendió, cuándo, con qué descuento y quién atendió" />

      <ResumenChips
        items={[
          { label: "Ventas", valor: lista.length },
          { label: "Total vendido", valor: formatMXN(total), tono: "success" },
          { label: "Descuentos", valor: formatMXN(descuentos), tono: descuentos ? "warning" : "muted" },
          { label: "Ticket promedio", valor: formatMXN(lista.length ? total / lista.length : 0) },
        ]}
      />

      <form action="/ventas/historial" className="mb-4 flex flex-wrap items-end gap-2">
        <label className="relative min-w-0 flex-1 basis-60">
          <span className="sr-only">Buscar</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input name="q" defaultValue={q} placeholder="Folio, artículo, comprador, teléfono o vendedor" className={`${inputCls} w-full pl-8`} />
        </label>
        <label className="flex flex-col gap-0.5 text-[11px] text-muted">
          Desde
          <input type="date" name="desde" defaultValue={desde} className={inputCls} />
        </label>
        <label className="flex flex-col gap-0.5 text-[11px] text-muted">
          Hasta
          <input type="date" name="hasta" defaultValue={hasta} className={inputCls} />
        </label>
        <button className="rounded-lg bg-primary px-4 py-1.5 text-sm font-medium text-primary-fg hover:opacity-90">Filtrar</button>
        {(q || desde || hasta) && (
          <Link href="/ventas/historial" className="px-2 py-1.5 text-sm text-muted hover:text-foreground">
            Limpiar
          </Link>
        )}
      </form>

      {lista.length === 0 ? (
        <Card>
          <EmptyState titulo={ventas.length ? "Sin ventas con estos filtros" : "Aún no hay ventas"} />
        </Card>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] font-medium uppercase tracking-wide text-muted">
                  <th className="px-3 py-2.5">Folio · fecha</th>
                  <th className="px-3 py-2.5">Artículo</th>
                  <th className="px-3 py-2.5">Comprador</th>
                  <th className="px-3 py-2.5 text-right">Precio</th>
                  <th className="px-3 py-2.5 text-right">Descuento</th>
                  <th className="px-3 py-2.5 text-right">Total</th>
                  <th className="px-3 py-2.5">Pago</th>
                  <th className="px-3 py-2.5">Atendió</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pagLista.map((v) => {
                  const p = prendaPorId.get(v.prendaId);
                  const ap = v.apartadoId ? apartadoPorId.get(v.apartadoId) : undefined;
                  return (
                    <tr key={v.id} className="align-top hover:bg-surface-2/50">
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <p className="font-medium text-foreground">{v.folio}</p>
                        <p className="text-[11px] text-muted">{formatFechaHora(v.fecha)}</p>
                        {ap && <p className="text-[11px] text-info">de apartado {ap.folio}</p>}
                      </td>
                      <td className="px-3 py-2.5">
                        {p ? (
                          <Link href={`/prendas/${p.id}`} className="block max-w-[260px] truncate font-medium text-foreground hover:underline" title={p.descripcion}>
                            {p.descripcion}
                          </Link>
                        ) : (
                          <span className="text-muted">Artículo</span>
                        )}
                        <p className="text-[11px] text-muted">{p ? `${p.folio} · ${p.categoria}` : ""}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        {v.compradorNombre ? (
                          <>
                            <p className="max-w-[200px] truncate text-foreground" title={v.compradorNombre}>
                              {v.compradorNombre}
                            </p>
                            <p className="text-[11px] text-muted">
                              {v.compradorTelefono ? (
                                <a href={`tel:${v.compradorTelefono}`} className="hover:underline">{v.compradorTelefono}</a>
                              ) : null}
                              {v.compradorEmail ? `${v.compradorTelefono ? " · " : ""}${v.compradorEmail}` : ""}
                            </p>
                            {v.clienteId && (
                              <Link href={`/clientes/${v.clienteId}`} className="text-[11px] text-primary hover:underline">
                                Ver cliente
                              </Link>
                            )}
                          </>
                        ) : v.clienteId ? (
                          <Link href={`/clientes/${v.clienteId}`} className="text-primary hover:underline">Ver cliente</Link>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-muted">
                        {formatMXN(v.precioLista ?? v.precio)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                        {v.descuento > 0 ? <span className="text-warning">− {formatMXN(v.descuento)}</span> : <span className="text-muted">—</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-success">{formatMXN(v.precio)}</td>
                      <td className="px-3 py-2.5">
                        <Badge tono="muted">{v.metodoPago}</Badge>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-muted">
                        {v.vendedor ?? "—"}
                        {v.notas && <p className="mt-0.5 max-w-[180px] truncate" title={v.notas}>{v.notas}</p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {lista.length > 0 && (
        <nav className="mt-4 flex flex-wrap items-center justify-between gap-3" aria-label="Paginación">
          <p className="text-xs text-muted">
            {(pagina - 1) * POR_PAGINA + 1}–{Math.min(pagina * POR_PAGINA, lista.length)} de {lista.length} venta(s)
          </p>
          {totalPaginas > 1 && (
            <div className="flex items-center gap-1">
              <PagBtn href={pagina > 1 ? url(pagina - 1) : null} label="Anterior">
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </PagBtn>
              <span className="px-2 text-xs text-muted">
                Página {pagina} de {totalPaginas}
              </span>
              <PagBtn href={pagina < totalPaginas ? url(pagina + 1) : null} label="Siguiente">
                <ChevronRight className="h-4 w-4" aria-hidden />
              </PagBtn>
            </div>
          )}
        </nav>
      )}
    </div>
  );
}

function PagBtn({ href, label, children }: { href: string | null; label: string; children: React.ReactNode }) {
  const cls = "inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-muted";
  return href ? (
    <Link href={href} aria-label={label} className={`${cls} hover:text-foreground`}>
      {children}
    </Link>
  ) : (
    <span className={`${cls} opacity-40`} aria-hidden>
      {children}
    </span>
  );
}
