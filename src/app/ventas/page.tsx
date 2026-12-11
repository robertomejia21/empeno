import Link from "next/link";
import {
  listarPrendasEnVenta,
  listarClientes,
  listarVentas,
  listarPrendas,
  obtenerAjustes,
  listarEmpenos,
  listarPagos,
  obtenerReglasCalculo,
} from "@/lib/db/repo";
import { vencidosPorRematar, type VencidoPorRematar } from "@/lib/remates";
import { AgregarArticulo } from "@/components/ventas/AgregarArticulo";
import { ConfirmSubmit } from "@/components/actions-ui";
import { SwitchTienda } from "@/components/SwitchTienda";
import { EstrellaDestacado } from "@/components/EstrellaDestacado";
import { getUsuarioActual } from "@/lib/session";
import { puedeAcceder } from "@/lib/auth";
import { guardarArticuloTienda, enviarATienda } from "@/lib/actions";
import {
  OperacionVentaProvider,
  BotonesOperacion,
  type ArticuloOperacion,
} from "@/components/ventas/OperacionVenta";
import { formatMXN, formatFecha, hoyISO } from "@/lib/format";
import {
  Card,
  CardHeader,
  PageHeader,
  EmptyState,
  Badge,
} from "@/components/ui";
import { CopiarLinkTienda } from "@/components/CopiarLinkTienda";
import { APP_URL } from "@/lib/negocio";
import type { Prenda } from "@/lib/types";
import type { ArticuloTienda } from "@/lib/ajustesBase";
import {
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  ExternalLink,
  Gavel,
  Globe,
  ImageOff,
  ImagePlus,
  LayoutGrid,
  Package,
  Pencil,
  Receipt,
  Search,
  Table2,
  Tag,
  Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const POR_PAGINA = 15;

const inputCls =
  "w-full rounded-lg border border-border bg-surface-2 px-2.5 py-2 text-sm outline-none transition focus:border-primary-2 focus:bg-surface focus:ring-2 focus:ring-primary-2/20";
const inputSm =
  "w-full [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none rounded-md border border-border bg-surface-2 px-2 py-1.5 text-xs outline-none transition focus:border-primary-2 focus:bg-surface focus:ring-2 focus:ring-primary-2/20";



const FILTROS = [
  ["", "Todos"],
  ["publicados", "Publicados"],
  ["ocultos", "Ocultos"],
  ["destacados", "Destacados"],
  ["sinfoto", "Sin foto"],
] as const;

type Params = { ver?: string; q?: string; vista?: string; pag?: string };

export default async function VentasPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const { ver = "", q = "", vista: vistaParam, pag } = await searchParams;
  const vista = vistaParam === "tabla" ? "tabla" : "tarjetas";
  const [enVenta, ventas, prendas, ajustes, usuario, clientes, empenos, pagos, reglas] =
    await Promise.all([
      listarPrendasEnVenta(),
      listarVentas(),
      listarPrendas(),
      obtenerAjustes(),
      getUsuarioActual(),
      listarClientes(),
      listarEmpenos(),
      listarPagos(),
      obtenerReglasCalculo(),
    ]);
  const puedeOperar = !!usuario && usuario.rol !== "invitado";
  const puedeRematar =
    !!usuario && usuario.rol !== "invitado" && puedeAcceder(usuario.rol, "/remates");
  const vencidos = puedeRematar ? vencidosPorRematar(empenos, pagos, reglas) : [];
  const opcionesCliente = clientes.map((c) => ({
    id: c.id,
    nombre: [c.nombre, c.apellidoPaterno, c.apellidoMaterno]
      .filter(Boolean)
      .join(" "),
    telefono: c.telefono,
  }));
  const tienda = ajustes.tienda.articulos;
  const puedePublicar =
    !!usuario &&
    usuario.rol !== "invitado" &&
    puedeAcceder(usuario.rol, "/remates/tienda");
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
    if (ver === "destacados" && !c?.destacado) return false;
    if (ver === "sinfoto" && p.fotos.length > 0) return false;
    if (
      texto &&
      !`${p.folio} ${p.descripcion} ${p.categoria}`
        .toLowerCase()
        .includes(texto)
    )
      return false;
    return true;
  });

  const totalPaginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  const pagina = Math.min(Math.max(1, Number(pag) || 1), totalPaginas);
  const pagLista = lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);

  /** URL de /ventas conservando los parámetros actuales; los cambios de filtro regresan a la página 1. */
  const url = (cambios: Partial<Params>) => {
    const base: Params = {
      ver,
      q,
      vista: vista === "tabla" ? "tabla" : undefined,
      pag: String(pagina),
    };
    if (!("pag" in cambios)) base.pag = undefined;
    const final = { ...base, ...cambios };
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(final))
      if (v && !(k === "pag" && v === "1")) sp.set(k, v);
    const s = sp.toString();
    return s ? `/ventas?${s}` : "/ventas";
  };

  const ctx = { tienda, puedePublicar, puedeFotos };

  return (
    <OperacionVentaProvider clientes={opcionesCliente} habilitado={puedeOperar}>
      <PageHeader
        title="Ventas y tienda en línea"
        subtitle="Vende en mostrador y decide qué artículos en remate se publican en la tienda, con un solo precio"
        action={
          <div className="flex flex-wrap items-center gap-2">
            {puedeOperar && (
              <AgregarArticulo habilitado={puedeOperar} puedePublicar={puedePublicar} />
            )}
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
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <ResumenPOS
          etiqueta="Disponibles"
          valor={enVenta.length.toString()}
          icono={Tag}
        />
        <ResumenPOS
          etiqueta="Publicados en tienda"
          valor={`${publicados} de ${enVenta.length}`}
          icono={Globe}
          tono="success"
        />
        <ResumenPOS
          etiqueta="Sin foto"
          valor={sinFoto.toString()}
          icono={ImageOff}
          tono={sinFoto ? "danger" : "muted"}
        />
        <ResumenPOS
          etiqueta="Vendido hoy"
          valor={formatMXN(montoHoy)}
          icono={Receipt}
          tono="primary"
        />
        <ResumenPOS
          etiqueta="Ventas hoy"
          valor={ventasHoy.length.toString()}
          icono={CircleCheck}
        />
        <ResumenPOS
          etiqueta="Vendido histórico"
          valor={formatMXN(totalVendido)}
          icono={Wallet}
          tono="success"
        />
      </div>

      {vencidos.length > 0 && (
        <VencidosPorEnviar vencidos={vencidos} puedePublicar={puedePublicar} />
      )}

      <div className={vista === "tabla" ? "grid grid-cols-1 gap-6" : "grid grid-cols-1 gap-6 lg:grid-cols-3 2xl:grid-cols-4"}>
        {/* Catálogo de artículos a la venta */}
        <div className={vista === "tabla" ? "min-w-0" : "min-w-0 lg:col-span-2 2xl:col-span-3"}>
          {enVenta.length === 0 ? (
            <Card>
              <EmptyState
                titulo="Sin artículos a la venta"
                descripcion="Envía a tienda un empeño vencido sin refrendar o usa «Agregar artículo» para dar de alta mercancía directamente."
              />
            </Card>
          ) : (
            <>
              {/* Filtros + buscador + vista */}
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {FILTROS.map(([v, l]) => (
                    <Link
                      key={v}
                      href={url({ ver: v || undefined })}
                      className={`rounded-full border px-3 py-1 text-xs font-medium ${
                        ver === v
                          ? "border-primary bg-primary text-primary-fg"
                          : "border-border bg-surface text-muted hover:text-foreground"
                      }`}
                    >
                      {l}
                    </Link>
                  ))}
                </div>
                <div className="ml-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  <form
                    action="/ventas"
                    className="relative min-w-0 flex-1 sm:w-60 sm:flex-none"
                  >
                    {ver && <input type="hidden" name="ver" value={ver} />}
                    {vista === "tabla" && (
                      <input type="hidden" name="vista" value="tabla" />
                    )}
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                      aria-hidden
                    />
                    <input
                      name="q"
                      defaultValue={q}
                      placeholder="Buscar folio o artículo"
                      className={`${inputCls} py-1.5 pl-8`}
                    />
                  </form>
                  <div
                    className="inline-flex shrink-0 rounded-lg border border-border bg-surface p-0.5"
                    role="group"
                    aria-label="Vista"
                  >
                    {(
                      [
                        ["tarjetas", "Tarjetas", LayoutGrid],
                        ["tabla", "Tabla", Table2],
                      ] as const
                    ).map(([v, l, Icono]) => (
                      <Link
                        key={v}
                        href={url({
                          vista: v === "tabla" ? "tabla" : undefined,
                        })}
                        aria-pressed={vista === v}
                        title={`Ver como ${l.toLowerCase()}`}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                          vista === v
                            ? "bg-primary text-primary-fg shadow-soft"
                            : "text-muted hover:text-foreground"
                        }`}
                      >
                        <Icono className="h-3.5 w-3.5" aria-hidden />
                        <span className="hidden sm:inline">{l}</span>
                      </Link>
                    ))}
                  </div>
                </div>
              </div>

              {lista.length === 0 ? (
                <Card>
                  <EmptyState titulo="Sin artículos en este filtro" />
                </Card>
              ) : vista === "tabla" ? (
                <TablaArticulos prendas={pagLista} {...ctx} />
              ) : (
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                  {pagLista.map((p) => (
                    <TarjetaArticulo key={p.id} p={p} {...ctx} />
                  ))}
                </div>
              )}

              {lista.length > 0 && (
                <Paginacion
                  pagina={pagina}
                  totalPaginas={totalPaginas}
                  total={lista.length}
                  desde={(pagina - 1) * POR_PAGINA + 1}
                  hasta={Math.min(pagina * POR_PAGINA, lista.length)}
                  url={(n) => url({ pag: String(n) })}
                />
              )}
            </>
          )}
        </div>

        {/* Ventas recientes */}
        <Card className={vista === "tabla" ? "" : "self-start"}>
          <CardHeader
            title="Ventas recientes"
            subtitle={`${ventas.length} en total`}
            action={
              <Link
                href="/ventas/historial"
                className="text-xs font-medium text-primary hover:underline"
              >
                Ver historial →
              </Link>
            }
          />
          {ventas.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">
              Aún no hay ventas.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {ventas.slice(0, 12).map((v) => {
                const p = prendaDe(v.prendaId);
                return (
                  <li
                    key={v.id}
                    className="flex items-center justify-between gap-3 px-5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {v.folio} · {p?.descripcion ?? "Artículo"}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-foreground/80">
                        {v.compradorNombre ?? "Sin comprador registrado"}
                        {v.compradorTelefono ? ` · ${v.compradorTelefono}` : ""}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                        {formatFecha(v.fecha)}{" "}
                        <Badge tono="muted">{v.metodoPago}</Badge>
                        {v.descuento > 0 && (
                          <span>desc. {formatMXN(v.descuento)}</span>
                        )}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-success">
                      {formatMXN(v.precio)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </OperacionVentaProvider>
  );
}

const VENCIDOS_VISIBLES = 6;

/** Empeños vencidos que no se refrendaron: se mandan a la venta (y a la tienda) desde aquí. */
function VencidosPorEnviar({
  vencidos,
  puedePublicar,
}: {
  vencidos: VencidoPorRematar[];
  puedePublicar: boolean;
}) {
  const disponibles = vencidos.filter((v) => !v.protegido).length;
  return (
    <details
      open
      className="group mb-6 overflow-hidden rounded-xl border border-warning/40 bg-surface shadow-card"
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-warning-soft text-warning">
          <Gavel className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">
            Empeños vencidos sin refrendar
          </p>
          <p className="text-xs text-muted">
            {disponibles} listo(s) para enviar a la venta
            {vencidos.length > disponibles &&
              ` · ${vencidos.length - disponibles} protegido(s) por abono`}
          </p>
        </div>
        <ChevronRight
          className="h-4 w-4 text-muted transition group-open:rotate-90"
          aria-hidden
        />
      </summary>
      <ul className="grid grid-cols-1 gap-3 border-t border-border p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-3">
        {vencidos.slice(0, VENCIDOS_VISIBLES).map(({ e, calc, protegido, abonado }) => (
          <li
            key={e.id}
            className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-surface-2/40 p-3"
          >
            <div className="flex min-w-0 items-start gap-2.5">
              <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-border bg-surface">
                <Foto p={e.prenda} className="h-full w-full" />
              </div>
              <div className="min-w-0 flex-1">
                <Link
                  href={`/empenos/${e.id}`}
                  className="block truncate text-sm font-semibold text-foreground hover:text-primary"
                  title={e.prenda.descripcion}
                >
                  {e.folio} · {e.prenda.descripcion}
                </Link>
                <p className="truncate text-xs text-muted">
                  {e.cliente.nombre} {e.cliente.apellidoPaterno}
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                  <span className="rounded-full bg-danger-soft px-1.5 py-0.5 font-medium text-danger">
                    {Math.abs(calc.diasParaVencer)} días vencido
                  </span>
                  <span>venció {formatFecha(e.fechaVencimiento)}</span>
                  <span>avalúo {formatMXN(e.prenda.valorAvaluo)}</span>
                </p>
              </div>
            </div>
            {protegido ? (
              <span
                className="mt-auto rounded-lg bg-info-soft px-2.5 py-1.5 text-center text-xs font-medium text-info"
                title={`Abonado al refrendo: ${formatMXN(abonado)}`}
              >
                Con abono · protegido hasta {formatFecha(protegido)}
              </span>
            ) : (
              <form
                action={enviarATienda.bind(null, e.id)}
                className="mt-auto flex items-center gap-2 border-t border-border pt-2.5"
              >
                <input
                  name="precio"
                  type="number"
                  min={0}
                  step="1"
                  placeholder={`Precio ${e.prenda.valorAvaluo}`}
                  title="Precio de venta (vacío = avalúo)"
                  aria-label="Precio de venta"
                  className={`${inputSm} min-w-0 flex-1`}
                />
                {puedePublicar && (
                  <label
                    className="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-muted"
                    title="Publicar en la tienda en línea"
                  >
                    <input
                      type="checkbox"
                      name="publicar"
                      defaultChecked
                      className="h-3.5 w-3.5 accent-primary"
                    />
                    Publicar
                  </label>
                )}
                <ConfirmSubmit
                  tamano="sm"
                  className="shrink-0"
                  confirmacion={`¿Enviar ${e.folio} a la venta? El empeño pasa a remate y la prenda queda disponible en /ventas.`}
                >
                  <Globe className="h-3.5 w-3.5" aria-hidden />
                  Enviar
                </ConfirmSubmit>
              </form>
            )}
          </li>
        ))}
      </ul>
      {vencidos.length > VENCIDOS_VISIBLES && (
        <Link
          href="/remates"
          className="block border-t border-border px-5 py-2.5 text-center text-xs font-medium text-primary hover:underline"
        >
          Ver los {vencidos.length} vencidos en Remates →
        </Link>
      )}
    </details>
  );
}

function articuloOperacion(p: Prenda, precio: number): ArticuloOperacion {
  return {
    id: p.id,
    folio: p.folio,
    descripcion: p.descripcion,
    categoria: p.categoria,
    valorAvaluo: p.valorAvaluo,
    precio,
    foto: p.fotos[0] ?? null,
  };
}

type Ctx = {
  tienda: Record<string, ArticuloTienda>;
  puedePublicar: boolean;
  puedeFotos: boolean;
};

function Foto({ p, className }: { p: Prenda; className: string }) {
  return p.fotos[0] ? (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={p.fotos[0]}
      alt={p.descripcion}
      loading="lazy"
      className={`object-cover ${className}`}
    />
  ) : (
    <span
      className={`flex items-center justify-center bg-surface-2 text-muted ${className}`}
    >
      <Package
        className="h-1/3 w-1/3 max-h-8 max-w-8"
        strokeWidth={1.5}
        aria-hidden
      />
    </span>
  );
}

/** Tarjeta compacta de un artículo a la venta. */
function TarjetaArticulo({
  p,
  tienda,
  puedePublicar,
  puedeFotos,
}: { p: Prenda } & Ctx) {
  const c = tienda[p.id];
  const precio = c?.precio ?? p.valorAvaluo;
  return (
    <div className="shadow-card group flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface transition hover:shadow-elevated">
      <div className="relative">
        <Link
          href={`/prendas/${p.id}`}
          className="block aspect-[4/3] overflow-hidden bg-surface-2"
        >
          <Foto
            p={p}
            className="h-full w-full transition group-hover:scale-105"
          />
        </Link>
        <span className="pointer-events-none absolute left-1.5 top-1.5 max-w-[70%] truncate rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white">
          {p.categoria}
        </span>
        <EstrellaDestacado
          prendaId={p.id}
          destacado={!!c?.destacado}
          editable={puedePublicar}
          className="absolute right-1.5 top-1.5"
        />
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-2.5">
        <div className="min-w-0">
          <p
            className="truncate text-[13px] font-semibold text-foreground"
            title={p.descripcion}
          >
            {p.descripcion}
          </p>
          <p className="truncate text-[11px] text-muted">
            {p.folio} · avalúo {formatMXN(p.valorAvaluo)}
          </p>
        </div>
        <div className="space-y-1.5">
          <p
            className="text-base font-bold leading-none tracking-tight text-foreground"
            title={
              c?.precio
                ? "Precio publicado"
                : "Sin precio propio: se usa el avalúo"
            }
          >
            {formatMXN(precio)}
          </p>
          <SwitchTienda
            prendaId={p.id}
            visible={!!c?.visible}
            editable={puedePublicar}
            compacto
          />
        </div>

        {puedePublicar && (
          <EditarPublicacion p={p} c={c} puedeFotos={puedeFotos} />
        )}

        <div className="mt-auto border-t border-border pt-2">
          <BotonesOperacion art={articuloOperacion(p, precio)} />
        </div>
      </div>
    </div>
  );
}

/** Formulario desplegable para editar precio, descripción y destacado de la publicación. */
function EditarPublicacion({
  p,
  c,
  puedeFotos,
  flotante = false,
}: {
  p: Prenda;
  c: ArticuloTienda | undefined;
  puedeFotos: boolean;
  flotante?: boolean;
}) {
  const campos = <CamposPublicacion p={p} c={c} puedeFotos={puedeFotos} />;
  if (flotante) {
    // En la tabla se usa un popover nativo: se dibuja encima de todo y no lo recorta el scroll horizontal.
    const id = `pub-${p.id}`;
    return (
      <>
        <button
          type="button"
          popoverTarget={id}
          title="Editar publicación"
          className="inline-flex items-center justify-center rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-foreground"
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden />
          <span className="sr-only">Editar publicación</span>
        </button>
        <div
          id={id}
          popover="auto"
          className="m-auto w-80 max-w-[92vw] rounded-xl border border-border bg-surface p-4 text-left text-foreground shadow-elevated backdrop:bg-black/30"
        >
          <p className="mb-0.5 truncate text-sm font-semibold">
            {p.descripcion}
          </p>
          <p className="mb-3 text-[11px] text-muted">
            {p.folio} · avalúo {formatMXN(p.valorAvaluo)}
          </p>
          <form
            action={guardarArticuloTienda.bind(null, p.id)}
            className="space-y-2"
          >
            {campos}
          </form>
        </div>
      </>
    );
  }
  return (
    <details className="rounded-md border border-border open:bg-surface-2">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-muted hover:text-foreground">
        <Pencil className="h-3.5 w-3.5" aria-hidden />
        Editar publicación
      </summary>
      <form
        action={guardarArticuloTienda.bind(null, p.id)}
        className="space-y-2 px-2 pb-2"
      >
        {campos}
      </form>
    </details>
  );
}

function CamposPublicacion({
  p,
  c,
  puedeFotos,
}: {
  p: Prenda;
  c: ArticuloTienda | undefined;
  puedeFotos: boolean;
}) {
  return (
    <>
      <input type="hidden" name="conservarVisible" value="1" />
      <label className="block">
        <span className="mb-0.5 block text-[11px] font-medium text-muted">
          Precio (tienda y mostrador)
        </span>
        <input
          name="precio"
          type="number"
          min={0}
          step="1"
          defaultValue={c?.precio ?? ""}
          placeholder={String(p.valorAvaluo)}
          className={inputSm}
        />
      </label>
      <label className="block">
        <span className="mb-0.5 block text-[11px] font-medium text-muted">
          Descripción para el público
        </span>
        <textarea
          name="descripcion"
          rows={2}
          maxLength={300}
          defaultValue={c?.descripcion ?? ""}
          placeholder="Opcional"
          className={inputSm}
        />
      </label>
      <label className="flex cursor-pointer items-center gap-2 text-xs">
        <input
          type="checkbox"
          name="destacado"
          defaultChecked={c?.destacado ?? false}
          className="h-3.5 w-3.5 accent-primary"
        />
        Destacado en la tienda
      </label>
      <div className="flex items-center justify-between gap-2">
        {puedeFotos ? (
          <Link
            href={`/prendas/${p.id}`}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden />{" "}
            {p.fotos.length ? `Fotos (${p.fotos.length})` : "Agregar fotos"}
          </Link>
        ) : (
          <span />
        )}
        <button className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-fg hover:opacity-90">
          Guardar
        </button>
      </div>
      {c?.visible && (
        <a
          href={`/tienda/${p.id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="block text-right text-[11px] font-medium text-muted hover:text-foreground"
        >
          Ver en la tienda ↗
        </a>
      )}
    </>
  );
}

/** Vista de tabla: una fila por artículo con publicación y venta en línea. */
function TablaArticulos({
  prendas,
  tienda,
  puedePublicar,
  puedeFotos,
}: { prendas: Prenda[] } & Ctx) {
  return (
    <Card className="overflow-visible">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] font-medium uppercase tracking-wide text-muted">
              <th className="px-3 py-2.5">Artículo</th>
              <th className="px-3 py-2.5 text-right">Avalúo</th>
              <th className="px-3 py-2.5 text-right">Precio</th>
              <th className="px-3 py-2.5">Tienda</th>
              <th className="px-3 py-2.5">Vender / apartar</th>
              <th className="px-2 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {prendas.map((p) => {
              const c = tienda[p.id];
              const precio = c?.precio ?? p.valorAvaluo;
              return (
                <tr key={p.id} className="align-middle hover:bg-surface-2/50">
                  <td className="px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Link
                        href={`/prendas/${p.id}`}
                        className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-border"
                      >
                        <Foto p={p} className="h-full w-full" />
                      </Link>
                      <div className="min-w-0">
                        <p
                          className="max-w-[340px] truncate font-medium text-foreground"
                          title={p.descripcion}
                        >
                          {p.descripcion}
                        </p>
                        <p className="text-[11px] text-muted">
                          {p.folio} · {p.categoria} ·{" "}
                          {p.fotos.length ? (
                            `${p.fotos.length} foto(s)`
                          ) : (
                            <span className="text-danger">sin foto</span>
                          )}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-muted">
                    {formatMXN(p.valorAvaluo)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums text-foreground">
                    {formatMXN(precio)}
                    {!c?.precio && (
                      <span className="block text-[10px] font-normal text-muted">
                        avalúo
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <SwitchTienda
                        prendaId={p.id}
                        visible={!!c?.visible}
                        editable={puedePublicar}
                        compacto
                      />
                      <EstrellaDestacado
                        prendaId={p.id}
                        destacado={!!c?.destacado}
                        editable={puedePublicar}
                        className="h-6 w-6"
                      />
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <BotonesOperacion art={articuloOperacion(p, precio)} compacto />
                  </td>
                  <td className="px-2 py-2 text-right">
                    {puedePublicar && (
                      <EditarPublicacion
                        p={p}
                        c={c}
                        puedeFotos={puedeFotos}
                        flotante
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Paginacion({
  pagina,
  totalPaginas,
  total,
  desde,
  hasta,
  url,
}: {
  pagina: number;
  totalPaginas: number;
  total: number;
  desde: number;
  hasta: number;
  url: (n: number) => string;
}) {
  // Números visibles: primera, última y las vecinas de la actual.
  const nums = Array.from({ length: totalPaginas }, (_, i) => i + 1).filter(
    (n) => n === 1 || n === totalPaginas || Math.abs(n - pagina) <= 1,
  );
  const btn =
    "inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs font-medium";
  return (
    <nav
      className="mt-4 flex flex-wrap items-center justify-between gap-3"
      aria-label="Paginación"
    >
      <p className="text-xs text-muted">
        {desde}–{hasta} de {total} artículo(s)
      </p>
      {totalPaginas > 1 && (
        <div className="flex items-center gap-1">
          {pagina > 1 ? (
            <Link
              href={url(pagina - 1)}
              className={`${btn} border-border bg-surface text-muted hover:text-foreground`}
              aria-label="Anterior"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </Link>
          ) : (
            <span
              className={`${btn} border-border bg-surface text-muted opacity-40`}
              aria-hidden
            >
              <ChevronLeft className="h-4 w-4" />
            </span>
          )}
          {nums.map((n, i) => (
            <span key={n} className="flex items-center gap-1">
              {i > 0 && n - nums[i - 1] > 1 && (
                <span className="px-0.5 text-xs text-muted">…</span>
              )}
              <Link
                href={url(n)}
                aria-current={n === pagina ? "page" : undefined}
                className={`${btn} ${n === pagina ? "border-primary bg-primary text-primary-fg" : "border-border bg-surface text-muted hover:text-foreground"}`}
              >
                {n}
              </Link>
            </span>
          ))}
          {pagina < totalPaginas ? (
            <Link
              href={url(pagina + 1)}
              className={`${btn} border-border bg-surface text-muted hover:text-foreground`}
              aria-label="Siguiente"
            >
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
          ) : (
            <span
              className={`${btn} border-border bg-surface text-muted opacity-40`}
              aria-hidden
            >
              <ChevronRight className="h-4 w-4" />
            </span>
          )}
        </div>
      )}
    </nav>
  );
}

function ResumenPOS({
  etiqueta,
  valor,
  icono,
  tono = "muted",
}: {
  etiqueta: string;
  valor: string;
  icono: LucideIcon;
  tono?: "muted" | "primary" | "success" | "danger";
}) {
  const Icono = icono;
  const color =
    tono === "primary"
      ? "text-primary"
      : tono === "success"
        ? "text-success"
        : tono === "danger"
          ? "text-danger"
          : "text-foreground";
  const iconBg =
    tono === "primary"
      ? "bg-primary-soft text-primary"
      : tono === "success"
        ? "bg-success-soft text-success"
        : tono === "danger"
          ? "bg-danger-soft text-danger"
          : "bg-surface-2 text-muted";
  return (
    <Card className="min-w-0 p-3.5">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-[13px] font-medium text-muted">{etiqueta}</p>
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${iconBg}`}
        >
          <Icono className="h-4 w-4" aria-hidden />
        </span>
      </div>
      <p
        className={`mt-2 truncate text-lg font-bold leading-none tracking-tight tabular-nums sm:text-xl ${color}`}
      >
        {valor}
      </p>
    </Card>
  );
}
