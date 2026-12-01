// Clientes destacados: calificación de cada cliente según cómo paga.
//
// La base son los refrendos SIN atraso (pagados sin moratorios). Suman
// también los desempeños (liquidó y recuperó su prenda) y el volumen
// prestado; restan los pagos con moratorios, los contratos vencidos hoy y,
// sobre todo, las prendas que terminaron en remate.
import type { Cliente, EmpenoConDetalle, Pago, CalculoLiquidacion } from "./types";

export type NivelCliente = "excelente" | "bueno" | "regular" | "riesgo" | "no_recomendable" | "nuevo";

export const NIVEL_LABEL: Record<NivelCliente, string> = {
  excelente: "Excelente",
  bueno: "Bueno",
  regular: "Regular",
  riesgo: "En riesgo",
  no_recomendable: "No recomendable",
  nuevo: "Sin historial",
};

export interface CalificacionCliente {
  cliente: Cliente;
  puntaje: number;
  nivel: NivelCliente;
  contratos: number;
  activos: number;
  refrendosPuntuales: number;
  pagosConAtraso: number;
  abonosParciales: number;
  desempenos: number;
  remates: number;
  vencidosHoy: number;
  diasAtrasoMax: number;
  montoPrestado: number;
  /** Puntualidad de sus pagos (0–100); null si aún no paga nada. */
  puntualidad: number | null;
  ultimoMovimiento: string | null;
  motivosPositivos: string[];
  motivosNegativos: string[];
}

const PESOS = {
  refrendoPuntual: 10,
  desempeno: 12,
  porCadaDiezMil: 1, // volumen prestado, tope 10 puntos
  pagoConAtraso: -15,
  abonoParcial: -3,
  vencidoHoy: -20,
  remate: -40,
};

const plural = (n: number, s: string, p = `${s}s`) => `${n} ${n === 1 ? s : p}`;
const mxn = (n: number) => n.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });

