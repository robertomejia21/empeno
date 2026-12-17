import { redirect } from "next/navigation";
import { getUsuarioActual } from "@/lib/session";
import { puedeAcceder } from "@/lib/auth";
import { obtenerEstadoCuentaFiscal, leerIsr, leerFecha } from "@/lib/contabilidadServer";
import { atajosFiscales, hoySucursal } from "@/lib/contabilidad";
import { rangoMesActual } from "@/lib/reporteSemanal";
import { formatMXN, formatFecha } from "@/lib/format";
import { Card, CardHeader, PageHeader, ResumenChips, EmptyState } from "@/components/ui";
import { SelectorPeriodo } from "@/components/SelectorPeriodo";
import { Landmark, ShieldAlert } from "lucide-react";
import { Paginacion } from "@/components/Paginacion";
import { paginar, urlPagina } from "@/lib/paginar";

const TIPO: Record<string, string> = { refrendo: "Refrendo", abono: "Abono", desempeno: "Desempeño" };

export default async function ContabilidadPage({
  searchParams,
}: {
  searchParams: Promise<{ desde?: string; hasta?: string; isr?: string; pag?: string; pagVentas?: string; pagGastos?: string }>;
}) {
  const actual = await getUsuarioActual();
  if (!actual || !puedeAcceder(actual.rol, "/contabilidad")) redirect("/");

  const sp = await searchParams;
  const mes = rangoMesActual(hoySucursal());
  let desde = leerFecha(sp.desde) ?? mes.desde;
  let hasta = leerFecha(sp.hasta) ?? mes.hasta;
  if (desde > hasta) [desde, hasta] = [mes.desde, mes.hasta];
  const isr = leerIsr(sp.isr);
  const r = await obtenerEstadoCuentaFiscal(desde, hasta, isr);
  const pgCobros = paginar(r.cobros.detalle, sp.pag);
  const pgVentas = paginar(r.ventas.detalle, sp.pagVentas);
  const pgGastos = paginar(r.gastos.detalle, sp.pagGastos);
  const url = (n: number, param: string) => urlPagina("/contabilidad", sp, n, param);

  return (
    <div>
      <PageHeader
        title="Contabilidad (SAT)"
        subtitle="Ingresos del periodo y estimación de impuestos a declarar · solo Dirección General"
      />

      <Card className="mb-5">
        <div className="flex flex-wrap items-end justify-between gap-4 px-4 py-4 sm:px-6">
          <SelectorPeriodo
            desde={desde}
            hasta={hasta}
            atajos={atajosFiscales()}
            navegar={{ paramDesde: "desde", paramHasta: "hasta" }}
            etiqueta="Periodo a declarar"
            descargas={[{ label: "Descargar estado de cuenta (PDF)", href: `/api/contabilidad?isr=${isr}`, tipo: "pdf" }]}
          />
          <form className="flex items-end gap-2">
            <input type="hidden" name="desde" value={desde} />
            <input type="hidden" name="hasta" value={hasta} />
            <label className="flex flex-col gap-1">
              <span className="text-xs font-medium text-muted">Tasa ISR (%)</span>
              <input
                name="isr"
                type="number"
                min={0}
                max={50}
                step="0.5"
                defaultValue={isr}
                className="w-24 rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 text-sm"
              />
            </label>
            <button className="rounded-lg border border-border bg-surface px-3 py-1.5 text-sm font-medium hover:bg-surface-2">
              Recalcular
            </button>
          </form>
        </div>
      </Card>

      <ResumenChips
        items={[
          { label: "Ingresos acumulables", valor: formatMXN(r.ingresosAcumulables), tono: "primary" },
          { label: "Deducciones", valor: formatMXN(r.deducciones) },
          { label: "Utilidad estimada", valor: formatMXN(r.utilidadEstimada), tono: r.utilidadEstimada >= 0 ? "success" : "danger" },
          { label: "Impuestos estimados", valor: formatMXN(r.totalImpuestos), tono: "warning" },
        ]}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader title="Ingresos por servicios" subtitle="Sin IVA · cobrados en el periodo" />
          <dl className="divide-y divide-border/60 px-5 py-2 text-sm">
            <Fila k="Intereses" v={r.cobros.intereses} />
            <Fila k="Almacenaje" v={r.cobros.almacenaje} />
            <Fila k="Comisiones / gastos de admón." v={r.cobros.comisiones} />
            <Fila k="Moratorios" v={r.cobros.moratorios} />
            <Fila k="Servicios (GPS, seguro, pensión)" v={r.cobros.servicios} />
            <Fila k="Descuentos otorgados" v={-r.cobros.descuentos} />
            <Fila k="Total servicios" v={r.cobros.base} fuerte />
            <Fila k="IVA cobrado" v={r.cobros.iva} />
          </dl>
        </Card>

        <Card>
          <CardHeader title="Ventas de remates" subtitle={`IVA incluido · ${r.ventas.detalle.length} venta(s)`} />
          <dl className="divide-y divide-border/60 px-5 py-2 text-sm">
            <Fila k="Ventas cobradas" v={r.ventas.precio} />
            <Fila k={`Base sin IVA (${r.parametros.ivaPct}%)`} v={r.ventas.base} fuerte />
            <Fila k="IVA de las ventas" v={r.ventas.iva} />
            <Fila k="Costo de lo vendido" v={-r.ventas.costo} />
            <Fila k="Utilidad en remates" v={r.ventas.utilidad} fuerte />
          </dl>
        </Card>

        <Card>
          <CardHeader title="Impuestos estimados" subtitle={`ISR al ${r.parametros.isrPct}% · IVA al ${r.parametros.ivaPct}%`} />
          <dl className="divide-y divide-border/60 px-5 py-2 text-sm">
            <Fila k="Ingresos acumulables" v={r.ingresosAcumulables} />
            <Fila k="(-) Costo de lo vendido" v={-r.ventas.costo} />
            <Fila k="(-) Gastos de caja" v={-r.gastos.total} />
            <Fila k="Utilidad estimada" v={r.utilidadEstimada} fuerte />
            <Fila k="ISR estimado" v={r.isrEstimado} fuerte />
            <Fila k="IVA trasladado" v={r.ivaTrasladado} />
            <Fila k="IVA por pagar" v={r.ivaPorPagar} fuerte />
            <Fila k="Total a pagar (estimado)" v={r.totalImpuestos} fuerte />
          </dl>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Detalle de cobros"
          subtitle={`Del ${formatFecha(desde)} al ${formatFecha(hasta)} · ${r.cobros.detalle.length} cobro(s) · capital prestado en contratos nuevos: ${formatMXN(r.capital.prestado)}`}
        />
        {r.cobros.detalle.length === 0 ? (
          <EmptyState titulo="Sin cobros en el periodo" descripcion="No hay refrendos, abonos ni desempeños en estas fechas." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">Fecha</th>
                  <th className="px-5 py-3 font-medium">Contrato</th>
                  <th className="px-5 py-3 font-medium">Cliente</th>
                  <th className="px-5 py-3 font-medium">Tipo</th>
                  <th className="px-5 py-3 text-right font-medium">Base</th>
                  <th className="px-5 py-3 text-right font-medium">IVA</th>
                  <th className="px-5 py-3 text-right font-medium">Total en caja</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {pgCobros.items.map((c, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap px-5 py-2.5">{formatFecha(c.fecha)}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 font-medium">{c.folio}</td>
                    <td className="px-5 py-2.5">{c.cliente}</td>
                    <td className="px-5 py-2.5">{TIPO[c.tipo] ?? c.tipo}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{formatMXN(c.base)}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{formatMXN(c.iva)}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{formatMXN(c.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Paginacion p={pgCobros} unidad="cobro(s)" href={(n) => url(n, "pag")} className="border-t border-border" />
          </div>
        )}
      </Card>

      {(r.ventas.detalle.length > 0 || r.gastos.detalle.length > 0) && (
        <div className="mt-6 grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader title="Detalle de ventas" />
            {r.ventas.detalle.length === 0 ? (
              <EmptyState titulo="Sin ventas en el periodo" />
            ) : (
              <ul className="divide-y divide-border/60 text-sm">
                {pgVentas.items.map((v) => (
                  <li key={v.folio} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                    <span className="min-w-0">
                      <span className="font-medium">{v.folio}</span> · {v.descripcion}
                      <span className="block text-xs text-muted">{formatFecha(v.fecha)} · costo {formatMXN(v.costo)}</span>
                    </span>
                    <span className="text-right tabular-nums">
                      {formatMXN(v.precio)}
                      <span className="block text-xs text-muted">utilidad {formatMXN(v.utilidad)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Paginacion p={pgVentas} unidad="venta(s)" href={(n) => url(n, "pagVentas")} className="border-t border-border" />
          </Card>
          <Card>
            <CardHeader title="Detalle de gastos" subtitle="Salidas de caja registradas como gasto" />
            {r.gastos.detalle.length === 0 ? (
              <EmptyState titulo="Sin gastos en el periodo" />
            ) : (
              <ul className="divide-y divide-border/60 text-sm">
                {pgGastos.items.map((g, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 px-5 py-2.5">
                    <span>
                      {g.concepto}
                      <span className="block text-xs text-muted">{formatFecha(g.fecha)}</span>
                    </span>
                    <span className="tabular-nums">{formatMXN(g.monto)}</span>
                  </li>
                ))}
              </ul>
            )}
            <Paginacion p={pgGastos} unidad="gasto(s)" href={(n) => url(n, "pagGastos")} className="border-t border-border" />
          </Card>
        </div>
      )}

      <div className="mt-6 flex gap-3 rounded-xl border border-warning/30 bg-warning-soft px-5 py-4 text-sm text-foreground">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
        <div className="space-y-1">
          <p className="font-semibold">Cifras estimadas para preparar la declaración</p>
          <p className="text-muted">
            Base de efectivo: cada ingreso se toma el día en que se cobró. El capital prestado y el que devuelve el cliente no son
            ingreso. El contador debe validar el coeficiente de utilidad, el IVA acreditable (facturas de gastos) y los pagos
            provisionales antes de presentar.
          </p>
        </div>
        <Landmark className="ml-auto hidden h-5 w-5 shrink-0 text-muted sm:block" aria-hidden />
      </div>
    </div>
  );
}

function Fila({ k, v, fuerte }: { k: string; v: number; fuerte?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <dt className={fuerte ? "font-semibold text-foreground" : "text-muted"}>{k}</dt>
      <dd className={`tabular-nums ${fuerte ? "font-semibold text-foreground" : "text-foreground"} ${v < 0 ? "text-danger" : ""}`}>
        {formatMXN(v)}
      </dd>
    </div>
  );
}
