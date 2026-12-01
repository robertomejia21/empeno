"use client";

import { useActionState } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { cambiarFolioEmpeno, type EstadoFormulario } from "@/lib/actions";
import { Card, CardHeader } from "@/components/ui";
import { formatoFolioEmpeno } from "@/lib/ajustesBase";

const inputCls = "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm disabled:opacity-60";

export function FolioConfig({ siguiente, editable }: { siguiente: number; editable: boolean }) {
  const [estado, accion, pendiente] = useActionState<EstadoFormulario, FormData>(cambiarFolioEmpeno, null);

  return (
    <Card>
      <CardHeader title="Folio de contratos" subtitle="Número consecutivo que lleva cada contrato de empeño" />
      <div className="space-y-3 p-5">
        <div className="rounded-xl border border-primary/20 bg-primary-soft/40 px-4 py-3">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Siguiente contrato</p>
          <p className="mt-0.5 text-2xl font-bold tracking-tight text-primary">{formatoFolioEmpeno(siguiente)}</p>
        </div>
        {editable ? (
          <form action={accion} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-muted">Nuevo número de folio</span>
              <input name="siguienteEmpeno" type="number" min={1} step={1} required defaultValue={siguiente} className={inputCls} />
            </label>
            <label className="block space-y-1">
              <span className="flex items-center gap-1 text-xs font-medium text-muted">
                <KeyRound className="h-3.5 w-3.5" aria-hidden /> Contraseña de administrador
              </span>
              <input name="password" type="password" required autoComplete="current-password" className={inputCls} />
            </label>
            {estado && (
              <p
                role="status"
                className={`rounded-lg px-3 py-2 text-sm ${estado.ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}
              >
                {estado.mensaje}
              </p>
            )}
            <button
              disabled={pendiente}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-fg hover:opacity-90 disabled:opacity-60"
            >
              {pendiente && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              Cambiar folio
            </button>
            <p className="text-xs text-muted">
              No se puede usar un número que ya tenga un contrato. Para reiniciar la numeración, primero se borran los contratos de
              prueba.
            </p>
          </form>
        ) : (
          <p className="text-xs text-muted">Solo Dirección General puede cambiar el folio (requiere su contraseña).</p>
        )}
      </div>
    </Card>
  );
}