export function calificarClientes(
  clientes: Cliente[],
  empenos: EmpenoConDetalle[],
  pagos: Pago[],
  liquidacion: (e: EmpenoConDetalle) => CalculoLiquidacion
): CalificacionCliente[] {
  const empPorCliente = new Map<string, EmpenoConDetalle[]>();
  for (const e of empenos) {
    if (e.estado === "borrador" || e.estado === "cancelado") continue;
    const arr = empPorCliente.get(e.clienteId) ?? [];
    arr.push(e);
    empPorCliente.set(e.clienteId, arr);
  }
  const clientePorEmpeno = new Map(empenos.map((e) => [e.id, e.clienteId]));
  const pagosPorCliente = new Map<string, Pago[]>();
  for (const p of pagos) {
    const cid = p.clienteId ?? clientePorEmpeno.get(p.empenoId);
    if (!cid) continue;
    const arr = pagosPorCliente.get(cid) ?? [];
    arr.push(p);
    pagosPorCliente.set(cid, arr);
  }

  return clientes.map((cliente) => {
    const emps = empPorCliente.get(cliente.id) ?? [];
    const pgs = pagosPorCliente.get(cliente.id) ?? [];

    const refrendos = pgs.filter((p) => p.tipo === "refrendo");
    const refrendosPuntuales = refrendos.filter((p) => p.moratorios <= 0).length;
    const pagosConAtraso = pgs.filter((p) => (p.tipo === "refrendo" || p.tipo === "desempeno") && p.moratorios > 0).length;
    const abonosParciales = pgs.filter((p) => p.tipo === "abono").length;
    const desempenos = emps.filter((e) => e.estado === "desempenado").length;
    const remates = emps.filter((e) => e.estado === "en_remate" || e.estado === "rematado").length;
    const vigentes = emps.filter((e) => e.estado === "activo" || e.estado === "refrendado" || e.estado === "vencido");
    let vencidosHoy = 0;
    let diasAtrasoMax = 0;
    for (const e of vigentes) {
      const c = liquidacion(e);
      if (c.vencido) {
        vencidosHoy++;
        diasAtrasoMax = Math.max(diasAtrasoMax, c.diasAtraso);
      }
    }
    const montoPrestado = emps.reduce((s, e) => s + e.montoPrestado, 0);
    const pagosEvaluables = pgs.filter((p) => p.tipo === "refrendo" || p.tipo === "desempeno").length;
    const puntualidad = pagosEvaluables > 0 ? Math.round(((pagosEvaluables - pagosConAtraso) / pagosEvaluables) * 100) : null;

    const puntaje = Math.round(
      refrendosPuntuales * PESOS.refrendoPuntual +
        desempenos * PESOS.desempeno +
        Math.min(10, Math.floor(montoPrestado / 10000)) * PESOS.porCadaDiezMil +
        pagosConAtraso * PESOS.pagoConAtraso +
        abonosParciales * PESOS.abonoParcial +
        vencidosHoy * PESOS.vencidoHoy +
        remates * PESOS.remate
    );

    const motivosPositivos: string[] = [];
    const motivosNegativos: string[] = [];
    if (refrendosPuntuales > 0) motivosPositivos.push(`${plural(refrendosPuntuales, "refrendo")} sin atraso`);
    if (desempenos > 0) motivosPositivos.push(`Liquidó ${plural(desempenos, "contrato")} y recuperó su prenda`);
    if (puntualidad === 100 && pagosEvaluables >= 2) motivosPositivos.push("100% de sus pagos a tiempo");
    if (montoPrestado >= 50000) motivosPositivos.push(`Volumen alto: ${mxn(montoPrestado)} prestados`);
    if (emps.length >= 3) motivosPositivos.push(`Cliente recurrente (${emps.length} contratos)`);
    if (pagosConAtraso > 0) motivosNegativos.push(`${plural(pagosConAtraso, "pago")} con moratorios`);
    if (vencidosHoy > 0) motivosNegativos.push(`${plural(vencidosHoy, "contrato")} vencido hoy (${plural(diasAtrasoMax, "día")} de atraso)`);
    if (remates > 0) motivosNegativos.push(`${plural(remates, "prenda")} perdida en remate`);
    if (abonosParciales > 0) motivosNegativos.push(`${plural(abonosParciales, "abono parcial", "abonos parciales")} en vez de refrendo completo`);

    const hayHistorial = pgs.length > 0 || desempenos > 0 || remates > 0 || vencidosHoy > 0;
    let nivel: NivelCliente;
    if (!hayHistorial) nivel = "nuevo";
    else if (remates > 0 || puntaje <= -30) nivel = "no_recomendable";
    else if (puntaje < 0 || vencidosHoy > 0) nivel = "riesgo";
    else if (puntaje >= 40 && pagosConAtraso === 0) nivel = "excelente";
    else if (puntaje >= 15) nivel = "bueno";
    else nivel = "regular";

    const fechas = [...pgs.map((p) => p.fecha), ...emps.map((e) => e.creadoEn)].sort();
    return {
      cliente,
      puntaje,
      nivel,
      contratos: emps.length,
      activos: vigentes.length,
      refrendosPuntuales,
      pagosConAtraso,
      abonosParciales,
      desempenos,
      remates,
      vencidosHoy,
      diasAtrasoMax,
      montoPrestado,
      puntualidad,
      ultimoMovimiento: fechas.length ? fechas[fechas.length - 1] : null,
      motivosPositivos,
      motivosNegativos,
    };
  });
}

/** Top: mejores puntajes con historial positivo. Peores: con alguna señal negativa. */
export function rankings(cal: CalificacionCliente[], n = 10) {
  const ordenados = cal.slice().sort((a, b) => b.puntaje - a.puntaje || b.montoPrestado - a.montoPrestado);
  const top = ordenados.filter((c) => c.puntaje > 0 && c.motivosPositivos.length > 0).slice(0, n);
  const peores = ordenados
    .filter((c) => c.motivosNegativos.length > 0)
    .sort((a, b) => a.puntaje - b.puntaje || b.diasAtrasoMax - a.diasAtrasoMax)
    .slice(0, n);
  return { ordenados, top, peores };
}
