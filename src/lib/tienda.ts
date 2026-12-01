import "server-only";
import { listarPrendasEnVenta, obtenerAjustes, obtenerPrenda } from "@/lib/db/repo";
import type { Prenda } from "@/lib/types";
import type { ArticuloTienda } from "@/lib/ajustesBase";

/**
 * Artículo tal como se muestra al público en la tienda en línea. Solo datos
 * seguros: nunca serie/NIV, placas, motor, factura ni datos del cliente.
 */
export interface ArticuloPublico {
  id: string;
  folio: string;
  categoria: string;
  titulo: string;
  descripcion: string | null;
  precio: number;
  /** Avalúo, cuando el precio de tienda es menor (para mostrar el ahorro). */
  precioReferencia: number | null;
  fotos: string[];
  destacado: boolean;
  detalles: { etiqueta: string; valor: string }[];
  publicadoEn: string;
}

function detallesDe(p: Prenda): { etiqueta: string; valor: string }[] {
  const d: [string, string | number | null | undefined][] = [
    ["Marca", p.marca],
    ["Modelo", [p.submarca, p.modelo].filter(Boolean).join(" ") || null],
    ["Color", p.color],
    ["Tipo", p.tipoVehiculo],
    ["Transmisión", p.transmision],
    ["Kilometraje", p.kilometraje != null ? `${p.kilometraje.toLocaleString("es-MX")} km` : null],
    ["Metal", p.metal],
    ["Kilataje", p.kilataje],
    ["Peso", p.gramos != null ? `${p.gramos} g` : null],
  ];
  return d.filter(([, v]) => v != null && String(v).trim() !== "").map(([etiqueta, valor]) => ({ etiqueta, valor: String(valor) }));
}

function titulo(p: Prenda): string {
  if (p.categoria === "Vehículos") {
    const t = [p.marca, p.submarca, p.modelo].filter(Boolean).join(" ");
    if (t) return t;
  }
  return p.descripcion;
}

export function aPublico(p: Prenda, cfg: ArticuloTienda): ArticuloPublico {
  const precio = cfg.precio && cfg.precio > 0 ? cfg.precio : p.valorAvaluo;
  return {
    id: p.id,
    folio: p.folio,
    categoria: p.categoria,
    titulo: titulo(p),
    descripcion: cfg.descripcion ?? (titulo(p) !== p.descripcion ? p.descripcion : null),
    precio,
    precioReferencia: p.valorAvaluo > precio ? p.valorAvaluo : null,
    fotos: p.fotos ?? [],
    destacado: cfg.destacado,
    detalles: detallesDe(p),
    publicadoEn: p.creadoEn,
  };
}

/** Artículos en remate marcados como visibles en la tienda. */
export async function listarArticulosTienda(): Promise<ArticuloPublico[]> {
  const [prendas, ajustes] = await Promise.all([listarPrendasEnVenta(), obtenerAjustes()]);
  const cfg = ajustes.tienda.articulos;
  return prendas
    .filter((p) => cfg[p.id]?.visible)
    .map((p) => aPublico(p, cfg[p.id]))
    .sort((a, b) => Number(b.destacado) - Number(a.destacado) || b.publicadoEn.localeCompare(a.publicadoEn));
}

/** Un artículo público (null si no existe, ya se vendió o está oculto). */
export async function obtenerArticuloTienda(id: string): Promise<ArticuloPublico | null> {
  if (!/^[\w-]{1,64}$/.test(id)) return null;
  // Un id con formato inválido hace fallar la consulta en Postgres: se trata como "no existe".
  const [p, ajustes] = await Promise.all([obtenerPrenda(id).catch(() => null), obtenerAjustes()]);
  const cfg = ajustes.tienda.articulos[id];
  if (!p || p.estado !== "en_venta" || !cfg?.visible) return null;
  return aPublico(p, cfg);
}
