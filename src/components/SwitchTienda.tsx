"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Globe } from "lucide-react";
import { cambiarVisibleTienda } from "@/lib/actions";

/** Switch "Mostrar en tienda en línea" de un artículo a la venta. */
export function SwitchTienda({
  prendaId, visible, editable, compacto = false,
}: {
  prendaId: string; visible: boolean; editable: boolean; compacto?: boolean;
}) {
  const [optimista, setOptimista] = useOptimistic(visible);
  const [pendiente, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const alternar = () => {
    if (!editable || pendiente) return;
    const nuevo = !optimista;
    setError(null);
    startTransition(async () => {
      setOptimista(nuevo);
      const r = await cambiarVisibleTienda(prendaId, nuevo);
      if (!r.ok) setError(r.mensaje ?? "No se pudo guardar.");
    });
  };

  if (compacto) {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={optimista}
        aria-label="Mostrar en tienda en línea"
        disabled={!editable || pendiente}
        onClick={alternar}
        title={error ?? (editable ? (optimista ? "Visible en tienda" : "Oculto en tienda") : "Tu usuario no puede publicar artículos en la tienda")}
        className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[11px] font-medium disabled:cursor-not-allowed ${
          optimista ? "text-success" : "text-muted"
        } ${pendiente ? "opacity-70" : ""} ${error ? "text-danger" : ""}`}
      >
        <span className={`relative inline-flex h-4 w-7 shrink-0 rounded-full transition ${optimista ? "bg-success" : "bg-border"}`}>
          <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all ${optimista ? "left-3.5" : "left-0.5"}`} />
        </span>
        <Globe className="h-3.5 w-3.5" aria-hidden />
        {optimista ? "En tienda" : "Oculto"}
      </button>
    );
  }

  return (
    <div>
      <button
        type="button"
        role="switch"
        aria-checked={optimista}
        disabled={!editable || pendiente}
        onClick={alternar}
        title={editable ? undefined : "Tu usuario no puede publicar artículos en la tienda"}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition disabled:cursor-not-allowed ${
          optimista ? "border-success/40 bg-success-soft text-success" : "border-border bg-surface-2 text-muted"
        } ${pendiente ? "opacity-70" : ""}`}
      >
        <span className="flex items-center gap-1.5 font-medium">
          <Globe className="h-4 w-4" aria-hidden />
          {optimista ? "Visible en tienda" : "Oculto en tienda"}
        </span>
        <span className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition ${optimista ? "bg-success" : "bg-border"}`}>
          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${optimista ? "left-4.5" : "left-0.5"}`} />
        </span>
      </button>
      {error && <p className="mt-1 text-[11px] text-danger">{error}</p>}
    </div>
  );
}
