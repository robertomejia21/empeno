// Empeños vencidos (no refrendados ni desempeñados) que pueden pasar a la venta.
import { abonosRefrendoPendiente, protegidoHasta } from "@/lib/abonos";
import { calcularLiquidacion } from "@/lib/interes";
import { hoyISO } from "@/lib/format";
import type { EmpenoConDetalle, Pago } from "@/lib/types";
import type { ReglasCalculo } from "@/lib/ajustesBase";

export type VencidoPorRematar = {
  e: EmpenoConDetalle;
  calc: ReturnType<typeof calcularLiquidacion>;
  /** Fecha hasta la que un abono al refrendo protege la prenda (no se puede rematar). */
  protegido: string | null;
  abonado: number;
};

/** Vencidos activos/refrendados, del más antiguo al más reciente. */
export function vencidosPorRematar(
  empenos: EmpenoConDetalle[],
  pagos: Pago[],
  reglas: ReglasCalculo
): VencidoPorRematar[] {
  const hoy = hoyISO();
  return empenos
    .filter((e) => e.estado === "activo" || e.estado === "refrendado")
    .map((e) => {
      const pend = abonosRefrendoPendiente(pagos.filter((p) => p.empenoId === e.id));
      const hasta = protegidoHasta(e, pend);
      return {
        e,
        calc: calcularLiquidacion(e, undefined, reglas),
        protegido: hasta && hasta >= hoy ? hasta : null,
        abonado: pend.total,
      };
    })
    .filter((x) => x.calc.vencido)
    .sort((a, b) => a.calc.diasParaVencer - b.calc.diasParaVencer);
}
