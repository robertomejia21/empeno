// Repositorio: consultas de lectura usadas por las páginas (Server Components).
// Usa Supabase si está configurado; de lo contrario, el almacén en memoria.
import type {
  Cliente,
  Prenda,
  Empeno,
  EmpenoConDetalle,
  MovimientoCaja,
} from "@/lib/types";
import type { Venta, Compra, Apartado, Usuario, Bitacora, CorteCaja, Pago } from "@/lib/types";
import { getStore } from "./store";
import { AJUSTES_DEFAULT, type Ajustes, type DiaFestivo } from "@/lib/ajustesBase";
import { supabaseConfigured, getServerSupabase } from "@/lib/supabase/server";
import {
  rowToCliente,
  rowToPrenda,
  rowToEmpeno,
  rowToMovimiento,
  rowToVenta,
  rowToCompra,
  rowToApartado,
  rowToUsuario,
  rowToBitacora,
  rowToCorte,
  rowToPago,
  rowToCotizacion,
  rowToAutorizacion,
  rowToCitaGps,
  rowToChecklistVehicular,
  rowToEncuesta,
  rowToProductoInteres,
} from "@/lib/supabase/map";

export async function listarClientes(): Promise<Cliente[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("clientes")
      .select("*")
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToCliente);
  }
  return getStore().clientes.slice().sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
}

export async function obtenerCliente(id: string): Promise<Cliente | null> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("clientes")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToCliente(data) : null;
  }
  return getStore().clientes.find((c) => c.id === id) ?? null;
}

export async function listarPrendas(): Promise<Prenda[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("prendas")
      .select("*")
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToPrenda);
  }
  return getStore().prendas.slice().sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
}

export async function obtenerPrenda(id: string): Promise<Prenda | null> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("prendas")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToPrenda(data) : null;
  }
  return getStore().prendas.find((p) => p.id === id) ?? null;
}

/** Prendas disponibles para asignar a un nuevo empeño (en avalúo o desempeñadas). */
export async function listarPrendasDisponibles(): Promise<Prenda[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("prendas")
      .select("*")
      .in("estado", ["en_avaluo", "desempenada"])
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToPrenda);
  }
  return getStore().prendas.filter(
    (p) => p.estado === "en_avaluo" || p.estado === "desempenada"
  );
}

export async function listarEmpenos(): Promise<EmpenoConDetalle[]> {
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data, error } = await sb
      .from("empenos")
      .select("*, cliente:clientes(*), prenda:prendas(*)")
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data ?? [])
      .map((r) => {
        if (!r.cliente || !r.prenda) return null;
        return {
          ...rowToEmpeno(r),
          cliente: rowToCliente(r.cliente),
          prenda: rowToPrenda(r.prenda),
        } as EmpenoConDetalle;
      })
      .filter((e): e is EmpenoConDetalle => e !== null);
  }
  const { empenos, clientes, prendas } = getStore();
  return empenos
    .slice()
    .sort((a, b) => b.creadoEn.localeCompare(a.creadoEn))
    .map((e) => enriquecer(e, clientes, prendas))
    .filter((e): e is EmpenoConDetalle => e !== null);
}

export async function obtenerEmpeno(id: string): Promise<EmpenoConDetalle | null> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("empenos")
      .select("*, cliente:clientes(*), prenda:prendas(*)")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (!data || !data.cliente || !data.prenda) return null;
    return {
      ...rowToEmpeno(data),
      cliente: rowToCliente(data.cliente),
      prenda: rowToPrenda(data.prenda),
    };
  }
  const { empenos, clientes, prendas } = getStore();
  const e = empenos.find((x) => x.id === id);
  if (!e) return null;
  return enriquecer(e, clientes, prendas);
}

function enriquecer(
  e: Empeno,
  clientes: Cliente[],
  prendas: Prenda[]
): EmpenoConDetalle | null {
  const cliente = clientes.find((c) => c.id === e.clienteId);
  const prenda = prendas.find((p) => p.id === e.prendaId);
  if (!cliente || !prenda) return null;
  return { ...e, cliente, prenda };
}

export async function listarMovimientos(): Promise<MovimientoCaja[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("movimientos_caja")
      .select("*")
      .order("fecha", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToMovimiento);
  }
  return getStore().movimientos.slice().sort((a, b) => b.fecha.localeCompare(a.fecha));
}

export async function obtenerMovimiento(id: string): Promise<MovimientoCaja | null> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("movimientos_caja")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data ? rowToMovimiento(data) : null;
  }
  return getStore().movimientos.find((m) => m.id === id) ?? null;
}

export async function movimientosDelDia(fechaISO: string): Promise<MovimientoCaja[]> {
  const todos = await listarMovimientos();
  return todos.filter((m) => m.fecha.slice(0, 10) === fechaISO);
}

/** Prendas a la venta (vencidas enviadas a remate). */
export async function listarPrendasEnVenta(): Promise<Prenda[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("prendas")
      .select("*")
      .eq("estado", "en_venta")
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToPrenda);
  }
  return getStore().prendas.filter((p) => p.estado === "en_venta");
}

