import Link from "next/link";
import { EMPRESA } from "@/lib/compliance";
import { MarcaIcono } from "@/components/Marca";
import { ArrowRight, Clock, MapPin, Phone } from "lucide-react";

export const MAPS_SUCURSAL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
  `${EMPRESA.direccion}, ${EMPRESA.colonia}, ${EMPRESA.cp} ${EMPRESA.ciudad}`
)}`;

/** Encabezado y pie de la tienda pública (sin menú del sistema). */
export function TiendaShell({ children, horario }: { children: React.ReactNode; horario: string }) {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border/60 bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
          <Link href="/tienda" className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-white shadow-soft">
              <MarcaIcono className="h-6 w-6" />
            </span>
            <span className="truncate text-[17px] font-bold tracking-tight">
              Turbo<span className="text-primary"> Presta</span>
              <span className="ml-1.5 hidden text-[11px] font-bold uppercase tracking-widest text-brand sm:inline">Tienda</span>
            </span>
          </Link>
          <div className="flex shrink-0 items-center gap-4">
            <a href={`tel:+${EMPRESA.whatsapp}`} className="hidden items-center gap-1.5 text-sm font-medium text-muted hover:text-foreground sm:inline-flex">
              <Phone className="h-4 w-4" aria-hidden /> {EMPRESA.telefono}
            </a>
            <a
              href={MAPS_SUCURSAL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-semibold text-primary-fg hover:opacity-90"
            >
              <MapPin className="h-4 w-4" aria-hidden /> Cómo llegar
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="mt-10 border-t border-border bg-surface">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 py-8 text-sm sm:grid-cols-3 sm:px-5">
          <div>
            <p className="font-semibold text-foreground">
              {EMPRESA.nombre} · Sucursal {EMPRESA.sucursal}
            </p>
            <p className="mt-1 text-muted">Todos los artículos se entregan en tienda física. Ven a verlos y pruébalos antes de comprar.</p>
          </div>
          <div className="space-y-1.5 text-muted">
            <p className="flex items-start gap-2">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {EMPRESA.direccion}, {EMPRESA.colonia}, C.P. {EMPRESA.cp}, {EMPRESA.ciudad}
            </p>
            <p className="flex items-start gap-2">
              <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              {horario}
            </p>
            <p className="flex items-start gap-2">
              <Phone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              Tel. {EMPRESA.telefono}
            </p>
          </div>
          <div className="space-y-1.5 text-muted sm:text-right">
            <p>Precios sujetos a disponibilidad y a cambio sin previo aviso.</p>
            <p>© {new Date().getFullYear()} · {EMPRESA.razonSocial}</p>
            <Link href="/login" className="inline-flex items-center gap-1 font-medium hover:text-foreground">
              Acceso personal <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

/** Liga de WhatsApp con el mensaje "me interesa" ya escrito. */
export function ligaWhatsApp(titulo: string, folio: string, precio: string): string {
  return `https://wa.me/${EMPRESA.whatsapp}?text=${encodeURIComponent(
    `Hola ${EMPRESA.nombre}, me interesa el artículo de la tienda en línea: ${titulo} (${folio}) a ${precio}. ¿Sigue disponible?`
  )}`;
}
