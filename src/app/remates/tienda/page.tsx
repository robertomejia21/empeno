import Link from "next/link";
import { listarPrendasEnVenta, obtenerAjustes } from "@/lib/db/repo";
import { guardarArticuloTienda } from "@/lib/actions";
import { getUsuarioActual } from "@/lib/session";
import { puedeAcceder } from "@/lib/auth";
import { formatMXN } from "@/lib/format";
import { Card, CardHeader, PageHeader, EmptyState, ResumenChips, Badge, VolverLink } from "@/components/ui";
import { ExternalLink, ImagePlus, Package } from "lucide-react";

const inputCls = "w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-sm";

export default async function TiendaAdminPage({ searchParams }: { searchParams: Promise<{ ver?: string }> }) {
  const { ver } = await searchParams;
  const [prendas, ajustes, usuario] = await Promise.all([listarPrendasEnVenta(), obtenerAjustes(), getUsuarioActual()]);
  const cfg = ajustes.tienda.articulos;
  const publicados = prendas.filter((p) => cfg[p.id]?.visible).length;
  const sinFoto = prendas.filter((p) => p.fotos.length === 0).length;
  const puedeFotos = usuario ? puedeAcceder(usuario.rol, "/prendas") : false;
  const lista = prendas.filter((p) => (ver === "publicados" ? cfg[p.id]?.visible : ver === "ocultos" ? !cfg[p.id]?.visible : true));

  return (
    <div>
      <div className="mb-3">
        <VolverLink href="/remates" label="Remates" />
      </div>
      <PageHeader
        title="Tienda en línea"
        subtitle="Elige qué artículos en remate se muestran al público y a qué precio"
        action={
          <a
            href="/tienda"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-fg shadow-soft hover:brightness-105"
          >
            <ExternalLink className="h-4 w-4" aria-hidden /> Ver tienda pública
          </a>
        }
      />
      <ResumenChips
        items={[
          { label: "En remate", valor: prendas.length },
          { label: "Publicados", valor: publicados, tono: "success" },
          { label: "Ocultos", valor: prendas.length - publicados, tono: "warning" },
          { label: "Sin foto", valor: sinFoto, tono: sinFoto ? "danger" : "muted" },
        ]}
      />

      <Card>
        <CardHeader
          title="Artículos en remate"
          subtitle="Marca «Mostrar en tienda» y guarda. Si dejas el precio vacío se usa el avalúo."
          action={
            <div className="flex gap-1.5">
              {[
                ["", "Todos"],
                ["publicados", "Publicados"],
                ["ocultos", "Ocultos"],
              ].map(([v, l]) => (
                <Link
                  key={v}
                  href={v ? `/remates/tienda?ver=${v}` : "/remates/tienda"}
                  className={`rounded-full border px-3 py-1 text-xs font-medium ${
                    (ver ?? "") === v ? "border-primary bg-primary text-primary-fg" : "border-border bg-surface text-muted hover:text-foreground"
                  }`}
                >
                  {l}
                </Link>
              ))}
            </div>
          }
        />
        {lista.length === 0 ? (
          <EmptyState
            titulo={prendas.length === 0 ? "No hay artículos en remate" : "Sin artículos en este filtro"}
            descripcion={prendas.length === 0 ? "Cuando un empeño vencido se envía a remate, aparece aquí para publicarlo." : undefined}
          />
        ) : (
          <ul className="divide-y divide-border">
            {lista.map((p) => {
              const c = cfg[p.id];
              return (
                <li key={p.id} className="px-4 py-4 sm:px-6">
                  <form action={guardarArticuloTienda.bind(null, p.id)} className="flex flex-wrap items-start gap-4">
                    <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-border bg-surface-2">
                      {p.fotos[0] ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img src={p.fotos[0]} alt={p.descripcion} className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full items-center justify-center text-muted">
                          <Package className="h-7 w-7" strokeWidth={1.5} aria-hidden />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 basis-56">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-foreground">{p.descripcion}</p>
                        {c?.visible ? <Badge tono="success">Publicado</Badge> : <Badge tono="muted">Oculto</Badge>}
                        {c?.destacado && c.visible && <Badge tono="primary">Destacado</Badge>}
                      </div>
                      <p className="text-xs text-muted">
                        {p.folio} · {p.categoria} · avalúo {formatMXN(p.valorAvaluo)} · {p.fotos.length} foto(s)
                      </p>
                      <label className="mt-2 block">
                        <span className="sr-only">Descripción para el público</span>
                        <input
                          name="descripcion"
                          defaultValue={c?.descripcion ?? ""}
                          placeholder="Descripción para el público (opcional)"
                          maxLength={300}
                          className={inputCls}
                        />
                      </label>
                      {puedeFotos && (
                        <Link href={`/prendas/${p.id}`} className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                          <ImagePlus className="h-3.5 w-3.5" aria-hidden /> {p.fotos.length ? "Administrar fotos" : "Agregar fotos"}
                        </Link>
                      )}
                    </div>

                    <div className="flex flex-wrap items-end gap-3">
                      <label className="block w-32">
                        <span className="text-xs font-medium text-muted">Precio al público</span>
                        <input name="precio" type="number" min={0} step="1" defaultValue={c?.precio ?? ""} placeholder={String(p.valorAvaluo)} className={inputCls} />
                      </label>
                      <div className="space-y-1.5 text-sm">
                        <label className="flex cursor-pointer items-center gap-2">
                          <input type="checkbox" name="visible" defaultChecked={c?.visible ?? false} className="h-4 w-4 accent-primary" />
                          Mostrar en tienda
                        </label>
                        <label className="flex cursor-pointer items-center gap-2">
                          <input type="checkbox" name="destacado" defaultChecked={c?.destacado ?? false} className="h-4 w-4 accent-primary" />
                          Destacado
                        </label>
                      </div>
                      <button className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-fg hover:opacity-90">Guardar</button>
                      {c?.visible && (
                        <a href={`/tienda/${p.id}`} target="_blank" rel="noopener noreferrer" className="self-center text-xs font-medium text-muted hover:text-foreground">
                          Ver ↗
                        </a>
                      )}
                    </div>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