export async function listarVentas(): Promise<Venta[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("ventas")
      .select("*")
      .order("fecha", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToVenta);
  }
  return getStore().ventas.slice().sort((a, b) => b.fecha.localeCompare(a.fecha));
}

export async function listarCompras(): Promise<Compra[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("compras")
      .select("*")
      .order("fecha", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToCompra);
  }
  return getStore().compras.slice().sort((a, b) => b.fecha.localeCompare(a.fecha));
}

export async function listarApartados(): Promise<Apartado[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("apartados")
      .select("*")
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToApartado);
  }
  return getStore().apartados.slice().sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
}

export async function listarUsuarios(): Promise<Usuario[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("usuarios")
      .select("id, nombre, email, rol, activo, creado_en")
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToUsuario);
  }
  return [];
}

export async function obtenerPago(id: string): Promise<Pago | null> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase().from("pagos").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data ? rowToPago(data) : null;
  }
  return getStore().pagos.find((p) => p.id === id) ?? null;
}

export async function listarPagosCliente(clienteId: string): Promise<Pago[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("pagos")
      .select("*")
      .eq("cliente_id", clienteId)
      .order("fecha", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToPago);
  }
  return getStore().pagos.filter((p) => p.clienteId === clienteId).sort((a, b) => b.fecha.localeCompare(a.fecha));
}

export async function listarPagosEmpeno(empenoId: string): Promise<Pago[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("pagos")
      .select("*")
      .eq("empeno_id", empenoId)
      .order("fecha", { ascending: true });
    if (error) throw error;
    return (data ?? []).map(rowToPago);
  }
  return getStore().pagos.filter((p) => p.empenoId === empenoId).sort((a, b) => a.fecha.localeCompare(b.fecha));
}

export async function listarPagos(): Promise<Pago[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase().from("pagos").select("*").order("fecha", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToPago);
  }
  return getStore().pagos.slice().sort((a, b) => b.fecha.localeCompare(a.fecha));
}

export async function contarRefrendos(empenoId: string): Promise<number> {
  if (supabaseConfigured) {
    const { count } = await getServerSupabase()
      .from("pagos")
      .select("id", { count: "exact", head: true })
      .eq("empeno_id", empenoId)
      .eq("tipo", "refrendo");
    return count ?? 0;
  }
  return getStore().pagos.filter((p) => p.empenoId === empenoId && p.tipo === "refrendo").length;
}

export async function listarCortes(): Promise<CorteCaja[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("cortes_caja")
      .select("*")
      .order("creado_en", { ascending: false })
      .limit(60);
    if (error) throw error;
    return (data ?? []).map(rowToCorte);
  }
  return getStore().cortes.slice().sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
}

export async function listarCotizaciones(): Promise<import("@/lib/types").Cotizacion[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("cotizaciones")
      .select("*")
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToCotizacion);
  }
  return getStore().cotizaciones.slice().sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
}

export async function obtenerCotizacion(id: string): Promise<import("@/lib/types").Cotizacion | null> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase().from("cotizaciones").select("*").eq("id", id).maybeSingle();
    if (error) throw error;
    return data ? rowToCotizacion(data) : null;
  }
  return getStore().cotizaciones.find((c) => c.id === id) ?? null;
}

export async function listarAutorizaciones(): Promise<import("@/lib/types").Autorizacion[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("autorizaciones")
      .select("*")
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToAutorizacion);
  }
  return getStore().autorizaciones.slice().sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
}

export async function listarCitasGps(): Promise<import("@/lib/types").CitaGps[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("citas_gps")
      .select("*")
      .order("fecha", { ascending: true })
      .order("hora", { ascending: true });
    if (error) throw error;
    return (data ?? []).map(rowToCitaGps);
  }
  return getStore().citasGps.slice().sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
}

export async function listarChecklistsVehiculares(): Promise<import("@/lib/types").ChecklistVehicular[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("checklists_vehiculares")
      .select("*")
      .order("fecha", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToChecklistVehicular);
  }
  return getStore().checklistsVehiculares.slice().sort((a, b) => b.fecha.localeCompare(a.fecha));
}

export async function listarEncuestas(): Promise<import("@/lib/types").Encuesta[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("encuestas")
      .select("*")
      .order("creado_en", { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToEncuesta);
  }
  return getStore().encuestas.slice().sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
}

export async function listarProductosInteres(soloActivos = false): Promise<import("@/lib/types").ProductoInteres[]> {
  if (supabaseConfigured) {
    let q = getServerSupabase().from("productos_interes").select("*").order("orden", { ascending: true });
    if (soloActivos) q = q.eq("activo", true);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []).map(rowToProductoInteres);
  }
  const items = getStore().productosInteres.slice().sort((a, b) => a.orden - b.orden);
  return soloActivos ? items.filter((p) => p.activo) : items;
}

