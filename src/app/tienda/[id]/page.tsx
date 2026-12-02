import Link from "next/link";
import { notFound } from "next/navigation";
import { obtenerArticuloTienda, listarArticulosTienda } from "@/lib/tienda";
import { obtenerAjustes } from "@/lib/db/repo";
import { textoHorario } from "@/lib/ajustesBase";
import { formatMXN } from "@/lib/format";
import { EMPRESA } from "@/lib/compliance";
import { TiendaShell, MAPS_SUCURSAL, ligaWhatsApp } from "../TiendaShell";
import { Galeria } from "./Galeria";
import { ArrowLeft, Clock, MapPin, MessageCircle, Package, Sparkles } from "lucide-react";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await obtenerArticuloTienda(id);
  if (!a) return { title: "Artículo no disponible — Jesed Presta" };
  return {
    title: `${a.titulo} · ${formatMXN(a.precio)} — Jesed Presta`,
    description: a.descripcion ?? `${a.categoria} en remate. Visítanos en ${EMPRESA.ciudad}.`,
  };
}

export default async function ArticuloTiendaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [a, ajustes] = await Promise.all([obtenerArticuloTienda(id), obtenerAjustes()]);
  if (!a) notFound();

  const relacionados = (await listarArticulosTienda()).filter((x) => x.id !== a.id && x.categoria === a.categoria).slice(0, 4);
  const ahorro = a.precioReferencia ? Math.round((1 - a.precio / a.precioReferencia) * 100) : 0;
  const horario = textoHorario(ajustes.horario);

  return (
    <TiendaShell horario={horario}>
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-5">
        <Link href="/tienda" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Volver a la tienda
        </Link>

        <div className="grid gap-8 lg:grid-cols-2">
          <Galeria fotos={a.fotos} titulo={a.titulo} />

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted">{a.categoria}</span>
              {a.destacado && (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-fg">
                  <Sparkles className="h-3 w-3" aria-hidden /> Destacado
                </span>
              )}
              <span className="text-xs text-muted">Ref. {a.folio}</span>
            </div>
            <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">{a.titulo}</h1>
            {a.descripcion && <p className="mt-2 text-muted">{a.descripcion}</p>}

            <div className="mt-5 rounded-2xl border border-border bg-surface p-5 shadow-soft">
              {a.precioReferencia && (
                <p className="text-sm text-muted">
                  Avalúo <span className="line-through tabular-nums">{formatMXN(a.precioReferencia)}</span>
                  {ahorro >= 1 && <span className="ml-2 font-semibold text-success">Ahorras {ahorro}%</span>}
                </p>
              )}
              <p className="text-3xl font-bold tabular-nums text-primary">{formatMXN(a.precio)}</p>
              <p className="mt-1 text-xs text-muted">Precio de contado en sucursal. Sujeto a disponibilidad.</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                <a
                  href={ligaWhatsApp(a.titulo, a.folio, formatMXN(a.precio))}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-success px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden /> Me interesa
                </a>
                <a
                  href={MAPS_SUCURSAL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-sm font-semibold hover:bg-surface-2"
                >
                  <MapPin className="h-4 w-4" aria-hidden /> Cómo llegar
                </a>
              </div>
            </div>

            {a.detalles.length > 0 && (
              <dl className="mt-5 divide-y divide-border/60 rounded-2xl border border-border bg-surface text-sm">
                {a.detalles.map((d) => (
                  <div key={d.etiqueta} className="flex justify-between gap-3 px-4 py-2.5">
                    <dt className="text-muted">{d.etiqueta}</dt>
                    <dd className="text-right font-medium">{d.valor}</dd>
                  </div>
                ))}
              </dl>
            )}

            <div className="mt-5 space-y-1.5 rounded-2xl bg-surface-2 px-4 py-3 text-sm text-muted">
              <p className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Disponible en sucursal {EMPRESA.sucursal}: {EMPRESA.direccion},{" "}
                {EMPRESA.colonia}, {EMPRESA.ciudad}
              </p>
              <p className="flex items-start gap-2">
                <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {horario}
              </p>
            </div>
          </div>
        </div>

        {relacionados.length > 0 && (
          <section className="mt-12">
            <h2 className="mb-4 text-xl font-bold tracking-tight">Más en {a.categoria}</h2>
            <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {relacionados.map((r) => (
                <Link
                  key={r.id}
                  href={`/tienda/${r.id}`}
                  className="group overflow-hidden rounded-2xl border border-border bg-surface shadow-soft transition hover:-translate-y-0.5 hover:shadow-card"
                >
                  <div className="aspect-square overflow-hidden bg-surface-2">
                    {r.fotos[0] ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img src={r.fotos[0]} alt={r.titulo} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-muted">
                        <Package className="h-10 w-10" strokeWidth={1.5} aria-hidden />
                      </div>
                    )}
                  </div>
                  <div className="p-3">
                    <p className="line-clamp-2 text-sm font-semibold">{r.titulo}</p>
                    <p className="mt-1 font-bold tabular-nums text-primary">{formatMXN(r.precio)}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </TiendaShell>
  );
}
