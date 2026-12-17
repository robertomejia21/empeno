import Link from "next/link";
import { listarClientes, listarEmpenos, listarPagos, obtenerAjustes, obtenerReglasCalculo } from "@/lib/db/repo";
import { calcularLiquidacion } from "@/lib/interes";
import { calificarClientes, TIPO_LABEL, type CalificacionCliente, type TipoCliente } from "@/lib/clientesDestacados";
import { marcarNoRecomendado, quitarNoRecomendado } from "@/lib/actions";
import { getUsuarioActual } from "@/lib/session";
import { ConfirmSubmit } from "@/components/actions-ui";
import { formatMXN, formatFecha } from "@/lib/format";
import { Card, CardHeader, PageHeader, Badge, EmptyState, SearchForm, ResumenChips, VolverLink } from "@/components/ui";
import { coincideTexto } from "@/lib/buscar";
import { Ban, Clock, PackageX, ThumbsDown, ThumbsUp, Trophy } from "lucide-react";
import { Paginacion } from "@/components/Paginacion";
import { paginar, urlPagina } from "@/lib/paginar";

const TONO_TIPO: Record<TipoCliente, "success" | "muted" | "warning" | "danger" | "info"> = {
  A: "success",
  B: "warning",
  C: "info",
  no_recomendado: "danger",
  sin_tipo: "muted",
};

const FILTROS: { valor: string; label: string }[] = [
  { valor: "", label: "Todos" },
  { valor: "A", label: "Tipo A" },
  { valor: "B", label: "Tipo B" },
  { valor: "C", label: "Tipo C" },
  { valor: "no_recomendado", label: "No recomendados" },
  { valor: "sin_tipo", label: "Sin clasificar" },
];

/** Clientes que se muestran por tarjeta; el resto se ve en la lista filtrada. */
const MAX_TARJETA = 10;

const campoCls =
  "min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

