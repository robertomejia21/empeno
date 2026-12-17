// Clientes destacados: puntaje según cómo paga cada cliente y su tipo.
//
// - A: los 10 mejores puntajes (que no sean B ni C) con algún refrendo puntual o desempeño.
// - B: se atrasan regularmente (al menos 1 de cada 4 pagos, contando los
//   contratos vencidos hoy).
// - C: no vuelven por sus artículos: tienen prendas abandonadas (en remate, o
//   vencidas hace más de 30 días sin pagos) y no han desempeñado más de las
//   que abandonaron.
// - No recomendado: SOLO a mano (ajustes.noRecomendados); manda sobre A/B/C.
import type { Cliente, EmpenoConDetalle, Pago, CalculoLiquidacion } from "./types";
import type { ClienteNoRecomendado } from "./ajustesBase";

export type TipoCliente = "A" | "B" | "C" | "no_recomendado" | "sin_tipo";

export const TIPO_LABEL: Record<TipoCliente, string> = {
  A: "Tipo A",
  B: "Tipo B",
  C: "Tipo C",
  no_recomendado: "No recomendado",
  sin_tipo: "Sin clasificar",
};

export const TOP_A = 10;
/** Proporción de pagos con atraso a partir de la cual el atraso es "regular". */
const PROPORCION_ATRASO_B = 0.25;
/** Días naturales vencido y sin pagos para dar la prenda por abandonada. */
const DIAS_ABANDONO = 30;

export interface CalificacionCliente {
  cliente: Cliente;
  puntaje: number;
  tipo: TipoCliente;
  /** Etiqueta manual, si la tiene. */
  noRecomendado: ClienteNoRecomendado | null;
  contratos: number;
  activos: number;
  refrendosPuntuales: number;
  pagosConAtraso: number;
  abonosParciales: number;
  desempenos: number;
  remates: number;
  /** Prendas por las que no volvió: en remate o vencidas hace más de 30 días sin pagos. */
  abandonados: number;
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
  liquidacion: (e: EmpenoConDetalle) => CalculoLiquidacion,
  noRecomendados: Record<string, ClienteNoRecomendado>,
  ahora: Date = new Date()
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

  const limiteAbandono = new Date(ahora.getTime() - DIAS_ABANDONO * 86_400_000).toISOString();

  const cal = clientes.map((cliente): CalificacionCliente => {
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
    let sinVolver = 0;
    for (const e of vigentes) {
      const c = liquidacion(e);
      if (c.vencido) {
        vencidosHoy++;
        diasAtrasoMax = Math.max(diasAtrasoMax, c.diasMoratorios);
        const pagoReciente = pgs.some((p) => p.empenoId === e.id && p.fecha >= limiteAbandono);
        if (c.diasMoratorios > DIAS_ABANDONO && !pagoReciente) sinVolver++;
      }
    }
    const abandonados = remates + sinVolver;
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
    if (remates > 0) motivosNegativos.push(`${plural(remates, "prenda")} en remate o rematada(s)`);
    if (sinVolver > 0) motivosNegativos.push(`No ha vuelto por ${plural(sinVolver, "artículo")} (más de ${DIAS_ABANDONO} días vencido, sin pagos)`);
    if (abonosParciales > 0) motivosNegativos.push(`${plural(abonosParciales, "abono parcial", "abonos parciales")} en vez de refrendo completo`);

    const atrasos = pagosConAtraso + vencidosHoy;
    const noRecomendado = noRecomendados[cliente.id] ?? null;
    let tipo: TipoCliente = "sin_tipo"; // el tipo A se asigna al final, con el ranking
    if (noRecomendado) tipo = "no_recomendado";
    else if (abandonados > 0 && abandonados >= desempenos) tipo = "C";
    else if (atrasos > 0 && atrasos / (pagosEvaluables + vencidosHoy) >= PROPORCION_ATRASO_B) tipo = "B";

    const fechas = [...pgs.map((p) => p.fecha), ...emps.map((e) => e.creadoEn)].sort();
    return {
      cliente,
      puntaje,
      tipo,
      noRecomendado,
      contratos: emps.length,
      activos: vigentes.length,
      refrendosPuntuales,
      pagosConAtraso,
      abonosParciales,
      desempenos,
      remates,
      abandonados,
      vencidosHoy,
      diasAtrasoMax,
      montoPrestado,
      puntualidad,
      ultimoMovimiento: fechas.length ? fechas[fechas.length - 1] : null,
      motivosPositivos,
      motivosNegativos,
    };
  });

  cal.sort((a, b) => b.puntaje - a.puntaje || b.montoPrestado - a.montoPrestado);
  for (const c of cal.filter((x) => x.tipo === "sin_tipo" && x.puntaje > 0 && x.refrendosPuntuales + x.desempenos > 0).slice(0, TOP_A)) {
    c.tipo = "A";
  }
  return cal;
}
