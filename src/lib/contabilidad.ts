// Estado de cuenta fiscal (sección Contabilidad — solo Dirección General).
//
// Base de efectivo: un ingreso se reconoce el día que se cobra (fecha del
// pago o de la venta). El capital prestado y el capital que el cliente
// devuelve NO son ingreso; lo que sí lo es:
//   · intereses, almacenaje, comisiones/gastos de administración,
//     moratorios y servicios cobrados (renta de GPS, seguro, pensión…)
//   · la venta de prendas en remate (su costo es el capital que quedó sin
//     recuperar del empeño, o lo que se pagó en la compra directa).
//
// Los abonos parciales al refrendo ya traen su desglose; cuando después se
// liquida el refrendo (o se desempeña), ese pago registra el periodo
// completo, así que aquí se le resta lo que ya se había abonado para no
// contar dos veces el mismo interés.
//
// Los impuestos son una ESTIMACIÓN para preparar la declaración; el cálculo
// definitivo (coeficiente de utilidad, IVA acreditable con CFDI, etc.) lo
// valida el contador.
import type { Compra, EmpenoConDetalle, MovimientoCaja, Pago, Prenda, Venta } from "./types";
import { aISOLocal } from "./format";

export interface ParametrosFiscales {
  /** Tasa de ISR aplicada a la utilidad estimada (%). Persona moral: 30. */
  isrPct: number;
  /** Tasa de IVA (%). */
  ivaPct: number;
}

export const PARAMETROS_FISCALES_DEFAULT: ParametrosFiscales = { isrPct: 30, ivaPct: 16 };

export interface CobroFiscal {
  fecha: string; // YYYY-MM-DD
  folio: string; // contrato
  cliente: string;
  tipo: Pago["tipo"];
  intereses: number;
  almacenaje: number;
  comisiones: number;
  moratorios: number;
  servicios: number;
  descuento: number;
  base: number; // ingreso gravable sin IVA (ya restado el descuento)
  iva: number;
  total: number; // lo que se cobró en caja (incluye capital, si hubo)
}

export interface VentaFiscal {
  fecha: string;
  folio: string;
  descripcion: string;
  precio: number;
  base: number;
  iva: number;
  costo: number;
  utilidad: number;
}

export interface GastoFiscal {
  fecha: string;
  concepto: string;
  monto: number;
}

export interface EstadoCuentaFiscal {
  desde: string;
  hasta: string;
  parametros: ParametrosFiscales;
  cobros: {
    detalle: CobroFiscal[];
    intereses: number;
    almacenaje: number;
    comisiones: number;
    moratorios: number;
    servicios: number;
    descuentos: number;
    base: number;
    iva: number;
    totalCaja: number;
  };
  ventas: { detalle: VentaFiscal[]; precio: number; base: number; iva: number; costo: number; utilidad: number };
  gastos: { detalle: GastoFiscal[]; total: number };
  /** Movimientos de capital: informativos, no son ingreso ni gasto. */
  capital: { prestado: number; contratos: number };
  ingresosAcumulables: number;
  deducciones: number;
  utilidadEstimada: number;
  isrEstimado: number;
  ivaTrasladado: number;
  ivaAcreditable: number;
  ivaPorPagar: number;
  totalImpuestos: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const fechaLocal = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : aISOLocal(new Date(iso)));

type Concepto = "intereses" | "almacenaje" | "moratorios" | "iva";
const CONCEPTOS_ABONO: Concepto[] = ["intereses", "almacenaje", "moratorios", "iva"];

/** Pagos con los conceptos ya netos de los abonos parciales que absorbieron. */
function netearAbonos(pagos: Pago[]): Pago[] {
  const porEmpeno = new Map<string, Pago[]>();
  for (const p of pagos) {
    const arr = porEmpeno.get(p.empenoId) ?? [];
    arr.push(p);
    porEmpeno.set(p.empenoId, arr);
  }
  const salida: Pago[] = [];
  for (const grupo of porEmpeno.values()) {
    const abonos = grupo.filter((p) => p.tipo === "abono");
    const refrendos = grupo.filter((p) => p.tipo === "refrendo").length;
    for (const p of grupo) {
      if (p.tipo === "abono") {
        salida.push(p);
        continue;
      }
      // Refrendo n absorbe los abonos al refrendo n; el desempeño absorbe los del refrendo pendiente.
      const objetivo = p.tipo === "refrendo" ? p.refrendoNo : refrendos + 1;
      const absorbidos = abonos.filter((a) => a.refrendoNo === objetivo && a.fecha <= p.fecha);
      if (absorbidos.length === 0) {
        salida.push(p);
        continue;
      }
      const neto = { ...p };
      for (const c of CONCEPTOS_ABONO) {
        const abonado = absorbidos.reduce((s, a) => s + a[c], 0);
        neto[c] = r2(Math.max(0, p[c] - abonado));
      }
      salida.push(neto);
    }
  }
  return salida;
}

