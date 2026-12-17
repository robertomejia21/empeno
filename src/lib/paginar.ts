/** Filas por página en todas las tablas del sistema. */
export const POR_PAGINA = 20;

export type Pagina<T> = {
  items: T[];
  pagina: number;
  totalPaginas: number;
  total: number;
  /** Número (desde 1) de la primera fila mostrada; 0 si no hay filas. */
  desde: number;
  hasta: number;
};

/** Recorta `lista` a la página pedida (texto de la URL o número); fuera de rango se ajusta. */
export function paginar<T>(lista: T[], pag?: string | number | null, porPagina = POR_PAGINA): Pagina<T> {
  const total = lista.length;
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(Math.max(1, Math.floor(Number(pag)) || 1), totalPaginas);
  const inicio = (pagina - 1) * porPagina;
  return {
    items: lista.slice(inicio, inicio + porPagina),
    pagina,
    totalPaginas,
    total,
    desde: total === 0 ? 0 : inicio + 1,
    hasta: Math.min(inicio + porPagina, total),
  };
}

/**
 * URL de `ruta` conservando los parámetros actuales y cambiando solo el de página
 * (`param`, por defecto "pag"). La página 1 no se escribe en la URL.
 */
export function urlPagina(
  ruta: string,
  params: Record<string, string | string[] | undefined>,
  n: number,
  param = "pag",
): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (k === param || v == null) continue;
    for (const x of Array.isArray(v) ? v : [v]) if (x !== "") sp.append(k, x);
  }
  if (n > 1) sp.set(param, String(n));
  const s = sp.toString();
  return s ? `${ruta}?${s}` : ruta;
}
