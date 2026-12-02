import {
  listarApartados,
  listarClientes,
  listarPrendas,
  listarPrendasEnVenta,
} from "@/lib/db/repo";
import { crearApartado, abonarApartado, cancelarApartado } from "@/lib/actions";
import { formatMXN, formatFecha, hoyISO } from "@/lib/format";
import { Card, CardHeader, PageHeader, Button, Field, SelectField, Badge, EmptyState } from "@/components/ui";
import { ConfirmSubmit } from "@/components/actions-ui";

export default async function ApartadosPage() {
  const [apartados, clientes, prendas, enVenta] = await Promise.all([
    listarApartados(),
    listarClientes(),
    listarPrendas(),
    listarPrendasEnVenta(),
  ]);

  const clienteDe = (id: string) => clientes.find((c) => c.id === id);
  const prendaDe = (id: string) => prendas.find((p) => p.id === id);

  const opcionesPrenda = enVenta.map((p) => ({
    value: p.id,
    label: `${p.folio} · ${p.descripcion} (${formatMXN(p.valorAvaluo)})`,
  }));
  const opcionesCliente = clientes.map((c) => ({
    value: c.id,
    label: `${c.nombre} ${c.apellidoPaterno}`,
  }));

  const activos = apartados.filter((a) => a.estado === "activo");

  return (
    <div>
      <PageHeader title="Apartados" subtitle={`${activos.length} activos · ${apartados.length} en total`} />

      <div className="grid gap-6 lg:grid-cols-3 2xl:grid-cols-4">
        {/* Nuevo apartado */}
        <Card className="self-start lg:col-span-1">
          <CardHeader title="Nuevo apartado" subtitle="Reserva con enganche" />
          {enVenta.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">
              No hay prendas en venta para apartar.
            </p>
          ) : clientes.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted">Registra un cliente primero.</p>
          ) : (
            <form action={crearApartado} className="space-y-4 p-5">
              <SelectField label="Prenda" name="prendaId" options={opcionesPrenda} required />
              <SelectField label="Cliente" name="clienteId" options={opcionesCliente} required />
              <Field label="Precio total (MXN)" name="precioTotal" type="number" step="0.01" required />
              <Field label="Enganche (MXN)" name="enganche" type="number" step="0.01" />
              <Button type="submit" className="w-full">Crear apartado</Button>
            </form>
          )}
        </Card>

        {/* Lista de apartados */}
        <div className="grid min-w-0 content-start gap-4 lg:col-span-2 2xl:col-span-3 2xl:grid-cols-2">
          {apartados.length === 0 ? (
            <Card className="2xl:col-span-2">
              <EmptyState titulo="Sin apartados" descripcion="Crea un apartado reservando una prenda en venta." />
            </Card>
          ) : (
            apartados.map((a) => {
              const saldo = Math.max(0, a.precioTotal - a.abonado);
              const pct = Math.min(100, Math.round((a.abonado / a.precioTotal) * 100));
              const cli = a.clienteId ? clienteDe(a.clienteId) : undefined;
              const nombre = a.compradorNombre ?? (cli ? `${cli.nombre} ${cli.apellidoPaterno}` : "Cliente");
              const tel = a.compradorTelefono ?? cli?.telefono ?? null;
              const vencido = a.estado === "activo" && !!a.fechaLimite && a.fechaLimite < hoyISO();
              return (
                <Card key={a.id} className="min-w-0 p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="wrap-break-word text-sm font-semibold text-foreground">
                        {a.folio} · {prendaDe(a.prendaId)?.descripcion ?? "Prenda"}
                      </p>
                      <p className="text-xs text-foreground/80">
                        {nombre}
                        {tel && (
                          <>
                            {" · "}
                            <a href={`tel:${tel}`} className="hover:underline">{tel}</a>
                          </>
                        )}
                      </p>
                      <p className="text-xs text-muted">
                        Apartado el {formatFecha(a.fecha)}
                        {a.fechaLimite && (
                          <span className={vencido ? "font-medium text-danger" : ""}>
                            {" · "}liquidar antes del {formatFecha(a.fechaLimite)}
                          </span>
                        )}
                        {a.descuento > 0 && <> · desc. {formatMXN(a.descuento)}</>}
                        {a.vendedor && <> · atendió {a.vendedor}</>}
                      </p>
                    </div>
                    <Badge tono={vencido ? "danger" : a.estado === "liquidado" ? "success" : a.estado === "cancelado" ? "muted" : "info"}>
                      {vencido ? "vencido" : a.estado}
                    </Badge>
                  </div>

                  <div className="mt-3">
                    <div className="mb-1 flex flex-wrap justify-between gap-x-3 text-xs text-muted">
                      <span>Abonado {formatMXN(a.abonado)}</span>
                      <span>Total {formatMXN(a.precioTotal)}</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                    </div>
                    <p className="mt-1 text-xs font-medium text-foreground">
                      Saldo: {formatMXN(saldo)} ({pct}%)
                    </p>
                  </div>

                  {a.estado === "activo" && (
                    <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-border pt-4">
                      <form action={abonarApartado.bind(null, a.id)} className="flex flex-wrap items-end gap-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted">Abono</span>
                          <input
                            name="monto"
                            type="number"
                            step="0.01"
                            required
                            defaultValue={saldo}
                            className="w-28 rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-sm transition focus:border-primary-2 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-primary-2/20"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-muted">Pago</span>
                          <select
                            name="metodoPago"
                            className="rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-sm transition focus:border-primary-2 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-primary-2/20"
                          >
                            <option value="efectivo">Efectivo</option>
                            <option value="transferencia">Transferencia</option>
                            <option value="tarjeta">Tarjeta</option>
                            <option value="cheque">Cheque</option>
                          </select>
                        </label>
                        <ConfirmSubmit confirmacion={saldo > 0 ? "¿Registrar este abono? Si cubre el saldo, el apartado se liquida y queda registrada la venta." : "¿Registrar este abono?"}>Abonar</ConfirmSubmit>
                      </form>
                      <form action={cancelarApartado.bind(null, a.id)}>
                        <ConfirmSubmit variante="secondary" confirmacion="¿Cancelar el apartado? La prenda vuelve a estar en venta.">
                          Cancelar
                        </ConfirmSubmit>
                      </form>
                    </div>
                  )}
                </Card>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
