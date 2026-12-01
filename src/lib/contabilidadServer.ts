import "server-only";
import { listarPagos, listarVentas, listarMovimientos, listarEmpenos, listarCompras, listarPrendas } from "@/lib/db/repo";
import { calcularEstadoCuentaFiscal, PARAMETROS_FISCALES_DEFAULT, type EstadoCuentaFiscal } from "@/lib/contabilidad";

/** Tasa de ISR válida desde la URL (?isr=30); si no, la de default. */
export function leerIsr(v: string | null | undefined): number {
  const n = parseFloat(v ?? "");
  return Number.isFinite(n) && n >= 0 && n <= 50 ? n : PARAMETROS_FISCALES_DEFAULT.isrPct;
}

/** Fecha YYYY-MM-DD válida o null. */
export function leerFecha(v: string | null | undefined): string | null {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

export async function obtenerEstadoCuentaFiscal(desde: string, hasta: string, isrPct: number): Promise<EstadoCuentaFiscal> {
  const [pagos, ventas, movimientos, empenos, compras, prendas] = await Promise.all([
    listarPagos(),
    listarVentas(),
    listarMovimientos(),
    listarEmpenos(),
    listarCompras(),
    listarPrendas(),
  ]);
  return calcularEstadoCuentaFiscal({ desde, hasta, pagos, ventas, movimientos, empenos, compras, prendas, parametros: { isrPct } });
}
