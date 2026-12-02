import Link from "next/link";
import { listarPrendasEnVenta, listarVentas, listarPrendas, obtenerAjustes } from "@/lib/db/repo";
import { SwitchTienda } from "@/components/SwitchTienda";
import { getUsuarioActual } from "@/lib/session";
import { puedeAcceder } from "@/lib/auth";
import { registrarVenta, guardarArticuloTienda } from "@/lib/actions";
import { formatMXN, formatFecha, hoyISO } from "@/lib/format";
import { Card, CardHeader, PageHeader, EmptyState, Badge } from "@/components/ui";
import { ConfirmSubmit } from "@/components/actions-ui";
import { CopiarLinkTienda } from "@/components/CopiarLinkTienda";
import { APP_URL } from "@/lib/negocio";
import {
  CircleCheck, ExternalLink, Globe, ImageOff, ImagePlus, Package, Pencil, Receipt, Search, ShoppingCart, Star, Tag, Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const inputCls =
  "w-full rounded-lg border border-border bg-surface-2 px-2.5 py-2 text-sm outline-none transition focus:border-primary-2 focus:bg-surface focus:ring-2 focus:ring-primary-2/20";

const FILTROS = [
  ["", "Todos"],
  ["publicados", "Publicados"],
  ["ocultos", "Ocultos"],
  ["sinfoto", "Sin foto"],
] as const;

export default async function VentasPage({ searchParams }: { searchParams: Promise<{ ver?: string; q?: string }> }) {
  const { ver = "", q = "" } = await searchParams;
  const [enVenta, ventas, prendas, ajustes, usuario] = await Promise.all([
    listarPrendasEnVenta(),
    listarVentas(),
    listarPrendas(),
    obtenerAjustes(),
    getUsuarioActual(),
  ]);
  const tienda = ajustes.tienda.articulos;
  const puedePublicar = !!usuario && usuario.rol !== "invitado" && puedeAcceder(usuario.rol, "/remates/tienda");
  const puedeFotos = !!usuario && puedeAcceder(usuario.rol, "/prendas");

  const prendaDe = (id: string) => prendas.find((p) => p.id === id);
  const totalVendido = ventas.reduce((s, v) => s + v.precio, 0);
  const hoy = hoyISO();
  const ventasHoy = ventas.filter((v) => (v.fecha ?? "").slice(0, 10) === hoy);
  const montoHoy = ventasHoy.reduce((s, v) => s + v.precio, 0);

  const publicados = enVenta.filter((p) => tienda[p.id]?.visible).length;
  const sinFoto = enVenta.filter((p) => p.fotos.length === 0).length;

  const texto = q.trim().toLowerCase();
  const lista = enVenta.filter((p) => {
    const c = tienda[p.id];
    if (ver === "publicados" && !c?.visible) return false;
    if (ver === "ocultos" && c?.visible) return false;
    if (ver === "sinfoto" && p.fotos.length > 0) return false;
    if (texto && !`${p.folio} ${p.descripcion} ${p.categoria}`.toLowerCase().includes(texto)) return false;
    return true;
  });
  const urlFiltro = (v: string) => {
    const sp = new URLSearchParams();
    if (v) sp.set("ver", v);
    if (q) sp.set("q", q);
    const s = sp.toString();
    return s ? `/ventas?${s}` : "/ventas";
  };

  return (
    <div>
      <PageHeader
        title="Ventas y tienda en línea"
        subtitle="Vende en mostrador y decide qué artículos en remate se publican en la tienda, con un solo precio"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <CopiarLinkTienda url={`${APP_URL.replace(/\/$/, "")}/tienda`} />
            <a
              href="/tienda"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3.5 py-2 text-sm font-medium text-foreground shadow-soft hover:bg-surface-2"
            >
              <ExternalLink className="h-4 w-4" aria-hidden /> Ver tienda
            </a>
          </div>
        }
      />

      {/* Resumen */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 2xl:grid-cols-6">
        <ResumenPOS etiqueta="Disponibles" valor={enVenta.length.toString()} icono={Tag} />
        <ResumenPOS etiqueta="Publicados en tienda" valor={`${publicados} de ${enVenta.length}`} icono={Globe} tono="success" />
        <ResumenPOS etiqueta="Sin foto" valor={sinFoto.toString()} icono={ImageOff} tono={sinFoto ? "danger" : "muted"} />
        <ResumenPOS etiqueta="Vendido hoy" valor={formatMXN(montoHoy)} icono={Receipt} tono="primary" />
        <ResumenPOS etiqueta="Ventas hoy" valor={ventasHoy.length.toString()} icono={CircleCheck} />
        <ResumenPOS etiqueta="Vendido histórico" valor={formatMXN(totalVendido)} icono={Wallet} tono="success" />
      </div>

      <div className="grid gap-6 lg:grid-cols-3 2xl:grid-cols-4">
        {/* Catálogo de artículos a la venta */}
        <div className="min-w-0 lg:col-span-2 2xl:col-span-3">
          {enVenta.length === 0 ? (
            <Card>
              <EmptyState
                titulo="Sin artículos a la venta"
                descripcion="Los artículos aparecen aquí cuando un empeño vencido se envía a remate."
              />
            </Card>
          ) : (
            <>
              {/* Filtros + buscador */}
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {FILTROS.map(([v, l]) => (
                    <Link
                      key={v}
                      href={urlFiltro(v)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium ${
                        ver === v ? "border-primary bg-primary text-primary-fg" : "border-border bg-surface text-muted hover:text-foreground"
                      }`}
                    >
                      {l}
                    </Link>
                  ))}
                </div>
                <form action="/ventas" className="relative w-full sm:w-64">
                  {ver && <input type="hidden" name="ver" value={ver} />}
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
                  <input name="q" defaultValue={q} placeholder="Buscar folio o artículo" className={`${inputCls} pl-8`} />
                </form>
              </div>

              {lista.length === 0 ? (
                <Card>
                  <EmptyState titulo="Sin artículos en este filtro" />
                </Card>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                  {lista.map((p) => {
                    const c = tienda[p.id];
                    const precio = c?.precio ?? p.valorAvaluo;
                    return (
                      <div
                        key={p.id}
                        className="shadow-card group flex flex-col overflow-hidden rounded-2xl border border-border bg-surface transition hover:shadow-elevated"
                      >
                        {/* Foto */}
                        <Link href={`/prendas/${p.id}`} className="relative block aspect-square overflow-hidden bg-surface-2">
                          {p.fotos[0] ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img src={p.fotos[0]} alt={p.descripcion} className="h-full w-full object-cover transition group-hover:scale-105" />
                          ) : (
                            <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted">
                              <Package className="h-10 w-10" strokeWidth={1.5} aria-hidden />
                              <span className="text-[11px]">Sin foto</span>
                            </span>
                          )}
                          <span className="absolute left-2 top-2 flex gap-1">
                            <Badge tono="muted">{p.categoria}</Badge>
                            {c?.destacado && (
                              <Badge tono="primary">
                                <Star className="mr-0.5 inline h-3 w-3" aria-hidden /> Destacado
                              </Badge>
                            )}
                          </span>
                        </Link>

                        <div className="flex flex-1 flex-col p-4">
                          <p className="line-clamp-2 text-sm font-semibold text-foreground">{p.descripcion}</p>
                          <p className="mt-0.5 text-xs text-muted">
                            {p.folio} · avalúo {formatMXN(p.valorAvaluo)}
                          </p>
                          <p className="mt-2 text-lg font-bold tracking-tight text-foreground">
                            {formatMXN(precio)}
                            {!c?.precio && <span className="ml-1.5 text-[11px] font-normal text-muted">(avalúo)</span>}
                          </p>

                          {/* Tienda en línea */}
                          <div className="mt-2">
                            <SwitchTienda prendaId={p.id} visible={!!c?.visible} editable={puedePublicar} />
                          </div>

                          {puedePublicar ? (
                            <details className="mt-2 rounded-lg border border-border bg-surface-2/50 open:bg-surface-2">
                              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-xs font-medium text-muted hover:text-foreground">
                                <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar publicación
                              </summary>
                              <form action={guardarArticuloTienda.bind(null, p.id)} className="space-y-2 px-3 pb-3">
                                <input type="hidden" name="conservarVisible" value="1" />
                                <label className="block">
                                  <span className="mb-1 block text-[11px] font-medium text-muted">Precio (tienda y mostrador)</span>
                                  <input
                                    name="precio"
                                    type="number"
                                    min={0}
                                    step="1"
                                    defaultValue={c?.precio ?? ""}
                                    placeholder={String(p.valorAvaluo)}
                                    className={inputCls}
                                  />
                                </label>
                                <label className="block">
                                  <span className="mb-1 block text-[11px] font-medium text-muted">Descripción para el público</span>
                                  <textarea
                                    name="descripcion"
                                    rows={2}
                                    maxLength={300}
                                    defaultValue={c?.descripcion ?? ""}
                                    placeholder="Opcional"
                                    className={inputCls}
                                  />
                                </label>
                                <label className="flex cursor-pointer items-center gap-2 text-sm">
                                  <input type="checkbox" name="destacado" defaultChecked={c?.destacado ?? false} className="h-4 w-4 accent-primary" />
                                  Destacado en la tienda
                                </label>
                                <div className="flex items-center justify-between gap-2 pt-1">
                                  {puedeFotos ? (
                                    <Link href={`/prendas/${p.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                                      <ImagePlus className="h-3.5 w-3.5" aria-hidden /> {p.fotos.length ? `Fotos (${p.fotos.length})` : "Agregar fotos"}
                                    </Link>
                                  ) : (
                                    <span />
                                  )}
                                  <button className="rounded-lg bg-primary px-3.5 py-1.5 text-sm font-medium text-primary-fg hover:opacity-90">
                                    Guardar
                                  </button>
                                </div>
                                {c?.visible && (
                                  <a
                                    href={`/tienda/${p.id}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block text-right text-xs font-medium text-muted hover:text-foreground"
                                  >
                                    Ver en la tienda ↗
                                  </a>
                                )}
                              </form>
                            </details>
                          ) : (
                            c?.descripcion && <p className="mt-2 line-clamp-2 text-xs text-muted">{c.descripcion}</p>
                          )}

                          {/* Venta en mostrador */}
                          <div className="h-3" />
                          <form action={registrarVenta} className="mt-auto space-y-2 border-t border-border pt-3">
                            <input type="hidden" name="prendaId" value={p.id} />
                            <div className="grid grid-cols-2 gap-2">
                              <label className="block">
                                <span className="mb-1 block text-[11px] font-medium text-muted">Cobrar</span>
                                <div className="relative">
                                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-muted">$</span>
                                  <input
                                    name="precio"
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    required
                                    defaultValue={precio}
                                    className={`${inputCls} pl-6 font-semibold text-foreground`}
                                  />
                                </div>
                              </label>
                              <label className="block">
                                <span className="mb-1 block text-[11px] font-medium text-muted">Pago</span>
                                <select name="metodoPago" className={inputCls}>
                                  <option value="efectivo">Efectivo</option>
                                  <option value="tarjeta">Tarjeta</option>
                                  <option value="transferencia">Transferencia</option>
                                </select>
                              </label>
                            </div>
                            <p className="text-[11px] text-muted">
                              Puedes ajustar el cobro aquí sin cambiar el precio publicado. Descuentos de más del 40% del avalúo requieren Gerencia o Dirección General.
                            </p>
                            <ConfirmSubmit confirmacion={`¿Registrar la venta de ${p.descripcion}?`} className="w-full">
                              <ShoppingCart className="h-4 w-4" aria-hidden />
                              Vender
                            </ConfirmSubmit>
                          </form>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Ventas recientes */}
        <Card className="self-start">
          <CardHeader title="Ventas recientes" subtitle={`${ventas.length} en total`} />
          {ventas.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">Aún no hay ventas.</p>
          ) : (
            <ul className="divide-y divide-border">
              {ventas.slice(0, 12).map((v) => {
                const p = prendaDe(v.prendaId);
                return (
                  <li key={v.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {v.folio} · {p?.descripcion ?? "Artículo"}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                        {formatFecha(v.fecha)} <Badge tono="muted">{v.metodoPago}</Badge>
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-success">{formatMXN(v.precio)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function ResumenPOS({
  etiqueta, valor, icono, tono = "muted",
}: {
  etiqueta: string; valor: string; icono: LucideIcon; tono?: "muted" | "primary" | "success" | "danger";
}) {
  const Icono = icono;
  const color =
    tono === "primary" ? "text-primary" : tono === "success" ? "text-success" : tono === "danger" ? "text-danger" : "text-foreground";
  const iconBg =
    tono === "primary"
      ? "bg-primary-soft text-primary"
      : tono === "success"
        ? "bg-success-soft text-success"
        : tono === "danger"
          ? "bg-danger-soft text-danger"
          : "bg-surface-2 text-muted";
  return (
    <Card className="min-w-0 p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-[13px] font-medium text-muted">{etiqueta}</p>
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${iconBg}`}>
          <Icono className="h-4 w-4" aria-hidden />
        </span>
      </div>
      <p className={`mt-2 truncate text-lg font-bold leading-none tracking-tight tabular-nums sm:text-2xl ${color}`}>{valor}</p>
    </Card>
  );
}