export async function listarBitacora(limite = 200): Promise<Bitacora[]> {
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("bitacora")
      .select("*")
      .order("fecha", { ascending: false })
      .limit(limite);
    if (error) throw error;
    return (data ?? []).map(rowToBitacora);
  }
  return getStore().bitacora.slice(0, limite);
}

/**
 * Ajustes editables (Dirección, % de préstamo, días festivos). Se guardan en
 * la tabla `ajustes` (clave → valor jsonb; ver supabase/ajustes.sql). Si la
 * tabla aún no existe o falta una clave, se usan los valores por defecto para
 * que el sistema siga funcionando.
 */
export async function obtenerAjustes(): Promise<Ajustes> {
  if (!supabaseConfigured) {
    const a = getStore().ajustes;
    return structuredClone({ ...AJUSTES_DEFAULT, ...a });
  }

  const { data, error } = await getServerSupabase().from("ajustes").select("clave, valor");
  if (error) {
    console.warn("[ajustes] no se pudo leer la tabla `ajustes`, usando valores por defecto:", error.message);
    return structuredClone(AJUSTES_DEFAULT);
  }
  const porClave = new Map((data ?? []).map((r: { clave: string; valor: unknown }) => [r.clave, r.valor]));
  const direccion = porClave.get("direccion") as Partial<typeof AJUSTES_DEFAULT.direccion> | undefined;
  const prestamo = porClave.get("prestamo") as Partial<typeof AJUSTES_DEFAULT.prestamo> | undefined;
  const festivos = porClave.get("festivos");
  const desempeno = porClave.get("desempeno") as Partial<typeof AJUSTES_DEFAULT.desempeno> | undefined;
  const horario = porClave.get("horario") as Partial<typeof AJUSTES_DEFAULT.horario> | undefined;
  const folios = porClave.get("folios") as Partial<typeof AJUSTES_DEFAULT.folios> | undefined;
  const tienda = porClave.get("tienda") as Partial<typeof AJUSTES_DEFAULT.tienda> | undefined;
  const noRecomendados = porClave.get("noRecomendados") as typeof AJUSTES_DEFAULT.noRecomendados | undefined;
  const H = AJUSTES_DEFAULT.horario;
  return {
    folios: { ...AJUSTES_DEFAULT.folios, ...(folios ?? {}) },
    tienda: { articulos: { ...(tienda?.articulos ?? {}) } },
    noRecomendados: { ...(noRecomendados ?? {}) },
    horario: {
      lunesViernes: { ...H.lunesViernes, ...(horario?.lunesViernes ?? {}) },
      sabado: { ...H.sabado, ...(horario?.sabado ?? {}) },
      domingo: { ...H.domingo, ...(horario?.domingo ?? {}) },
    },
    desempeno: { ...AJUSTES_DEFAULT.desempeno, ...(desempeno ?? {}) },
    direccion: { ...AJUSTES_DEFAULT.direccion, ...(direccion ?? {}) },
    prestamo: { ...AJUSTES_DEFAULT.prestamo, ...(prestamo ?? {}) },
    festivos: Array.isArray(festivos)
      ? (festivos as DiaFestivo[]).slice().sort((a, b) => a.fecha.localeCompare(b.fecha))
      : [],
  };
}

/** Solo las fechas festivas (YYYY-MM-DD), para el cálculo de días de retraso. */
export async function obtenerFestivos(): Promise<string[]> {
  return (await obtenerAjustes()).festivos.map((f) => f.fecha);
}

/** Festivos + modo de cobro al desempeñar: todo lo que usa calcularLiquidacion. */
export async function obtenerReglasCalculo(): Promise<import("@/lib/ajustesBase").ReglasCalculo> {
  const a = await obtenerAjustes();
  return { festivos: a.festivos.map((f) => f.fecha), desempeno: a.desempeno };
}

/** Revisiones semanales de vehículos (tabla `checklists_semanales`; vacía si aún no existe). */
export async function listarChecklistsSemanales(prendaId?: string): Promise<import("@/lib/types").ChecklistSemanal[]> {
  if (!supabaseConfigured) {
    const todos = getStore().checklistsSemanales;
    return (prendaId ? todos.filter((c) => c.prendaId === prendaId) : todos).slice().sort((a, b) => b.semana.localeCompare(a.semana));
  }
  let q = getServerSupabase().from("checklists_semanales").select("*").order("semana", { ascending: false }).limit(500);
  if (prendaId) q = q.eq("prenda_id", prendaId);
  const { data, error } = await q;
  if (error) {
    console.warn("[checklists_semanales] no se pudo leer (¿falta correr supabase/ajustes.sql?):", error.message);
    return [];
  }
  return (data ?? []).map((r: Record<string, unknown>) => ({
    id: String(r.id),
    prendaId: String(r.prenda_id),
    semana: String(r.semana),
    responsable: String(r.responsable ?? ""),
    archivos: (r.archivos as string[]) ?? [],
    observaciones: (r.observaciones as string | null) ?? null,
    creadoEn: String(r.creado_en),
  }));
}
