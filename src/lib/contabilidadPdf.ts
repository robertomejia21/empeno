// PDF del estado de cuenta fiscal (Contabilidad · SAT).
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { EMPRESA } from "@/lib/compliance";
import { hoySucursal, type EstadoCuentaFiscal } from "@/lib/contabilidad";
import { aISOLocal } from "@/lib/format";

const mxn = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const fc = (iso: string) => {
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
};
const TIPO: Record<string, string> = { refrendo: "Refrendo", abono: "Abono", desempeno: "Desempeño" };

export async function estadoCuentaFiscalPdf(r: EstadoCuentaFiscal): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Estado de cuenta fiscal ${r.desde} a ${r.hasta}`);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const oro = rgb(0.067, 0.439, 0.227);
  const gris = rgb(0.45, 0.43, 0.41);
  const negro = rgb(0.1, 0.09, 0.09);
  const banda = rgb(0.98, 0.93, 0.87);
  const linea = rgb(0.85, 0.84, 0.82);

  const W = 612;
  const H = 792;
  const izq = 40;
  const der = W - 40;
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - 44;

  const texto = (t: string, x: number, size = 9.5, f: PDFFont = font, color = negro) =>
    page.drawText(t, { x, y, size, font: f, color });
  const derecha = (t: string, xDer: number, size = 9.5, f: PDFFont = font, color = negro) =>
    page.drawText(t, { x: xDer - f.widthOfTextAtSize(t, size), y, size, font: f, color });
  const recortar = (t: string, max: number, f: PDFFont = font, size = 9) => {
    if (f.widthOfTextAtSize(t, size) <= max) return t;
    let s = t;
    while (s.length > 1 && f.widthOfTextAtSize(s + "…", size) > max) s = s.slice(0, -1);
    return s + "…";
  };

  const encabezado = (primera: boolean) => {
    texto(`${EMPRESA.nombre.toUpperCase()} · ${EMPRESA.sucursal}`, izq, 14, bold, oro);
    derecha(`Del ${fc(r.desde)} al ${fc(r.hasta)}`, der, 10, bold);
    y -= 15;
    texto(primera ? "Estado de cuenta para declaración (SAT)" : "Estado de cuenta para declaración (continuación)", izq, 9.5, font, gris);
    derecha(`${EMPRESA.razonSocial} · RFC ${EMPRESA.rfc}`, der, 8, font, gris);
    y -= 10;
    page.drawLine({ start: { x: izq, y }, end: { x: der, y }, thickness: 1.5, color: oro });
    y -= 20;
  };
  const nuevaPagina = () => {
    page = doc.addPage([W, H]);
    y = H - 44;
    encabezado(false);
  };
  const espacio = (n: number) => {
    if (y - n < 50) nuevaPagina();
  };
  const seccion = (t: string) => {
    espacio(40);
    page.drawRectangle({ x: izq, y: y - 5, width: der - izq, height: 18, color: banda });
    texto(t.toUpperCase(), izq + 6, 9, bold, oro);
    y -= 22;
  };
  const fila = (desc: string, valor: number, opts: { fuerte?: boolean; sangria?: boolean; nota?: string; negativo?: boolean } = {}) => {
    espacio(18);
    const size = opts.fuerte ? 10 : 9.5;
    const f = opts.fuerte ? bold : font;
    texto(recortar(desc, 300, f, size), izq + (opts.sangria ? 12 : 0), size, f, opts.sangria ? gris : negro);
    if (opts.nota) texto(recortar(opts.nota, 150, font, 8), 350, 8, font, gris);
    const v = (opts.negativo && valor > 0 ? "-" : "") + mxn.format(valor);
    derecha(v, der, size, f);
    y -= 5;
    page.drawLine({ start: { x: izq, y }, end: { x: der, y }, thickness: 0.3, color: linea });
    y -= 13;
  };

  encabezado(true);

  // ---- Resumen en cuadros ----
  const cajas: [string, number][] = [
    ["Ingresos acumulables", r.ingresosAcumulables],
    ["Deducciones", r.deducciones],
    ["Utilidad estimada", r.utilidadEstimada],
    ["Impuestos estimados", r.totalImpuestos],
  ];
  const anchoCaja = (der - izq - 3 * 8) / 4;
  cajas.forEach(([t, v], i) => {
    const x = izq + i * (anchoCaja + 8);
    page.drawRectangle({ x, y: y - 34, width: anchoCaja, height: 46, borderColor: linea, borderWidth: 0.8, color: i === 3 ? banda : rgb(1, 1, 1) });
    page.drawText(t, { x: x + 8, y: y - 2, size: 8, font, color: gris });
    page.drawText(mxn.format(v), { x: x + 8, y: y - 22, size: 12, font: bold, color: i === 3 ? oro : negro });
  });
  y -= 56;

  seccion("Ingresos por servicios de empeño (sin IVA)");
  fila("Intereses cobrados", r.cobros.intereses);
  fila("Almacenaje", r.cobros.almacenaje);
  fila("Comisiones / gastos de administración", r.cobros.comisiones);
  fila("Moratorios", r.cobros.moratorios);
  fila("Servicios (GPS, seguro, pensión, gastos de venta)", r.cobros.servicios);
  fila("Descuentos otorgados", r.cobros.descuentos, { negativo: true });
  fila("Total ingresos por servicios", r.cobros.base, { fuerte: true, nota: `${r.cobros.detalle.length} cobro(s)` });

  seccion("Venta de prendas en remate");
  fila("Ventas cobradas (con IVA)", r.ventas.precio, { nota: `${r.ventas.detalle.length} venta(s)` });
  fila(`Base de las ventas (sin IVA ${r.parametros.ivaPct}%)`, r.ventas.base, { fuerte: true });
  fila("Costo de lo vendido (capital no recuperado / compra)", r.ventas.costo, { sangria: true });
  fila("Utilidad en remates", r.ventas.utilidad, { sangria: true });

  seccion("Determinación estimada de impuestos");
  fila("Ingresos acumulables (servicios + ventas sin IVA)", r.ingresosAcumulables, { fuerte: true });
  fila("(-) Costo de lo vendido", r.ventas.costo, { sangria: true });
  fila("(-) Gastos de operación registrados en caja", r.gastos.total, { sangria: true, nota: `${r.gastos.detalle.length} gasto(s)` });
  fila("Utilidad estimada del periodo", r.utilidadEstimada, { fuerte: true });
  fila(`ISR estimado (${r.parametros.isrPct}% sobre la utilidad)`, r.isrEstimado, { fuerte: true });
  fila("IVA trasladado (cobrado en servicios y ventas)", r.ivaTrasladado);
  fila("(-) IVA acreditable", r.ivaAcreditable, { sangria: true, nota: "Agregar con CFDI de gastos" });
  fila("IVA por pagar estimado", r.ivaPorPagar, { fuerte: true });
  fila("Total de impuestos estimados", r.totalImpuestos, { fuerte: true });

  seccion("Informativo (no es ingreso)");
  fila("Capital prestado en contratos nuevos", r.capital.prestado, { nota: `${r.capital.contratos} contrato(s)` });
  fila("Total recibido en caja por cobros (incluye capital)", r.cobros.totalCaja);

  // ---- Tablas de detalle ----
  const tabla = (titulo: string, cols: { t: string; x: number; der?: boolean }[], filas: string[][]) => {
    seccion(titulo);
    if (filas.length === 0) {
      texto("Sin movimientos en el periodo.", izq, 9, font, gris);
      y -= 16;
      return;
    }
    const cabecera = () => {
      for (const c of cols) (c.der ? derecha : texto)(c.t, c.x, 7.5, bold, gris);
      y -= 12;
    };
    cabecera();
    for (const f of filas) {
      if (y < 60) {
        nuevaPagina();
        cabecera();
      }
      f.forEach((v, i) => {
        const c = cols[i];
        const sigX = cols[i + 1]?.x ?? der;
        const max = c.der ? 80 : sigX - c.x - 6;
        (c.der ? derecha : texto)(recortar(v, max, font, 8.5), c.x, 8.5);
      });
      y -= 4;
      page.drawLine({ start: { x: izq, y }, end: { x: der, y }, thickness: 0.25, color: linea });
      y -= 10;
    }
    y -= 6;
  };

  tabla(
    "Detalle de cobros",
    [
      { t: "FECHA", x: izq },
      { t: "CONTRATO", x: izq + 52 },
      { t: "CLIENTE", x: izq + 112 },
      { t: "TIPO", x: izq + 262 },
      { t: "BASE", x: izq + 380, der: true },
      { t: "IVA", x: izq + 450, der: true },
      { t: "TOTAL CAJA", x: der, der: true },
    ],
    r.cobros.detalle.map((c) => [fc(c.fecha), c.folio, c.cliente, TIPO[c.tipo] ?? c.tipo, mxn.format(c.base), mxn.format(c.iva), mxn.format(c.total)])
  );
  tabla(
    "Detalle de ventas",
    [
      { t: "FECHA", x: izq },
      { t: "FOLIO", x: izq + 52 },
      { t: "ARTÍCULO", x: izq + 112 },
      { t: "PRECIO", x: izq + 330, der: true },
      { t: "COSTO", x: izq + 410, der: true },
      { t: "UTILIDAD", x: der, der: true },
    ],
    r.ventas.detalle.map((v) => [fc(v.fecha), v.folio, v.descripcion, mxn.format(v.precio), mxn.format(v.costo), mxn.format(v.utilidad)])
  );
  tabla(
    "Detalle de gastos",
    [
      { t: "FECHA", x: izq },
      { t: "CONCEPTO", x: izq + 52 },
      { t: "MONTO", x: der, der: true },
    ],
    r.gastos.detalle.map((g) => [fc(g.fecha), g.concepto, mxn.format(g.monto)])
  );

  // ---- Notas ----
  espacio(80);
  y -= 4;
  const notas = [
    "Base de efectivo: cada ingreso se toma en la fecha en que se cobró. El capital prestado y el devuelto no son ingreso.",
    "Los abonos parciales al refrendo cuentan cuando se reciben; al liquidar el refrendo solo se suma lo que faltaba.",
    "Las ventas se toman con IVA incluido. Su costo es el capital del empeño que no se recuperó (o el monto de la compra directa).",
    "Cifras ESTIMADAS. El contador debe validar coeficiente de utilidad, IVA acreditable con CFDI y pagos provisionales.",
  ];
  texto("NOTAS", izq, 8, bold, gris);
  y -= 12;
  for (const n of notas) {
    espacio(14);
    texto(recortar(`· ${n}`, der - izq, font, 7.5), izq, 7.5, font, gris);
    y -= 11;
  }
  y -= 6;
  texto(`Generado el ${fc(aISOLocal(hoySucursal()))}`, izq, 7.5, font, gris);

  // Numeración de páginas
  const paginas = doc.getPages();
  paginas.forEach((p, i) => {
    const t = `Página ${i + 1} de ${paginas.length}`;
    p.drawText(t, { x: der - font.widthOfTextAtSize(t, 7.5), y: 24, size: 7.5, font, color: gris });
  });

  return doc.save();
}