export default async function ClientesDestacadosPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; tipo?: string; pag?: string }>;
}) {
  const params = await searchParams;
  const { q, tipo } = params;
  const [clientes, empenos, pagos, reglas, ajustes, usuario] = await Promise.all([
    listarClientes(),
    listarEmpenos(),
    listarPagos(),
    obtenerReglasCalculo(),
    obtenerAjustes(),
    getUsuarioActual(),
  ]);
  const cal = calificarClientes(clientes, empenos, pagos, (e) => calcularLiquidacion(e, undefined, reglas), ajustes.noRecomendados);
  const puedeEtiquetar = !!usuario && usuario.rol !== "invitado";
  const deTipo = (x: TipoCliente) => cal.filter((c) => c.tipo === x);
  const tipoA = deTipo("A");
  const tipoB = deTipo("B").sort((a, b) => a.puntaje - b.puntaje);
  const tipoC = deTipo("C").sort((a, b) => b.abandonados - a.abandonados || a.puntaje - b.puntaje);
  const noRecomendados = deTipo("no_recomendado");
  const porNombre = cal
    .filter((c) => !c.noRecomendado)
    .map((c) => ({ id: c.cliente.id, nombre: `${c.cliente.nombre} ${c.cliente.apellidoPaterno} ${c.cliente.apellidoMaterno}`.trim() }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  const t = (q ?? "").trim();
  const lista = cal.filter(
    (c) =>
      (!tipo || c.tipo === tipo) &&
      (!t || coincideTexto([c.cliente.nombre, c.cliente.apellidoPaterno, c.cliente.apellidoMaterno, c.cliente.telefono], t))
  );
  const pg = paginar(lista, params.pag);

  return (
    <div>
      <div className="mb-3">
        <VolverLink href="/clientes" label="Clientes" />
      </div>
      <PageHeader
        title="Clientes destacados"
        subtitle="Tipos A, B y C según cómo pagan; «No recomendado» se etiqueta a mano"
      />
      <ResumenChips
        items={[
          { label: "Tipo A", valor: tipoA.length, tono: "success" },
          { label: "Tipo B", valor: tipoB.length, tono: "warning" },
          { label: "Tipo C", valor: tipoC.length, tono: "info" },
          { label: "No recomendados", valor: noRecomendados.length, tono: "danger" },
        ]}
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <TarjetaTipo
          tipo="A"
          icono={<Trophy className="h-4 w-4 text-success" aria-hidden />}
          titulo="Tipo A · Top 10"
          subtitulo="Los 10 mejores: pagan a tiempo y vuelven"
          clientes={tipoA}
          vacio="Aparecerán cuando registren refrendos sin atraso o desempeños."
        />
        <TarjetaTipo
          tipo="B"
          icono={<Clock className="h-4 w-4 text-warning" aria-hidden />}
          titulo="Tipo B · Se atrasan regularmente"
          subtitulo="Al menos 1 de cada 4 pagos con atraso, o con contratos vencidos hoy"
          clientes={tipoB}
          vacio="Ningún cliente se atrasa con regularidad."
        />
        <TarjetaTipo
          tipo="C"
          icono={<PackageX className="h-4 w-4 text-info" aria-hidden />}
          titulo="Tipo C · No vuelven por sus artículos"
          subtitulo="Prendas en remate o vencidas hace más de 30 días sin pagos, y casi no desempeñan"
          clientes={tipoC}
          vacio="Ningún cliente ha abandonado sus prendas."
        />
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Ban className="h-4 w-4 text-danger" aria-hidden /> No recomendados
              </span>
            }
            subtitle="Solo los que el personal etiqueta a mano"
          />
          {puedeEtiquetar && (
            <form action={marcarNoRecomendado} className="flex flex-wrap gap-2 border-b border-border px-4 py-3 sm:px-6">
              <select name="clienteId" required defaultValue="" aria-label="Cliente" className={`${campoCls} flex-1 basis-48`}>
                <option value="" disabled>Elige un cliente…</option>
                {porNombre.map((c) => (
                  <option key={c.id} value={c.id}>{c.nombre}</option>
                ))}
              </select>
              <input name="motivo" maxLength={200} placeholder="Motivo (opcional)" aria-label="Motivo" className={`${campoCls} flex-1 basis-40`} />
              <ConfirmSubmit variante="danger" confirmacion="¿Etiquetar a este cliente como No recomendado?">Etiquetar</ConfirmSubmit>
            </form>
          )}
          {noRecomendados.length === 0 ? (
            <EmptyState titulo="Sin clientes etiquetados" descripcion="Nadie está marcado como No recomendado." />
          ) : (
            <ul className="divide-y divide-border/60">
              {noRecomendados.map((c) => (
                <li key={c.cliente.id} className="flex items-start justify-between gap-3 px-4 py-3 sm:px-6">
                  <div className="min-w-0">
                    <Link href={`/clientes/${c.cliente.id}`} className="font-medium text-foreground hover:text-primary">
                      {c.cliente.nombre} {c.cliente.apellidoPaterno}
                    </Link>
                    <p className="mt-0.5 break-words text-sm text-foreground">{c.noRecomendado?.motivo ?? "Sin motivo capturado"}</p>
                    {c.noRecomendado && (
                      <p className="mt-0.5 text-xs text-muted">
                        Etiquetado por {c.noRecomendado.por} · {formatFecha(c.noRecomendado.fecha)}
                      </p>
                    )}
                  </div>
                  {puedeEtiquetar && (
                    <form action={quitarNoRecomendado.bind(null, c.cliente.id)} className="shrink-0">
                      <ConfirmSubmit variante="secondary" tamano="sm" confirmacion={`¿Quitar la etiqueta No recomendado a ${c.cliente.nombre} ${c.cliente.apellidoPaterno}?`}>
                        Quitar
                      </ConfirmSubmit>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div id="lista" className="scroll-mt-20" />
      <Card className="mt-6">
        <CardHeader
          title="Lista completa"
          subtitle={`${lista.length} de ${cal.length} cliente(s) · ordenados por puntaje`}
        />
        <div className="flex flex-wrap items-center gap-3 px-4 pt-4 sm:px-6">
          <SearchForm q={q} placeholder="Buscar cliente…" ocultos={{ tipo }} />
          <div className="flex flex-wrap gap-1.5">
            {FILTROS.map((f) => {
              const activo = (tipo ?? "") === f.valor;
              const sp = new URLSearchParams();
              if (f.valor) sp.set("tipo", f.valor);
              if (t) sp.set("q", t);
              const qs = sp.toString();
              return (
                <Link
                  key={f.valor}
                  href={`/clientes/destacados${qs ? `?${qs}` : ""}`}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    activo ? "border-primary bg-primary text-primary-fg" : "border-border bg-surface text-muted hover:text-foreground"
                  }`}
                >
                  {f.label}
                </Link>
              );
            })}
          </div>
        </div>
        {lista.length === 0 ? (
          <EmptyState titulo="Sin clientes" descripcion="No hay clientes que coincidan con el filtro." />
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">#</th>
                  <th className="px-5 py-3 font-medium">Cliente</th>
                  <th className="px-5 py-3 font-medium">Tipo</th>
                  <th className="px-5 py-3 text-right font-medium">Puntaje</th>
                  <th className="px-5 py-3 text-right font-medium">Sin atraso</th>
                  <th className="px-5 py-3 text-right font-medium">Con atraso</th>
                  <th className="px-5 py-3 text-right font-medium">Puntualidad</th>
                  <th className="px-5 py-3 text-right font-medium">Contratos</th>
                  <th className="px-5 py-3 text-right font-medium">Prestado</th>
                  <th className="px-5 py-3 font-medium">Por qué</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {pg.items.map((c) => (
                  <tr key={c.cliente.id} className="align-top hover:bg-surface-2">
                    <td className="px-5 py-3 text-muted tabular-nums">{cal.indexOf(c) + 1}</td>
                    <td className="px-5 py-3">
                      <Link href={`/clientes/${c.cliente.id}`} className="font-medium text-foreground hover:text-primary">
                        {c.cliente.nombre} {c.cliente.apellidoPaterno} {c.cliente.apellidoMaterno}
                      </Link>
                      <p className="text-xs text-muted">
                        {c.ultimoMovimiento ? `Último movimiento ${formatFecha(c.ultimoMovimiento.slice(0, 10))}` : "Sin movimientos"}
                      </p>
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      <Badge tono={TONO_TIPO[c.tipo]}>{TIPO_LABEL[c.tipo]}</Badge>
                    </td>
                    <td className={`px-5 py-3 text-right font-semibold tabular-nums ${c.puntaje < 0 ? "text-danger" : "text-foreground"}`}>{c.puntaje}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{c.refrendosPuntuales}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{c.pagosConAtraso}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{c.puntualidad == null ? "—" : `${c.puntualidad}%`}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{c.contratos}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{formatMXN(c.montoPrestado)}</td>
                    <td className="min-w-64 px-5 py-3 text-xs">
                      <Motivos c={c} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Paginacion p={pg} unidad="cliente(s)" href={(n) => urlPagina("/clientes/destacados", params, n)} className="border-t border-border" />
          </div>
        )}
        <p className="border-t border-border px-5 py-3 text-xs text-muted">
          Tipo: si cumple B y C, queda como C; A son los 10 mejores puntajes entre los demás. Puntaje: +10 por refrendo sin moratorios · +12 por desempeño · +1 por cada $10,000 prestados (máx. 10) · −15 por
          pago con moratorios · −3 por abono parcial · −20 por contrato vencido hoy · −40 por prenda en remate.
        </p>
      </Card>
    </div>
  );
}

function Motivos({ c }: { c: CalificacionCliente }) {
  if (c.motivosPositivos.length === 0 && c.motivosNegativos.length === 0) return <span className="text-muted">Aún sin pagos registrados</span>;
  return (
    <ul className="space-y-0.5">
      {c.motivosPositivos.map((m) => (
        <li key={m} className="flex items-start gap-1.5 text-success">
          <ThumbsUp className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {m}
        </li>
      ))}
      {c.motivosNegativos.map((m) => (
        <li key={m} className="flex items-start gap-1.5 text-danger">
          <ThumbsDown className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {m}
        </li>
      ))}
    </ul>
  );
}

function TarjetaTipo({
  tipo, icono, titulo, subtitulo, clientes, vacio,
}: {
  tipo: TipoCliente;
  icono: React.ReactNode;
  titulo: string;
  subtitulo: string;
  clientes: CalificacionCliente[];
  vacio: string;
}) {
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2">{icono} {titulo}</span>} subtitle={subtitulo} />
      {clientes.length === 0 ? (
        <EmptyState titulo="Sin clientes de este tipo" descripcion={vacio} />
      ) : (
        <ol className="divide-y divide-border/60">
          {clientes.slice(0, MAX_TARJETA).map((c, i) => (
            <FilaRanking key={c.cliente.id} c={c} lugar={i + 1} />
          ))}
        </ol>
      )}
      {clientes.length > MAX_TARJETA && (
        <p className="border-t border-border px-4 py-3 text-sm sm:px-6">
          <Link href={`/clientes/destacados?tipo=${tipo}#lista`} className="font-medium text-primary hover:underline">
            Ver los {clientes.length}
          </Link>
        </p>
      )}
    </Card>
  );
}

function FilaRanking({ c, lugar }: { c: CalificacionCliente; lugar: number }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3 sm:px-6">
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
          c.tipo === "A" ? (lugar <= 3 ? "bg-success text-white" : "bg-success-soft text-success") : "bg-surface-2 text-muted"
        }`}
      >
        {lugar}
      </span>
      <div className="min-w-0 flex-1">
        <Link href={`/clientes/${c.cliente.id}`} className="font-medium text-foreground hover:text-primary">
          {c.cliente.nombre} {c.cliente.apellidoPaterno}
        </Link>
        <p className="mt-0.5 text-xs text-muted">
          {c.contratos} contrato(s) · {formatMXN(c.montoPrestado)} prestados
          {c.puntualidad != null && ` · ${c.puntualidad}% puntual`}
        </p>
        <div className="mt-1.5 text-xs">
          <Motivos c={c} />
        </div>
      </div>
      <span className={`shrink-0 text-lg font-bold tabular-nums ${c.puntaje < 0 ? "text-danger" : "text-success"}`}>{c.puntaje}</span>
    </li>
  );
}
