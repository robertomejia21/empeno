import Link from "next/link";
import { listarClientes, listarEmpenos, listarPagos, obtenerReglasCalculo } from "@/lib/db/repo";
import { calcularLiquidacion } from "@/lib/interes";
import { calificarClientes, rankings, NIVEL_LABEL, type CalificacionCliente, type NivelCliente } from "@/lib/clientesDestacados";
import { formatMXN, formatFecha } from "@/lib/format";
import { Card, CardHeader, PageHeader, Badge, EmptyState, SearchForm, ResumenChips, VolverLink } from "@/components/ui";
import { coincideTexto } from "@/lib/buscar";
import { ThumbsDown, ThumbsUp, Trophy, TriangleAlert } from "lucide-react";

const TONO_NIVEL: Record<NivelCliente, "success" | "primary" | "muted" | "warning" | "danger" | "info"> = {
  excelente: "success",
  bueno: "primary",
  regular: "muted",
  riesgo: "warning",
  no_recomendable: "danger",
  nuevo: "info",
};

const FILTROS: { valor: string; label: string }[] = [
  { valor: "", label: "Todos" },
  { valor: "excelente", label: "Excelentes" },
  { valor: "bueno", label: "Buenos" },
  { valor: "regular", label: "Regulares" },
  { valor: "riesgo", label: "En riesgo" },
  { valor: "no_recomendable", label: "No recomendables" },
  { valor: "nuevo", label: "Sin historial" },
];

export default async function ClientesDestacadosPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; nivel?: string }>;
}) {
  const { q, nivel } = await searchParams;
  const [clientes, empenos, pagos, reglas] = await Promise.all([
    listarClientes(),
    listarEmpenos(),
    listarPagos(),
    obtenerReglasCalculo(),
  ]);
  const cal = calificarClientes(clientes, empenos, pagos, (e) => calcularLiquidacion(e, undefined, reglas));
  const { ordenados, top, peores } = rankings(cal);

  const t = (q ?? "").trim();
  const lista = ordenados.filter(
    (c) =>
      (!nivel || c.nivel === nivel) &&
      (!t || coincideTexto([c.cliente.nombre, c.cliente.apellidoPaterno, c.cliente.apellidoMaterno, c.cliente.telefono], t))
  );
  const cuenta = (n: NivelCliente) => cal.filter((c) => c.nivel === n).length;

  return (
    <div>
      <div className="mb-3">
        <VolverLink href="/clientes" label="Clientes" />
      </div>
      <PageHeader
        title="Clientes destacados"
        subtitle="Calificación por refrendos sin atraso, desempeños, moratorios y remates"
      />
      <ResumenChips
        items={[
          { label: "Excelentes", valor: cuenta("excelente"), tono: "success" },
          { label: "Buenos", valor: cuenta("bueno"), tono: "primary" },
          { label: "En riesgo", valor: cuenta("riesgo"), tono: "warning" },
          { label: "No recomendables", valor: cuenta("no_recomendable"), tono: "danger" },
        ]}
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <Trophy className="h-4 w-4 text-success" aria-hidden /> Top 10 · los mejores clientes
              </span>
            }
            subtitle="Pagan a tiempo y vuelven: candidatos a mejores tasas y montos"
          />
          {top.length === 0 ? (
            <EmptyState titulo="Aún no hay clientes con historial positivo" descripcion="Aparecerán cuando registren refrendos sin atraso o desempeños." />
          ) : (
            <ol className="divide-y divide-border/60">
              {top.map((c, i) => (
                <FilaRanking key={c.cliente.id} c={c} lugar={i + 1} positivo />
              ))}
            </ol>
          )}
        </Card>

        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                <TriangleAlert className="h-4 w-4 text-danger" aria-hidden /> Los 10 peores · no se recomiendan
              </span>
            }
            subtitle="Atrasos, contratos vencidos o prendas perdidas en remate"
          />
          {peores.length === 0 ? (
            <EmptyState titulo="Sin clientes con señales negativas" descripcion="Nadie tiene moratorios, vencidos ni remates. ¡Bien!" />
          ) : (
            <ol className="divide-y divide-border/60">
              {peores.map((c, i) => (
                <FilaRanking key={c.cliente.id} c={c} lugar={i + 1} positivo={false} />
              ))}
            </ol>
          )}
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Lista completa"
          subtitle={`${lista.length} de ${cal.length} cliente(s) · ordenados por puntaje`}
        />
        <div className="flex flex-wrap items-center gap-3 px-4 pt-4 sm:px-6">
          <SearchForm q={q} placeholder="Buscar cliente…" ocultos={{ nivel }} />
          <div className="flex flex-wrap gap-1.5">
            {FILTROS.map((f) => {
              const activo = (nivel ?? "") === f.valor;
              const sp = new URLSearchParams();
              if (f.valor) sp.set("nivel", f.valor);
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
                  <th className="px-5 py-3 font-medium">Nivel</th>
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
                {lista.map((c) => (
                  <tr key={c.cliente.id} className="align-top hover:bg-surface-2">
                    <td className="px-5 py-3 text-muted tabular-nums">{ordenados.indexOf(c) + 1}</td>
                    <td className="px-5 py-3">
                      <Link href={`/clientes/${c.cliente.id}`} className="font-medium text-foreground hover:text-primary">
                        {c.cliente.nombre} {c.cliente.apellidoPaterno} {c.cliente.apellidoMaterno}
                      </Link>
                      <p className="text-xs text-muted">
                        {c.ultimoMovimiento ? `Último movimiento ${formatFecha(c.ultimoMovimiento.slice(0, 10))}` : "Sin movimientos"}
                      </p>
                    </td>
                    <td className="px-5 py-3">
                      <Badge tono={TONO_NIVEL[c.nivel]}>{NIVEL_LABEL[c.nivel]}</Badge>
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
          </div>
        )}
        <p className="border-t border-border px-5 py-3 text-xs text-muted">
          Cómo se calcula: +10 por refrendo sin moratorios · +12 por desempeño · +1 por cada $10,000 prestados (máx. 10) · −15 por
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

function FilaRanking({ c, lugar, positivo }: { c: CalificacionCliente; lugar: number; positivo: boolean }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3 sm:px-6">
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
          positivo ? (lugar <= 3 ? "bg-success text-white" : "bg-success-soft text-success") : "bg-danger-soft text-danger"
        }`}
      >
        {lugar}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/clientes/${c.cliente.id}`} className="font-medium text-foreground hover:text-primary">
            {c.cliente.nombre} {c.cliente.apellidoPaterno}
          </Link>
          <Badge tono={TONO_NIVEL[c.nivel]}>{NIVEL_LABEL[c.nivel]}</Badge>
        </div>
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