export function calcularEstadoCuentaFiscal(params: {
  desde: string;
  hasta: string;
  pagos: Pago[];
  ventas: Venta[];
  movimientos: MovimientoCaja[];
  empenos: EmpenoConDetalle[];
  compras: Compra[];
  prendas: Pick<Prenda, "id" | "descripcion" | "folio">[];
  parametros?: Partial<ParametrosFiscales>;
}): EstadoCuentaFiscal {
  const { desde, hasta } = params;
  const parametros = { ...PARAMETROS_FISCALES_DEFAULT, ...(params.parametros ?? {}) };
  const enRango = (iso: string) => {
    const d = fechaLocal(iso);
    return d >= desde && d <= hasta;
  };
  const empPorId = new Map(params.empenos.map((e) => [e.id, e]));

  // ---- Cobros (refrendos, abonos, desempeños) ----
  const detalle: CobroFiscal[] = [];
  for (const p of netearAbonos(params.pagos)) {
    if (!enRango(p.fecha)) continue;
    const e = empPorId.get(p.empenoId);
    const servicios = r2(p.rentaGps + p.rentaSeguro + p.pension + p.gastosVenta);
    const bruto = p.intereses + p.almacenaje + p.gastosAdmin + p.moratorios + servicios;
    // El descuento se aplica al ingreso (nunca lo deja negativo).
    const descuento = r2(Math.min(p.descuento, bruto));
    detalle.push({
      fecha: fechaLocal(p.fecha),
      folio: e?.folio ?? "—",
      cliente: e ? `${e.cliente.nombre} ${e.cliente.apellidoPaterno}`.trim() : "—",
      tipo: p.tipo,
      intereses: r2(p.intereses),
      almacenaje: r2(p.almacenaje),
      comisiones: r2(p.gastosAdmin),
      moratorios: r2(p.moratorios),
      servicios,
      descuento,
      base: r2(bruto - descuento),
      iva: r2(p.iva),
      total: r2(p.total),
    });
  }
  detalle.sort((a, b) => a.fecha.localeCompare(b.fecha));
  const suma = (k: keyof CobroFiscal) => r2(detalle.reduce((s, c) => s + (c[k] as number), 0));
  const cobros = {
    detalle,
    intereses: suma("intereses"),
    almacenaje: suma("almacenaje"),
    comisiones: suma("comisiones"),
    moratorios: suma("moratorios"),
    servicios: suma("servicios"),
    descuentos: suma("descuento"),
    base: suma("base"),
    iva: suma("iva"),
    totalCaja: suma("total"),
  };

  // ---- Ventas de remates ----
  const prendaPorId = new Map(params.prendas.map((p) => [p.id, p]));
  const empPorPrenda = new Map<string, EmpenoConDetalle>();
  for (const e of params.empenos) {
    if (e.estado === "rematado" || e.estado === "en_remate" || !empPorPrenda.has(e.prendaId)) empPorPrenda.set(e.prendaId, e);
  }
  const compraPorPrenda = new Map(params.compras.map((c) => [c.prendaId, c]));
  const factorIva = 1 + parametros.ivaPct / 100;
  const ventasDet: VentaFiscal[] = [];
  for (const v of params.ventas) {
    if (!enRango(v.fecha)) continue;
    const e = empPorPrenda.get(v.prendaId);
    const compra = compraPorPrenda.get(v.prendaId);
    const costo = r2(e ? Math.max(0, e.montoPrestado - e.abonoCapital) : compra?.monto ?? 0);
    const base = r2(v.precio / factorIva);
    ventasDet.push({
      fecha: fechaLocal(v.fecha),
      folio: v.folio,
      descripcion: e?.prenda.descripcion ?? prendaPorId.get(v.prendaId)?.descripcion ?? "Artículo",
      precio: r2(v.precio),
      base,
      iva: r2(v.precio - base),
      costo,
      utilidad: r2(base - costo),
    });
  }
  ventasDet.sort((a, b) => a.fecha.localeCompare(b.fecha));
  const sv = (k: keyof VentaFiscal) => r2(ventasDet.reduce((s, x) => s + (x[k] as number), 0));
  const ventas = { detalle: ventasDet, precio: sv("precio"), base: sv("base"), iva: sv("iva"), costo: sv("costo"), utilidad: sv("utilidad") };

  // ---- Gastos operativos (salidas de caja tipo gasto) ----
  const gastosDet: GastoFiscal[] = params.movimientos
    .filter((m) => m.tipo === "gasto" && !m.esEntrada && enRango(m.fecha))
    .map((m) => ({ fecha: fechaLocal(m.fecha), concepto: m.concepto, monto: r2(m.monto) }))
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
  const gastos = { detalle: gastosDet, total: r2(gastosDet.reduce((s, g) => s + g.monto, 0)) };

  // ---- Capital (informativo) ----
  const nuevos = params.empenos.filter(
    (e) => e.estado !== "borrador" && e.estado !== "cancelado" && enRango(e.creadoEn)
  );
  const capital = { prestado: r2(nuevos.reduce((s, e) => s + e.montoPrestado, 0)), contratos: nuevos.length };

  // ---- Impuestos estimados ----
  const ingresosAcumulables = r2(cobros.base + ventas.base);
  const deducciones = r2(ventas.costo + gastos.total);
  const utilidadEstimada = r2(ingresosAcumulables - deducciones);
  const isrEstimado = r2(Math.max(0, utilidadEstimada) * (parametros.isrPct / 100));
  const ivaTrasladado = r2(cobros.iva + ventas.iva);
  const ivaAcreditable = 0; // los gastos no se capturan con CFDI desglosado
  const ivaPorPagar = r2(Math.max(0, ivaTrasladado - ivaAcreditable));

  return {
    desde,
    hasta,
    parametros,
    cobros,
    ventas,
    gastos,
    capital,
    ingresosAcumulables,
    deducciones,
    utilidadEstimada,
    isrEstimado,
    ivaTrasladado,
    ivaAcreditable,
    ivaPorPagar,
    totalImpuestos: r2(isrEstimado + ivaPorPagar),
  };
}

