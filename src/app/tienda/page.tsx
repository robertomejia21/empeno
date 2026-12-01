import { listarArticulosTienda } from "@/lib/tienda";
import { obtenerAjustes } from "@/lib/db/repo";
import { textoHorario } from "@/lib/ajustesBase";
import { EMPRESA } from "@/lib/compliance";
import { Catalogo, type ArticuloCatalogo } from "./Catalogo";
import { TiendaShell, MAPS_SUCURSAL } from "./TiendaShell";
import { MapPin, MessageCircle, ShieldCheck, Store } from "lucide-react";

export const metadata = {
  title: "Tienda en línea · Remates — Turbo Presta El Dorado",
  description: "Artículos de remate a precio de oportunidad: joyería, electrónica, herramientas, vehículos y más. Visítanos en Mexicali.",
};

const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default async function TiendaPage() {
  const [articulos, ajustes] = await Promise.all([listarArticulosTienda(), obtenerAjustes()]);
  const catalogo: ArticuloCatalogo[] = articulos.map((a) => ({
    id: a.id,
    categoria: a.categoria,
    titulo: a.titulo,
    descripcion: a.descripcion,
    precio: a.precio,
    precioReferencia: a.precioReferencia,
    foto: a.fotos[0] ?? null,
    destacado: a.destacado,
    publicadoEn: a.publicadoEn,
    busqueda: normalizar([a.titulo, a.descripcion, a.categoria, ...a.detalles.map((d) => d.valor)].filter(Boolean).join(" ")),
  }));

  return (
    <TiendaShell horario={textoHorario(ajustes.horario)}>
      <section className="mx-auto max-w-7xl px-4 pt-6 sm:px-5">
        <div className="relative overflow-hidden rounded-3xl bg-primary px-6 py-10 text-primary-fg md:px-10 md:py-14">
          <div className="absolute -right-10 -top-10 h-48 w-48 rounded-full bg-white/10" />
          <div className="absolute -bottom-20 right-32 h-56 w-56 rounded-full bg-white/5" />
          <div className="relative max-w-2xl">
            <p className="text-xs font-medium uppercase tracking-widest text-white/75">Tienda en línea · Remates</p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl md:text-5xl">Oportunidades a precio de remate</h1>
            <p className="mt-3 text-white/85">
              Encuentra lo que te gusta aquí y ven por él a nuestra sucursal en {EMPRESA.ciudad}. Revisa, prueba y llévatelo el mismo día.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <a
                href={MAPS_SUCURSAL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-primary hover:opacity-90"
              >
                <MapPin className="h-4 w-4" aria-hidden /> Visítanos
              </a>
              <a
                href={`https://wa.me/${EMPRESA.whatsapp}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/40 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10"
              >
                <MessageCircle className="h-4 w-4" aria-hidden /> Escríbenos
              </a>
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {[
            { icono: Store, t: "Recoge en tienda", d: "Todos los artículos están físicamente en sucursal." },
            { icono: ShieldCheck, t: "Revisados", d: "Cada artículo pasó por avalúo de nuestro personal." },
            { icono: MessageCircle, t: "Apártalo por WhatsApp", d: "Pregunta disponibilidad antes de venir." },
          ].map(({ icono: Icono, t, d }) => (
            <div key={t} className="flex items-start gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-soft">
              <Icono className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
              <div>
                <p className="text-sm font-semibold">{t}</p>
                <p className="text-xs text-muted">{d}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-8 sm:px-5">
        {catalogo.length === 0 ? (
          <div className="rounded-2xl border border-border bg-surface px-6 py-20 text-center">
            <p className="text-lg font-semibold">Por ahora no hay artículos publicados</p>
            <p className="mt-2 text-sm text-muted">Vuelve pronto: publicamos oportunidades cada semana.</p>
          </div>
        ) : (
          <Catalogo articulos={catalogo} />
        )}
      </section>
    </TiendaShell>
  );
}
