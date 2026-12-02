"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Star } from "lucide-react";
import { cambiarDestacadoTienda } from "@/lib/actions";

/** Estrella de un clic para marcar un artículo como destacado en la tienda en línea. */
export function EstrellaDestacado({
  prendaId, destacado, editable, className = "",
}: {
  prendaId: string; destacado: boolean; editable: boolean; className?: string;
}) {
  const [optimista, setOptimista] = useOptimistic(destacado);
  const [pendiente, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const alternar = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editable || pendiente) return;
    const nuevo = !optimista;
    setError(null);
    startTransition(async () => {
      setOptimista(nuevo);
      const r = await cambiarDestacadoTienda(prendaId, nuevo);
      if (!r.ok) setError(r.mensaje ?? "No se pudo guardar.");
    });
  };

  if (!editable && !optimista) return null;

  return (
    <button
      type="button"
      aria-pressed={optimista}
      aria-label={optimista ? "Quitar de destacados" : "Marcar como destacado"}
      title={error ?? (editable ? (optimista ? "Destacado · clic para quitar" : "Marcar como destacado") : "Destacado")}
      disabled={!editable || pendiente}
      onClick={alternar}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition disabled:cursor-default ${
        optimista ? "bg-amber-400 text-white shadow-soft" : "bg-surface/90 text-muted hover:text-amber-500"
      } ${pendiente ? "opacity-60" : ""} ${error ? "ring-2 ring-danger" : ""} ${className}`}
    >
      <Star className="h-4 w-4" fill={optimista ? "currentColor" : "none"} aria-hidden />
    </button>
  );
}