/**
 * "Hoy" en la hora de la sucursal (Mexicali). El servidor corre en UTC: sin
 * esto, de tarde-noche del último día del mes ya "sería" el mes siguiente.
 */
export function hoySucursal(): Date {
  return new Date(new Date().toLocaleString("en-US", { timeZone: "America/Tijuana" }));
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Periodos de declaración: meses, bimestre, trimestre y año. */
export function atajosFiscales(hoy: Date = hoySucursal()) {
  const y = hoy.getFullYear();
  const m = hoy.getMonth();
  const rango = (a: Date, b: Date) => ({ desde: aISOLocal(a), hasta: aISOLocal(b) });
  const mes = (offset: number) => {
    const ini = new Date(y, m - offset, 1);
    return { ini, ...rango(ini, new Date(y, m - offset + 1, 0)) };
  };
  const actual = mes(0);
  const anterior = mes(1);
  const antepasado = mes(2);
  const trimIni = Math.floor(m / 3) * 3;
  return [
    { clave: "mes", label: `Mes actual (${MESES[actual.ini.getMonth()]})`, desde: actual.desde, hasta: actual.hasta },
    { clave: "mes_pasado", label: `Mes anterior (${MESES[anterior.ini.getMonth()]})`, desde: anterior.desde, hasta: anterior.hasta },
    { clave: "mes_antepasado", label: `Hace 2 meses (${MESES[antepasado.ini.getMonth()]})`, desde: antepasado.desde, hasta: antepasado.hasta },
    { clave: "trimestre", label: "Trimestre en curso", ...rango(new Date(y, trimIni, 1), new Date(y, trimIni + 3, 0)) },
    { clave: "trimestre_pasado", label: "Trimestre anterior", ...rango(new Date(y, trimIni - 3, 1), new Date(y, trimIni, 0)) },
    { clave: "anio", label: `Año ${y}`, ...rango(new Date(y, 0, 1), new Date(y, 11, 31)) },
    { clave: "anio_pasado", label: `Año ${y - 1}`, ...rango(new Date(y - 1, 0, 1), new Date(y - 1, 11, 31)) },
  ];
}
