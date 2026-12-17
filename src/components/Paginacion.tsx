import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Pagina } from "@/lib/paginar";

/**
 * Controles de paginación bajo una tabla o lista.
 * En páginas de servidor se pasa `href` (cada página es un enlace con su URL);
 * en componentes de cliente se pasa `onPagina` (botones con estado local).
 */
export function Paginacion({
  p,
  unidad = "registro(s)",
  href,
  onPagina,
  className = "",
}: {
  p: Omit<Pagina<unknown>, "items">;
  unidad?: string;
  href?: (n: number) => string;
  onPagina?: (n: number) => void;
  className?: string;
}) {
  if (p.total === 0) return null;
  const { pagina, totalPaginas } = p;
  // Números visibles: primera, última y las vecinas de la actual.
  const nums = Array.from({ length: totalPaginas }, (_, i) => i + 1).filter(
    (n) => n === 1 || n === totalPaginas || Math.abs(n - pagina) <= 1,
  );
  const btn = "inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-2 text-xs font-medium";
  const normal = `${btn} border-border bg-surface text-muted hover:text-foreground`;
  const actual = `${btn} border-primary bg-primary text-primary-fg`;
  const apagado = `${btn} border-border bg-surface text-muted opacity-40`;

  const ir = (n: number, cls: string, label: string | undefined, children: React.ReactNode) => {
    const current = n === pagina ? ("page" as const) : undefined;
    if (href)
      return (
        <Link href={href(n)} className={cls} aria-label={label} aria-current={current}>
          {children}
        </Link>
      );
    return (
      <button type="button" onClick={() => onPagina?.(n)} className={cls} aria-label={label} aria-current={current}>
        {children}
      </button>
    );
  };

  return (
    <nav
      className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3 ${className}`}
      aria-label="Paginación"
    >
      <p className="text-xs text-muted">
        {p.desde}–{p.hasta} de {p.total} {unidad}
      </p>
      {totalPaginas > 1 && (
        <div className="flex flex-wrap items-center gap-1">
          {pagina > 1 ? (
            ir(pagina - 1, normal, "Anterior", <ChevronLeft className="h-4 w-4" aria-hidden />)
          ) : (
            <span className={apagado} aria-hidden>
              <ChevronLeft className="h-4 w-4" />
            </span>
          )}
          {nums.map((n, i) => (
            <span key={n} className="flex items-center gap-1">
              {i > 0 && n - nums[i - 1] > 1 && <span className="px-0.5 text-xs text-muted">…</span>}
              {ir(n, n === pagina ? actual : normal, undefined, n)}
            </span>
          ))}
          {pagina < totalPaginas ? (
            ir(pagina + 1, normal, "Siguiente", <ChevronRight className="h-4 w-4" aria-hidden />)
          ) : (
            <span className={apagado} aria-hidden>
              <ChevronRight className="h-4 w-4" />
            </span>
          )}
        </div>
      )}
    </nav>
  );
}
