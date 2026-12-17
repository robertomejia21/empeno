"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type {
  Cliente,
  Prenda,
  Empeno,
  TipoIdentificacion,
  CategoriaPrenda,
  PeriodoInteres,
  TipoMovimiento,
  EmpenoGuiadoPayload,
  Venta,
  MetodoPago,
  Compra,
  Apartado,
  CorteCaja,
  Resguardo,
  Cotizacion,
  CotizacionInput,
  EstadoCotizacion,
  Autorizacion,
  AutorizacionInput,
  CitaGps,
  CitaGpsInput,
  EstadoCitaGps,
  EncuestaInput,
  RolUsuario,
  FilaChecklistVehiculo,
} from "@/lib/types";
import { getStore, nuevoId, siguienteFolio } from "@/lib/db/store";
import { calcularVencimiento, calcularLiquidacion, requiereAutorizacionTasa, prestamoSugeridoPorRegla, TASA_MINIMA_LIBRE, IVA_FIJO, tasaEfectiva, diasGraciaSugeridos, cargosPeriodo, moratoriosSugeridos } from "@/lib/interes";
import { infoAbonosRefrendo } from "@/lib/abonosServer";
import { supabaseConfigured, getServerSupabase, getAuthSupabase } from "@/lib/supabase/server";
import { verifyPassword } from "@/lib/password";
import { puedeAcceder } from "@/lib/auth";
import { bitacoraAuto } from "@/lib/bitacora";
import { listarPagos, listarPrendas, listarPagosEmpeno } from "@/lib/db/repo";
import { abonosRefrendoPendiente, aplicarAbono, pendientePorConcepto, protegidoHasta } from "@/lib/abonos";
import { calcularReporteSemanal, textoReporte } from "@/lib/reporteSemanal";
import { rowToApartado } from "@/lib/supabase/map";
import { obtenerEmpeno, obtenerPrenda, obtenerCliente, listarEmpenos, listarMovimientos, listarVentas, contarRefrendos, listarCitasGps, obtenerCotizacion, obtenerAjustes, obtenerReglasCalculo } from "@/lib/db/repo";
import type { Ajustes, ClaveAjuste, DiaFestivo, ArticuloTienda } from "@/lib/ajustesBase";
import { formatoFolioEmpeno, numeroDeFolio } from "@/lib/ajustesBase";
import { festivosMexicoConNombre } from "@/lib/diasInhabiles";
import { enviarWhatsApp, enviarWhatsAppMedia } from "@/lib/whatsapp";
import { formatearNumeroMX, telefonoParaGuardar } from "@/lib/telefono";
import { actividadPorCategoria, evaluarOperacionPLD } from "@/lib/compliance";
import { limitadoPorIP } from "@/lib/rateLimit";
import { SUCURSAL, APP_URL, BODEGA_RESGUARDO } from "@/lib/negocio";
import { formatMXN, formatFecha, hoyISO } from "@/lib/format";
import { getUsuarioActual } from "@/lib/session";
import { RESGUARDO_VACIO, resumenResguardo } from "@/lib/resguardo";
import { CAMPOS_VEHICULO_VACIOS } from "@/lib/prenda";
import { extraerDatosINE, extraerDatosVehiculo, type ResultadoINE, type ResultadoVehiculo } from "@/lib/gemini";

function dividirDataUrl(dataUrl: string): { mime: string; base64: string } | null {
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  return m ? { mime: m[1], base64: m[2] } : null;
}

/** En modo demo (invitado) las operaciones de escritura no surten efecto. */
async function esInvitado(): Promise<boolean> {
  return (await getUsuarioActual())?.rol === "invitado";
}

/** Tope de descuento sin autorización adicional (% del subtotal). */
const DESCUENTO_TOPE_LIBRE = 20;
/** Tope absoluto de descuento, incluso con autorización de gerencia. */
const DESCUENTO_TOPE_GERENCIA = 50;
/** Tope de descuento en venta de artículos sin autorización de gerencia (% del avalúo). */
const DESCUENTO_TOPE_VENTA = 40;

/**
 * Valida el % de descuento contra el subtotal: hasta 20% cualquier rol,
 * hasta 50% solo Dirección General o Gerente; más de 50% nunca se permite.
 */
function validarDescuento(descuento: number, subtotal: number, rol: RolUsuario | undefined): void {
  if (descuento <= 0 || subtotal <= 0) return;
  const pct = (descuento / subtotal) * 100;
  if (pct > DESCUENTO_TOPE_GERENCIA) {
    throw new Error(`El descuento no puede superar el ${DESCUENTO_TOPE_GERENCIA}% del subtotal.`);
  }
  if (pct > DESCUENTO_TOPE_LIBRE && rol !== "admin" && rol !== "gerente") {
    throw new Error(`Descuentos de más del ${DESCUENTO_TOPE_LIBRE}% requieren autorización de Gerencia o Dirección General.`);
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Ley antilavado: ninguna entrada/salida de caja debe superar $999,999. */
const TOPE_AML = 999999;
function dividirMontoAML(total: number): number[] {
  if (total <= TOPE_AML) return [round2(total)];
  const partes: number[] = [];
  let resto = round2(total);
  while (resto > 0.009) {
    const parte = Math.min(resto, TOPE_AML);
    partes.push(round2(parte));
    resto = round2(resto - parte);
  }
  return partes;
}

function s(form: FormData, key: string): string {
  return (form.get(key) as string | null)?.trim() ?? "";
}
function sn(form: FormData, key: string): string | null {
  const v = s(form, key);
  return v === "" ? null : v;
}
function num(form: FormData, key: string): number {
  const v = parseFloat(s(form, key).replace(/,/g, ""));
  return Number.isFinite(v) ? v : 0;
}

/**
 * Inserta un movimiento de caja, dividido en partes si supera el tope
 * antilavado ($999,999 c/u — LFPIORPI) — antes solo se aplicaba a la salida
 * del préstamo; ahora se usa en cualquier movimiento que pueda ser grande
 * (refrendo, desempeño, venta, compra, abono).
 */
async function registrarMovimientoCaja(datos: {
  tipo: TipoMovimiento;
  monto: number;
  esEntrada: boolean;
  concepto: string;
  empenoId?: string | null;
  referencia?: string | null;
}) {
  const partes = dividirMontoAML(datos.monto);
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    for (let i = 0; i < partes.length; i++) {
      await sb.from("movimientos_caja").insert({
        tipo: datos.tipo,
        monto: partes[i],
        es_entrada: datos.esEntrada,
        concepto: `${datos.concepto}${partes.length > 1 ? ` (parte ${i + 1}/${partes.length})` : ""}`,
        empeno_id: datos.empenoId ?? null,
        referencia: datos.referencia ?? null,
      });
    }
  } else {
    const store = getStore();
    partes.forEach((m, i, arr) =>
      store.movimientos.push({
        id: nuevoId("m"),
        fecha: new Date().toISOString(),
        tipo: datos.tipo,
        monto: m,
        esEntrada: datos.esEntrada,
        concepto: `${datos.concepto}${arr.length > 1 ? ` (parte ${i + 1}/${arr.length})` : ""}`,
        empenoId: datos.empenoId ?? null,
        referencia: datos.referencia ?? null,
        creadoEn: new Date().toISOString(),
      })
    );
  }
}

/**
 * Número del siguiente contrato de empeño: el definido en Configuración
 * (ajuste "folios"), sin chocar nunca con un folio ya usado.
 */
async function siguienteNumeroFolioEmpeno(): Promise<number> {
  const { folios } = await obtenerAjustes();
  let maxUsado = 0;
  if (supabaseConfigured) {
    const { data } = await getServerSupabase().from("empenos").select("folio");
    for (const r of data ?? []) maxUsado = Math.max(maxUsado, numeroDeFolio(String(r.folio ?? "")));
  } else {
    for (const e of getStore().empenos) maxUsado = Math.max(maxUsado, numeroDeFolio(e.folio));
  }
  return Math.max(folios.siguienteEmpeno, maxUsado + 1);
}

/** Tras crear el contrato con el folio `n`, el siguiente será n + 1. */
async function confirmarFolioEmpeno(n: number) {
  await escribirAjuste("folios", { siguienteEmpeno: n + 1 });
}

/** Registra la salida de caja del préstamo (dividida por tope antilavado). */
async function registrarSalidaPrestamo(empenoId: string, folio: string, monto: number) {
  await registrarMovimientoCaja({
    tipo: "prestamo",
    monto,
    esEntrada: false,
    concepto: `Préstamo empeño ${folio}`,
    empenoId,
    referencia: folio,
  });
}

// ----------------- CLIENTES -----------------

export async function crearCliente(form: FormData) {
  if (await esInvitado()) return;
  const datos = {
    nombre: s(form, "nombre"),
    apellido_paterno: s(form, "apellidoPaterno"),
    apellido_materno: s(form, "apellidoMaterno"),
    curp: sn(form, "curp"),
    rfc: sn(form, "rfc"),
    telefono: telefonoParaGuardar(sn(form, "telefono")),
    email: sn(form, "email"),
    tipo_identificacion: s(form, "tipoIdentificacion") || "INE",
    numero_identificacion: s(form, "numeroIdentificacion"),
    direccion: sn(form, "direccion"),
    fecha_nacimiento: sn(form, "fechaNacimiento"),
    foto: sn(form, "fotoCliente"),
    notas: sn(form, "notas"),
  };

  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("clientes").insert(datos);
    if (error) throw error;
  } else {
    const store = getStore();
    const cliente: Cliente = {
      id: nuevoId("c"),
      nombre: datos.nombre,
      apellidoPaterno: datos.apellido_paterno,
      apellidoMaterno: datos.apellido_materno,
      curp: datos.curp,
      rfc: datos.rfc,
      telefono: datos.telefono,
      email: datos.email,
      tipoIdentificacion: datos.tipo_identificacion as TipoIdentificacion,
      numeroIdentificacion: datos.numero_identificacion,
      direccion: datos.direccion,
      fechaNacimiento: datos.fecha_nacimiento,
      foto: datos.foto,
      notas: datos.notas,
      creadoEn: new Date().toISOString(),
    };
    store.clientes.push(cliente);
  }
  revalidatePath("/clientes");
  redirect("/clientes");
}

export async function actualizarCliente(id: string, form: FormData) {
  if (await esInvitado()) return;
  const datos = {
    nombre: s(form, "nombre"),
    apellido_paterno: s(form, "apellidoPaterno"),
    apellido_materno: s(form, "apellidoMaterno"),
    curp: sn(form, "curp"),
    rfc: sn(form, "rfc"),
    telefono: telefonoParaGuardar(sn(form, "telefono")),
    email: sn(form, "email"),
    tipo_identificacion: s(form, "tipoIdentificacion") || "INE",
    numero_identificacion: s(form, "numeroIdentificacion"),
    direccion: sn(form, "direccion"),
    fecha_nacimiento: sn(form, "fechaNacimiento"),
    notas: sn(form, "notas"),
  };
  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("clientes").update(datos).eq("id", id);
    if (error) throw error;
  } else {
    const c = getStore().clientes.find((x) => x.id === id);
    if (c)
      Object.assign(c, {
        nombre: datos.nombre,
        apellidoPaterno: datos.apellido_paterno,
        apellidoMaterno: datos.apellido_materno,
        curp: datos.curp,
        rfc: datos.rfc,
        telefono: datos.telefono,
        email: datos.email,
        tipoIdentificacion: datos.tipo_identificacion as TipoIdentificacion,
        numeroIdentificacion: datos.numero_identificacion,
        direccion: datos.direccion,
        fechaNacimiento: datos.fecha_nacimiento,
        notas: datos.notas,
      });
  }
  await bitacoraAuto("Cliente actualizado", `${datos.nombre} ${datos.apellido_paterno}`.trim(), null);
  revalidatePath("/clientes");
  revalidatePath(`/clientes/${id}`);
  revalidatePath("/cumplimiento");
  redirect(`/clientes/${id}`);
}

/**
 * Etiqueta manual «No recomendado». Lee la lista directo de la tabla (sin caer
 * en valores por defecto) para que un fallo de lectura no borre las demás.
 */
async function cambiarNoRecomendado(clienteId: string, etiqueta: { motivo: string | null } | null) {
  const u = await getUsuarioActual();
  if (!u || u.rol === "invitado") return;
  if (!puedeAcceder(u.rol, "/clientes")) throw new Error("No autorizado.");
  const cliente = await obtenerCliente(clienteId);
  if (!cliente) throw new Error("Cliente no encontrado.");
  let lista: Ajustes["noRecomendados"];
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase().from("ajustes").select("valor").eq("clave", "noRecomendados").maybeSingle();
    if (error) throw error;
    lista = { ...((data?.valor as Ajustes["noRecomendados"]) ?? {}) };
  } else {
    lista = { ...getStore().ajustes.noRecomendados };
  }
  if (etiqueta) lista[clienteId] = { motivo: etiqueta.motivo, por: u.nombre, fecha: new Date().toISOString() };
  else delete lista[clienteId];
  await escribirAjuste("noRecomendados", lista, u.nombre);
  await bitacoraAuto(
    etiqueta ? "Cliente marcado como No recomendado" : "Cliente ya no es No recomendado",
    `${cliente.nombre} ${cliente.apellidoPaterno}${etiqueta?.motivo ? ` · ${etiqueta.motivo}` : ""}`,
    null
  );
  revalidatePath("/clientes/destacados");
  revalidatePath(`/clientes/${clienteId}`);
}

export async function marcarNoRecomendado(form: FormData) {
  await cambiarNoRecomendado(s(form, "clienteId"), { motivo: sn(form, "motivo") });
}

export async function quitarNoRecomendado(clienteId: string) {
  await cambiarNoRecomendado(clienteId, null);
}

// ----------------- INE / FOTO DE CLIENTE (IA) -----------------

/** Lee una INE (imagen dataURL) con IA y devuelve los datos para autollenar. */
export async function analizarINE(dataUrl: string): Promise<ResultadoINE> {
  if (await esInvitado()) {
    return { ok: false, error: "En la demo de sólo lectura no se procesan identificaciones." };
  }
  const p = dividirDataUrl(dataUrl);
  if (!p) return { ok: false, error: "El archivo no es una imagen válida." };
  return extraerDatosINE(p.base64, p.mime);
}

/** Lee un documento del vehículo (tarjeta de circulación/factura) y autollena. */
export async function analizarVehiculo(dataUrl: string): Promise<ResultadoVehiculo> {
  if (await esInvitado()) {
    return { ok: false, error: "En la demo de sólo lectura no se procesan documentos." };
  }
  const p = dividirDataUrl(dataUrl);
  if (!p) return { ok: false, error: "El archivo no es una imagen válida." };
  return extraerDatosVehiculo(p.base64, p.mime);
}

/** Sube una foto o documento del bien (empeño) al Storage y devuelve su URL. */
export async function subirArchivoPrenda(dataUrl: string): Promise<string | null> {
  if (await esInvitado()) return null;
  const p = dividirDataUrl(dataUrl);
  if (!p || !supabaseConfigured) return null;
  const sb = getServerSupabase();
  const ext = (p.mime.split("/")[1] || "jpg").replace("jpeg", "jpg");
  const path = `empenos/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await sb.storage
    .from("prendas")
    .upload(path, Buffer.from(p.base64, "base64"), { contentType: p.mime, upsert: false });
  if (error) return null;
  return sb.storage.from("prendas").getPublicUrl(path).data.publicUrl;
}

/** Sube una foto del auto lavado, la guarda en la prenda y la envía al cliente por WhatsApp. */
export async function subirYEnviarFotoLavado(empenoId: string, dataUrl: string): Promise<{ ok: boolean }> {
  if (await esInvitado()) return { ok: false };
  const url = await subirArchivoPrenda(dataUrl);
  if (!url) return { ok: false };
  const e = await obtenerEmpeno(empenoId);
  if (!e) return { ok: false };
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data } = await sb.from("prendas").select("fotos").eq("id", e.prendaId).single();
    const fotos = [...(((data?.fotos as string[]) ?? [])), url];
    await sb.from("prendas").update({ fotos }).eq("id", e.prendaId);
  } else {
    const p = getStore().prendas.find((x) => x.id === e.prendaId);
    if (p) p.fotos = [...p.fotos, url];
  }
  const r = await enviarWhatsAppMedia(
    e.cliente.telefono,
    url,
    `Hola ${e.cliente.nombre}, foto de tu vehículo (${e.prenda.marca ?? "auto"}) en resguardo — contrato ${e.folio}.`
  );
  await bitacoraAuto("Foto del auto lavado enviada al cliente", null, e.folio);
  revalidatePath(`/empenos/${empenoId}`);
  return { ok: r.ok };
}

/** Sube la foto del cliente al Storage y devuelve su URL pública. */
export async function subirFotoCliente(dataUrl: string): Promise<string | null> {
  if (await esInvitado()) return null;
  const p = dividirDataUrl(dataUrl);
  if (!p || !supabaseConfigured) return null;
  const sb = getServerSupabase();
  const ext = p.mime.split("/")[1] || "jpg";
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await sb.storage
    .from("clientes")
    .upload(path, Buffer.from(p.base64, "base64"), { contentType: p.mime, upsert: false });
  if (error) return null;
  return sb.storage.from("clientes").getPublicUrl(path).data.publicUrl;
}

// ----------------- PRENDAS / AVALÚOS -----------------

export async function crearPrenda(form: FormData) {
  if (await esInvitado()) return;
  const valorAvaluo = num(form, "valorAvaluo");
  const sugerido = form.get("montoPrestamoSugerido")
    ? num(form, "montoPrestamoSugerido")
    : prestamoSugeridoPorRegla(valorAvaluo, (await obtenerAjustes()).prestamo).monto;
  const datos = {
    categoria: s(form, "categoria") || "Otro",
    descripcion: s(form, "descripcion"),
    marca: sn(form, "marca"),
    submarca: sn(form, "submarca"),
    modelo: sn(form, "modelo"),
    color: sn(form, "color"),
    serie: sn(form, "serie"),
    placas: sn(form, "placas"),
    metal: sn(form, "metal"),
    kilataje: sn(form, "kilataje"),
    gramos: form.get("gramos") ? num(form, "gramos") : null,
    valor_avaluo: valorAvaluo,
    monto_prestamo_sugerido: sugerido,
    estado: "en_avaluo",
    ubicacion_resguardo: sn(form, "ubicacionResguardo"),
    seguro: form.get("seguro") ? num(form, "seguro") : null,
    gps: sn(form, "gps"),
    garantia: sn(form, "garantia"),
    verificado: form.get("verificado") === "on",
    repuve_folio: sn(form, "repuveFolio"),
    modalidad: sn(form, "modalidad") as "gps" | "resguardo" | null,
    gps_mensual: form.get("gpsMensual") ? num(form, "gpsMensual") : null,
    gps_ubicacion: sn(form, "gpsUbicacion"),
    // No hay columna para "monto solicitado" — se antepone a las notas para
    // no perder el dato y poder comparar contra el avalúo a simple vista.
    notas: (() => {
      const solicitado = form.get("montoSolicitado") ? num(form, "montoSolicitado") : 0;
      const nota = sn(form, "notas");
      if (solicitado <= 0) return nota;
      const linea = `Monto solicitado por el cliente: ${solicitado.toLocaleString("es-MX", { style: "currency", currency: "MXN" })}`;
      return nota ? `${linea}\n${nota}` : linea;
    })(),
  };

  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("prendas").insert(datos);
    if (error) throw error;
  } else {
    const store = getStore();
    const prenda: Prenda = {
      id: nuevoId("p"),
      folio: siguienteFolio(store.prendas, "PR"),
      categoria: datos.categoria as CategoriaPrenda,
      descripcion: datos.descripcion,
      marca: datos.marca,
      submarca: datos.submarca,
      modelo: datos.modelo,
      color: datos.color,
      serie: datos.serie,
      placas: datos.placas,
      metal: datos.metal,
      kilataje: datos.kilataje,
      gramos: datos.gramos,
      valorAvaluo,
      montoPrestamoSugerido: sugerido,
      estado: "en_avaluo",
      fotos: [],
      ubicacionResguardo: datos.ubicacion_resguardo,
      resguardo: RESGUARDO_VACIO,
      ...CAMPOS_VEHICULO_VACIOS,
      seguro: datos.seguro,
      gps: datos.gps,
      garantia: datos.garantia,
      verificado: datos.verificado,
      repuveFolio: datos.repuve_folio,
      modalidad: datos.modalidad,
      gpsMensual: datos.gps_mensual,
      gpsUbicacion: datos.gps_ubicacion,
      notas: datos.notas,
      creadoEn: new Date().toISOString(),
    };
    store.prendas.push(prenda);
  }
  revalidatePath("/prendas");
  redirect("/prendas");
}

// ----------------- EMPEÑOS -----------------

export async function crearEmpeno(form: FormData) {
  if (await esInvitado()) return;
  const fechaInicio = s(form, "fechaInicio") || hoyISO();
  const periodo = (s(form, "periodo") || "mensual") as PeriodoInteres;
  const plazoPeriodos = Math.max(1, Math.round(num(form, "plazoPeriodos")) || 1);
  const montoPrestado = num(form, "montoPrestado");
  const prendaId = s(form, "prendaId");
  const clienteId = s(form, "clienteId");
  const tasaInteres = num(form, "tasaInteres");
  // El formulario manda interés y almacenaje por separado (automóvil 5% + 5%,
  // artículo 10% + 10%, más IVA). Si alguna vía vieja no manda almacenaje,
  // se usa el mismo % que el interés.
  const prendaEmp = await obtenerPrenda(prendaId);
  const prendaCat = prendaEmp?.categoria;
  // Candado de servidor: un vehículo no puede entrar a un empeño sin haber
  // pasado la verificación REPUVE/robo — antes solo lo bloqueaba la UI del
  // asistente, y esta vía (alta rápida + /empenos/nuevo) no lo exigía.
  if (prendaCat === "Vehículos" && !prendaEmp?.verificado) {
    throw new Error("Este vehículo todavía no tiene verificación REPUVE registrada; no se puede empeñar.");
  }
  const almacenajePct = form.get("almacenajePct") !== null ? Math.max(0, num(form, "almacenajePct")) : tasaInteres;
  // IVA fijo de la sucursal — no se toma del formulario, no es negociable.
  const ivaPct = IVA_FIJO;
  const metodoPago = (s(form, "metodoPago") || "efectivo") as MetodoPago;
  const comisionista = sn(form, "comisionista");
  const centroCosto = sn(form, "centroCosto");
  const realSucursal = form.get("realSucursal") ? num(form, "realSucursal") : null;
  const diasGracia = form.get("diasGracia") ? Math.round(num(form, "diasGracia")) : diasGraciaSugeridos(prendaCat === "Vehículos");
  const fechaVencimiento = calcularVencimiento(fechaInicio, periodo, plazoPeriodos);
  const especial = requiereAutorizacionTasa(tasaInteres, almacenajePct, ivaPct);
  const tasaTotal = tasaEfectiva(tasaInteres, almacenajePct, ivaPct);
  const estadoInicial = especial ? "borrador" : "activo";

  let empenoId: string;

  const numFolio = await siguienteNumeroFolioEmpeno();
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data, error } = await sb
      .from("empenos")
      .insert({
        folio: formatoFolioEmpeno(numFolio),
        cliente_id: clienteId,
        prenda_id: prendaId,
        monto_prestado: montoPrestado,
        tasa_interes: tasaInteres,
        almacenaje_pct: almacenajePct,
        iva_pct: ivaPct,
        metodo_pago: metodoPago,
        comisionista,
        centro_costo: centroCosto,
        real_sucursal: realSucursal,
        periodo,
        plazo_periodos: plazoPeriodos,
        fecha_inicio: fechaInicio,
        fecha_vencimiento: fechaVencimiento,
        dias_gracia: diasGracia,
        estado: estadoInicial,
        notas: sn(form, "notas"),
      })
      .select("id, folio")
      .single();
    if (error) throw error;
    empenoId = data.id;
    await confirmarFolioEmpeno(numFolio);
    await sb.from("prendas").update({ estado: "empenada" }).eq("id", prendaId);
    if (!especial) {
      await registrarSalidaPrestamo(empenoId, data.folio, montoPrestado);
    } else {
      await solicitarAutorizacion({ tipo: "interes_especial", clienteNombre: null, bien: null, monto: montoPrestado, tasaSolicitada: tasaTotal, tasaEstandar: TASA_MINIMA_LIBRE, motivo: `Empeño ${data.folio} en borrador por tasa especial`, referencia: data.folio, empenoId });
    }
  } else {
    const store = getStore();
    const empeno: Empeno = {
      id: nuevoId("e"),
      folio: formatoFolioEmpeno(numFolio),
      clienteId,
      prendaId,
      montoPrestado,
      tasaInteres,
      almacenajePct,
      ivaPct,
      metodoPago,
      abonoCapital: 0,
      comisionista,
      centroCosto,
      realSucursal,
      periodo,
      plazoPeriodos,
      fechaInicio,
      fechaVencimiento,
      diasGracia,
      estado: estadoInicial,
      notas: sn(form, "notas"),
      firmaCliente: null,
      firmaFecha: null,
      creadoEn: new Date().toISOString(),
    };
    store.empenos.push(empeno);
    await confirmarFolioEmpeno(numFolio);
    const prenda = store.prendas.find((p) => p.id === prendaId);
    if (prenda) prenda.estado = "empenada";
    if (!especial) {
      await registrarSalidaPrestamo(empeno.id, empeno.folio, montoPrestado);
    } else {
      await solicitarAutorizacion({ tipo: "interes_especial", clienteNombre: null, bien: null, monto: montoPrestado, tasaSolicitada: tasaTotal, tasaEstandar: TASA_MINIMA_LIBRE, motivo: `Empeño ${empeno.folio} en borrador por tasa especial`, referencia: empeno.folio, empenoId: empeno.id });
    }
    empenoId = empeno.id;
  }

  await bitacoraAuto("Empeño creado", `Préstamo ${montoPrestado} MXN`, null);
  revalidatePath("/empenos");
  revalidatePath("/caja");
  redirect(`/empenos/${empenoId}`);
}

/**
 * Refrendo: el cliente paga intereses/almacenaje/IVA (+ moratorios, abono a
 * capital, descuento), se renueva el periodo y se genera el recibo digital.
 *
 * Con modo=abono (pago parcial): lo entregado se registra como ABONO al
 * refrendo pendiente — no renueva el periodo, pero protege la prenda de
 * remate hasta el siguiente vencimiento. Cuando lo abonado cubre el refrendo,
 * se registra como refrendo completo (descontando los abonos previos).
 */
export async function refrendarEmpeno(id: string, form?: FormData) {
  if (await esInvitado()) return;
  const e = await obtenerEmpeno(id);
  if (!e) return;

  // Desglose de un periodo
  const { interes: interesP, almacenaje: almacenajeP, iva: ivaP } = cargosPeriodo(e);
  // Moratorios: los calcula el sistema según el atraso; no se aceptan del formulario.
  const calcRef = calcularLiquidacion(e, undefined, await obtenerReglasCalculo());
  const moratorios = moratoriosSugeridos(e, calcRef.diasMoratorios);

  const g = (k: string) => {
    const v = parseFloat(((form?.get(k) as string) ?? "").replace(/,/g, ""));
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  const metodoPago = ((form?.get("metodoPago") as string) || e.metodoPago || "efectivo") as MetodoPago;
  const u = await getUsuarioActual();
  const recibido = g("recibido");

  // Abonos previos al refrendo en curso y lo que falta de cada concepto.
  const pend = abonosRefrendoPendiente(await listarPagosEmpeno(id));
  const porConcepto = pendientePorConcepto(
    { moratorios, intereses: interesP, almacenaje: almacenajeP, iva: ivaP },
    pend.abonos
  );
  const saldoRefrendo = round2(porConcepto.moratorios + porConcepto.intereses + porConcepto.almacenaje + porConcepto.iva);

  if (form?.get("modo") === "abono") {
    const montoAbono = round2(g("montoAbono"));
    if (montoAbono <= 0) throw new Error("Indica el monto del abono.");
    if (montoAbono < saldoRefrendo) {
      const aplicado = aplicarAbono(montoAbono, porConcepto);
      const efectivoA = metodoPago === "efectivo" ? montoAbono : 0;
      const cambioA = metodoPago === "efectivo" && recibido > montoAbono ? round2(recibido - montoAbono) : 0;
      const abonoBase = {
        empeno_id: id,
        cliente_id: e.clienteId,
        refrendo_no: pend.refrendoNo,
        tipo: "abono",
        abono_capital: 0,
        intereses: aplicado.intereses,
        almacenaje: aplicado.almacenaje,
        gastos_admin: 0,
        moratorios: aplicado.moratorios,
        iva: aplicado.iva,
        descuento: 0,
        subtotal: saldoRefrendo, // saldo del refrendo ANTES de este abono
        total: montoAbono,
        efectivo: efectivoA,
        tarjeta: metodoPago === "tarjeta" ? montoAbono : 0,
        transferencia: metodoPago === "transferencia" || metodoPago === "cheque" ? montoAbono : 0,
        cambio: cambioA,
        metodo_pago: metodoPago,
        usuario_nombre: u?.nombre ?? null,
      };
      let abonoId = "";
      if (supabaseConfigured) {
        const { data: pago, error } = await getServerSupabase().from("pagos").insert(abonoBase).select("id").single();
        if (error) throw error;
        abonoId = pago.id;
      } else {
        const store = getStore();
        abonoId = nuevoId("pg");
        store.pagos.unshift({
          id: abonoId, reciboNo: 2554 + store.pagos.length, refrendoNo: pend.refrendoNo, empenoId: id, clienteId: e.clienteId,
          tipo: "abono", abonoCapital: 0, intereses: aplicado.intereses, almacenaje: aplicado.almacenaje, gastosAdmin: 0,
          moratorios: aplicado.moratorios, rentaGps: 0, rentaSeguro: 0, gastosVenta: 0, pension: 0, iva: aplicado.iva, descuento: 0,
          subtotal: saldoRefrendo, total: montoAbono, efectivo: abonoBase.efectivo, tarjeta: abonoBase.tarjeta,
          transferencia: abonoBase.transferencia, cambio: cambioA, metodoPago,
          usuarioNombre: u?.nombre ?? null, fecha: new Date().toISOString(), creadoEn: new Date().toISOString(),
        });
      }
      await registrarMovimientoCaja({
        tipo: "abono", monto: montoAbono, esEntrada: true,
        concepto: `Abono parcial al refrendo ${e.folio} (saldo ${formatMXN(saldoRefrendo - montoAbono)})`, empenoId: id, referencia: e.folio,
      });
      await bitacoraAuto("Abono parcial al refrendo", `${montoAbono} MXN · saldo ${round2(saldoRefrendo - montoAbono)} MXN`, e.folio);
      revalidatePath(`/empenos/${id}`);
      revalidatePath("/empenos");
      revalidatePath("/caja");
      revalidatePath("/remates");
      if (e.clienteId) revalidatePath(`/clientes/${e.clienteId}`);
      redirect(`/api/recibo-pago/${abonoId}`);
    }
    // El abono alcanza para cubrir el refrendo: se registra como refrendo completo.
  }

  const capitalPendiente = Math.max(0, e.montoPrestado - e.abonoCapital);
  const abonoCapital = Math.min(Math.max(0, g("abonoCapital")), capitalPendiente);
  const descuento = g("descuento");
  const gastosAdmin = g("gastosAdmin");

  // El subtotal muestra el refrendo íntegro; los abonos previos se restan en el total.
  const subtotal = round2(interesP + almacenajeP + gastosAdmin + moratorios + ivaP);
  validarDescuento(descuento, subtotal, u?.rol);
  const total = round2(Math.max(0, saldoRefrendo + gastosAdmin + abonoCapital - descuento));
  if (metodoPago === "efectivo" && recibido > 0 && recibido < total && form?.get("modo") !== "abono") {
    throw new Error(
      `El efectivo recibido (${formatMXN(recibido)}) no cubre el refrendo (${formatMXN(total)}). Regístralo como abono parcial.`
    );
  }
  const efectivo = metodoPago === "efectivo" ? (recibido > 0 ? Math.min(recibido, total) : total) : 0;
  const tarjeta = metodoPago === "tarjeta" ? total : 0;
  const transferencia = metodoPago === "transferencia" || metodoPago === "cheque" ? total : 0;
  const cambio = recibido > total ? round2(recibido - total) : 0;

  const refrendoNo = (await contarRefrendos(id)) + 1;
  const hoy = hoyISO();
  // La fecha de pago queda fija desde el contrato original: el siguiente
  // vencimiento siempre avanza desde el vencimiento ANTERIOR (conserva el
  // día fijo de pago), no desde el día real en que el cliente refrenda. Si
  // el contrato llevaba varios periodos sin refrendar, se avanza periodo a
  // periodo hasta llegar a hoy o más adelante — nunca se queda anclado en
  // el pasado (eso dejaría el contrato "vencido" otra vez de inmediato).
  let nuevoVenc = e.fechaVencimiento;
  do {
    nuevoVenc = calcularVencimiento(nuevoVenc, e.periodo, e.plazoPeriodos);
  } while (nuevoVenc < hoy);

  const pagoBase = {
    empeno_id: id,
    cliente_id: e.clienteId,
    refrendo_no: refrendoNo,
    tipo: "refrendo",
    abono_capital: abonoCapital,
    intereses: interesP,
    almacenaje: almacenajeP,
    gastos_admin: gastosAdmin,
    moratorios,
    iva: ivaP,
    descuento,
    subtotal,
    total,
    efectivo,
    tarjeta,
    transferencia,
    cambio,
    metodo_pago: metodoPago,
    usuario_nombre: u?.nombre ?? null,
  };

  let pagoId = "";
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: pago, error } = await sb.from("pagos").insert(pagoBase).select("id").single();
    if (error) throw error;
    pagoId = pago.id;
    await sb
      .from("empenos")
      .update({
        fecha_inicio: hoy,
        fecha_vencimiento: nuevoVenc,
        estado: "refrendado",
        abono_capital: e.abonoCapital + abonoCapital,
      })
      .eq("id", id);
  } else {
    const store = getStore();
    pagoId = nuevoId("pg");
    const emp = store.empenos.find((x) => x.id === id);
    if (emp) {
      emp.fechaInicio = hoy;
      emp.fechaVencimiento = nuevoVenc;
      emp.estado = "refrendado";
      emp.abonoCapital += abonoCapital;
    }
    store.pagos.unshift({
      id: pagoId, reciboNo: 2554 + store.pagos.length, refrendoNo, empenoId: id, clienteId: e.clienteId,
      tipo: "refrendo", abonoCapital, intereses: interesP, almacenaje: almacenajeP, gastosAdmin,
      moratorios, rentaGps: 0, rentaSeguro: 0, gastosVenta: 0, pension: 0, iva: ivaP, descuento,
      subtotal, total, efectivo, tarjeta, transferencia, cambio, metodoPago,
      usuarioNombre: u?.nombre ?? null, fecha: new Date().toISOString(), creadoEn: new Date().toISOString(),
    });
  }
  await registrarMovimientoCaja({
    tipo: "refrendo", monto: total, esEntrada: true,
    concepto: pend.total > 0
      ? `Refrendo ${e.folio} (recibo · liquida saldo tras abonos por ${formatMXN(pend.total)})`
      : `Refrendo ${e.folio} (recibo)`,
    empenoId: id, referencia: e.folio,
  });
  await bitacoraAuto("Refrendo registrado", `${total} MXN${pend.total > 0 ? ` (abonos previos ${pend.total} MXN)` : ""}`, e.folio);
  revalidatePath(`/empenos/${id}`);
  revalidatePath("/empenos");
  revalidatePath("/caja");
  if (e.clienteId) revalidatePath(`/clientes/${e.clienteId}`);
  redirect(`/api/recibo-pago/${pagoId}`);
}

/** Desempeño: el cliente liquida capital + interés y recupera su prenda. */
export async function desempenarEmpeno(id: string, form?: FormData) {
  if (await esInvitado()) return;
  const e = await obtenerEmpeno(id);
  if (!e) return;

  const calc = calcularLiquidacion(e, undefined, await obtenerReglasCalculo());

  const g = (k: string) => {
    const v = parseFloat(((form?.get(k) as string) ?? "").replace(/,/g, ""));
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  // Moratorios: los calcula el sistema según el atraso; no se aceptan del formulario.
  const moratorios = moratoriosSugeridos(e, calc.diasMoratorios);
  const gastosAdmin = g("gastosAdmin");
  const rentaGps = g("rentaGps");
  const rentaSeguro = g("rentaSeguro");
  const gastosVenta = g("gastosVenta");
  const pension = g("pension");
  const descuento = g("descuento");
  const metodoPago = ((form?.get("metodoPago") as string) || e.metodoPago || "efectivo") as MetodoPago;

  // El ticket muestra el PRÉSTAMO íntegro y resta los ABONOS a capital por separado,
  // igual que el formato en papel. El neto coincide con el capital pendiente.
  const subtotal = round2(
    e.montoPrestado + calc.interesAcumulado + calc.almacenajeAcumulado +
    gastosAdmin + moratorios + rentaGps + rentaSeguro + gastosVenta + pension + calc.ivaAcumulado
  );
  const u = await getUsuarioActual();
  validarDescuento(descuento, subtotal, u?.rol);
  // Lo abonado al refrendo pendiente se descuenta al liquidar.
  const abonosRefrendo = abonosRefrendoPendiente(await listarPagosEmpeno(id)).total;
  const total = Math.max(0, round2(subtotal - e.abonoCapital - abonosRefrendo - descuento));
  const recibido = g("recibido");
  const efectivo = metodoPago === "efectivo" ? (recibido > 0 ? Math.min(recibido, total) : total) : 0;
  const tarjeta = metodoPago === "tarjeta" ? total : 0;
  const transferencia = metodoPago === "transferencia" || metodoPago === "cheque" ? total : 0;
  const cambio = recibido > total ? round2(recibido - total) : 0;

  const pagoBase = {
    empeno_id: id,
    cliente_id: e.clienteId,
    refrendo_no: 0,
    tipo: "desempeno",
    abono_capital: e.abonoCapital,
    intereses: calc.interesAcumulado,
    almacenaje: calc.almacenajeAcumulado,
    gastos_admin: gastosAdmin,
    moratorios,
    renta_gps: rentaGps,
    renta_seguro: rentaSeguro,
    gastos_venta: gastosVenta,
    pension,
    iva: calc.ivaAcumulado,
    descuento,
    subtotal,
    total,
    efectivo,
    tarjeta,
    transferencia,
    cambio,
    metodo_pago: metodoPago,
    usuario_nombre: u?.nombre ?? null,
  };

  let pagoId = "";
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: pago, error } = await sb.from("pagos").insert(pagoBase).select("id").single();
    if (error) throw error;
    pagoId = pago.id;
    await sb.from("empenos").update({ estado: "desempenado" }).eq("id", id);
    await sb.from("prendas").update({ estado: "desempenada" }).eq("id", e.prendaId);
  } else {
    const store = getStore();
    pagoId = nuevoId("pg");
    const emp = store.empenos.find((x) => x.id === id);
    if (emp) emp.estado = "desempenado";
    const prenda = store.prendas.find((p) => p.id === e.prendaId);
    if (prenda) prenda.estado = "desempenada";
    store.pagos.unshift({
      id: pagoId, reciboNo: 2554 + store.pagos.length, refrendoNo: 0, empenoId: id, clienteId: e.clienteId,
      tipo: "desempeno", abonoCapital: e.abonoCapital, intereses: calc.interesAcumulado,
      almacenaje: calc.almacenajeAcumulado, gastosAdmin, moratorios, rentaGps, rentaSeguro,
      gastosVenta, pension, iva: calc.ivaAcumulado, descuento,
      subtotal, total, efectivo, tarjeta, transferencia, cambio, metodoPago,
      usuarioNombre: u?.nombre ?? null, fecha: new Date().toISOString(), creadoEn: new Date().toISOString(),
    });
  }
  await registrarMovimientoCaja({
    tipo: "desempeno", monto: total, esEntrada: true,
    concepto: `Desempeño empeño ${e.folio}`, empenoId: id, referencia: e.folio,
  });
  await bitacoraAuto("Desempeño registrado", `${total} MXN`, e.folio);
  revalidatePath(`/empenos/${id}`);
  revalidatePath("/empenos");
  revalidatePath("/caja");
  if (e.clienteId) revalidatePath(`/clientes/${e.clienteId}`);
  redirect(`/api/recibo-pago/${pagoId}`);
}

/**
 * Cancela un contrato que todavía no tiene movimientos (sin refrendos ni
 * abonos) — para corregir un error de captura. Libera la prenda (vuelve a
 * "en_avaluo") y revierte en caja el préstamo que se había entregado.
 * Si ya tiene pagos registrados, usa desempeño en su lugar.
 */
export async function cancelarEmpeno(id: string) {
  if (await esInvitado()) return;
  const e = await obtenerEmpeno(id);
  if (!e) return;
  if (e.estado !== "borrador" && e.estado !== "activo") {
    throw new Error("Solo se puede cancelar un contrato en borrador o activo.");
  }
  const refrendos = await contarRefrendos(id);
  if (e.abonoCapital > 0 || refrendos > 0) {
    throw new Error("Este contrato ya tiene pagos registrados; no se puede cancelar.");
  }

  if (supabaseConfigured) {
    const sb = getServerSupabase();
    await sb.from("empenos").update({ estado: "cancelado" }).eq("id", id);
    await sb.from("prendas").update({ estado: "en_avaluo" }).eq("id", e.prendaId);
  } else {
    const store = getStore();
    const emp = store.empenos.find((x) => x.id === id);
    if (emp) emp.estado = "cancelado";
    const prenda = store.prendas.find((p) => p.id === e.prendaId);
    if (prenda) prenda.estado = "en_avaluo";
  }
  await registrarMovimientoCaja({
    tipo: "cancelacion", monto: e.montoPrestado, esEntrada: true,
    concepto: `Cancelación empeño ${e.folio}`, empenoId: id, referencia: e.folio,
  });
  await bitacoraAuto("Empeño cancelado", `${e.montoPrestado} MXN revertidos`, e.folio);
  revalidatePath(`/empenos/${id}`);
  revalidatePath("/empenos");
  revalidatePath("/caja");
  if (e.clienteId) revalidatePath(`/clientes/${e.clienteId}`);
  redirect("/empenos");
}

/**
 * Elimina un contrato de forma PERMANENTE de la base de datos (uso exclusivo
 * de Dirección General, para depurar contratos de prueba). Borra también sus
 * pagos y movimientos de caja ligados, y la prenda asociada. No se permite si
 * la prenda ya se vendió a un tercero (eso sí es dinero real, con comprador).
 * Queda registro en bitácora ANTES de borrar, como único rastro de auditoría.
 */
export async function eliminarEmpenoPermanente(id: string) {
  const u = await getUsuarioActual();
  if (!u || u.rol !== "admin") throw new Error("Solo Dirección General puede eliminar contratos.");
  const e = await obtenerEmpeno(id);
  if (!e) return;

  const ventas = await listarVentas();
  if (ventas.some((v) => v.prendaId === e.prendaId)) {
    throw new Error("Esta prenda ya tiene una venta registrada; no se puede eliminar el contrato.");
  }

  await bitacoraAuto(
    "Contrato eliminado permanentemente",
    `${e.folio} · ${e.cliente.nombre} ${e.cliente.apellidoPaterno} · ${e.montoPrestado} MXN · estado previo: ${e.estado} · eliminado por ${u.nombre}`,
    e.folio
  );

  if (supabaseConfigured) {
    const sb = getServerSupabase();
    await sb.from("pagos").delete().eq("empeno_id", id);
    await sb.from("movimientos_caja").delete().eq("empeno_id", id);
    await sb.from("empenos").delete().eq("id", id);
    await sb.from("prendas").delete().eq("id", e.prendaId);
  } else {
    const store = getStore();
    store.pagos = store.pagos.filter((p) => p.empenoId !== id);
    store.movimientos = store.movimientos.filter((m) => m.empenoId !== id);
    store.empenos = store.empenos.filter((x) => x.id !== id);
    store.prendas = store.prendas.filter((p) => p.id !== e.prendaId);
  }
  revalidatePath("/empenos");
  revalidatePath("/prendas");
  revalidatePath("/caja");
  revalidatePath("/reportes");
  if (e.clienteId) revalidatePath(`/clientes/${e.clienteId}`);
  redirect("/empenos");
}

/** Abono a capital: reduce el saldo del préstamo y entra a caja. */
export async function abonarCapital(id: string, form: FormData) {
  if (await esInvitado()) return;
  const montoForm = num(form, "monto");
  if (montoForm <= 0) return;

  let folio = "";
  let monto = montoForm;
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data, error } = await sb.from("empenos").select("folio, monto_prestado, abono_capital").eq("id", id).single();
    if (error) throw error;
    folio = data.folio;
    const pendiente = Math.max(0, Number(data.monto_prestado ?? 0) - Number(data.abono_capital ?? 0));
    monto = Math.min(montoForm, pendiente);
    await sb.from("empenos").update({ abono_capital: Number(data.abono_capital ?? 0) + monto }).eq("id", id);
  } else {
    const store = getStore();
    const e = store.empenos.find((x) => x.id === id);
    if (!e) return;
    folio = e.folio;
    const pendiente = Math.max(0, e.montoPrestado - e.abonoCapital);
    monto = Math.min(montoForm, pendiente);
    e.abonoCapital += monto;
  }
  if (monto <= 0) return;
  await registrarMovimientoCaja({
    tipo: "abono", monto, esEntrada: true, concepto: `Abono a capital ${folio}`, empenoId: id, referencia: folio,
  });
  await bitacoraAuto("Abono a capital", `${monto} MXN`, `empeño ${id}`);
  revalidatePath(`/empenos/${id}`);
  revalidatePath("/caja");
}

/**
 * Flujo guiado (asistente de 9 pasos): crea cliente (si es nuevo), prenda,
 * empeño y el movimiento de caja por la salida del préstamo.
 */
export async function crearEmpenoGuiado(
  data: EmpenoGuiadoPayload
): Promise<{ empenoId: string; folio: string }> {
  if (await esInvitado()) throw new Error("Modo demo: solo lectura, no se puede guardar.");
  // Candado de servidor (además del de la UI del asistente): un vehículo no
  // puede quedar empeñado sin verificación REPUVE/robo registrada.
  if (data.prenda.categoria === "Vehículos" && !data.prenda.verificado) {
    throw new Error("Este vehículo todavía no tiene verificación REPUVE registrada; no se puede empeñar.");
  }
  const fechaVencimiento = calcularVencimiento(data.fechaInicio, data.periodo, data.plazoPeriodos);
  const sugeridoPrenda = prestamoSugeridoPorRegla(data.prenda.valorAvaluo, (await obtenerAjustes()).prestamo).monto;
  // Si en el mapa eligieron la bodega, el bien queda marcado en Bodega (no en la matriz).
  const tipoResguardo: Resguardo["tipo"] = (data.prenda.ubicacionResguardo ?? "").startsWith(BODEGA_RESGUARDO.nombre)
    ? "Bodega"
    : "Matriz";
  // Tasa especial (≤ 6.48%): el empeño se crea en BORRADOR hasta que Dirección autorice.
  const especial = requiereAutorizacionTasa(data.tasaInteres, data.almacenajePct, IVA_FIJO);
  const tasaTotal = tasaEfectiva(data.tasaInteres, data.almacenajePct, IVA_FIJO);
  const estadoInicial = especial ? "borrador" : "activo";
  const nombreClienteAut = data.clienteNuevo
    ? `${data.clienteNuevo.nombre} ${data.clienteNuevo.apellidoPaterno} ${data.clienteNuevo.apellidoMaterno}`.trim()
    : null;

  if (supabaseConfigured) {
    const sb = getServerSupabase();

    // 1) Cliente
    let clienteId = data.clienteExistenteId;
    if (!clienteId && data.clienteNuevo) {
      const cn = data.clienteNuevo;
      const { data: c, error } = await sb
        .from("clientes")
        .insert({
          nombre: cn.nombre,
          apellido_paterno: cn.apellidoPaterno,
          apellido_materno: cn.apellidoMaterno,
          curp: cn.curp,
          telefono: telefonoParaGuardar(cn.telefono),
          direccion: cn.direccion,
          email: cn.email,
          fecha_nacimiento: cn.fechaNacimiento,
          tipo_identificacion: cn.tipoIdentificacion,
          numero_identificacion: cn.numeroIdentificacion,
          foto: cn.foto,
        })
        .select("id")
        .single();
      if (error) throw error;
      clienteId = c.id;
    }
    if (!clienteId) throw new Error("Cliente requerido");

    // 2) Prenda (queda empeñada)
    const { data: p, error: ep } = await sb
      .from("prendas")
      .insert({
        categoria: data.prenda.categoria,
        descripcion: data.prenda.descripcion,
        marca: data.prenda.marca,
        submarca: data.prenda.submarca,
        modelo: data.prenda.modelo,
        color: data.prenda.color,
        serie: data.prenda.serie,
        placas: data.prenda.placas,
        metal: data.prenda.metal,
        kilataje: data.prenda.kilataje,
        gramos: data.prenda.gramos,
        valor_avaluo: data.prenda.valorAvaluo,
        monto_prestamo_sugerido: sugeridoPrenda,
        estado: "empenada",
        fotos: data.prenda.fotos,
        ubicacion_resguardo: data.prenda.ubicacionResguardo,
        resguardo_tipo: tipoResguardo,
        seguro: data.prenda.seguro,
        gps: data.prenda.gps,
        garantia: data.prenda.garantia,
        tipo_vehiculo: data.prenda.tipoVehiculo,
        transmision: data.prenda.transmision,
        numero_motor: data.prenda.numeroMotor,
        kilometraje: data.prenda.kilometraje,
        cilindros: data.prenda.cilindros,
        clave_vehicular: data.prenda.claveVehicular,
        nivel_gasolina: data.prenda.nivelGasolina,
        numero_factura: data.prenda.numeroFactura,
        emisor_factura: data.prenda.emisorFactura,
        valor_factura: data.prenda.valorFactura,
        fecha_factura: data.prenda.fechaFactura,
        aseguradora: data.prenda.aseguradora,
        poliza: data.prenda.poliza,
        danios: data.prenda.danios,
        gps_ubicacion: data.prenda.gpsUbicacion,
        seguro_mensual: data.prenda.seguroMensual,
        pension_mensual: data.prenda.pensionMensual,
        gps_mensual: data.prenda.gpsMensual,
        verificado: data.prenda.verificado,
        repuve_folio: data.prenda.repuveFolio,
        modalidad: data.prenda.modalidad ?? null,
        notas: data.prenda.notas,
      })
      .select("id")
      .single();
    if (ep) throw ep;

    // 3) Empeño (folio consecutivo definido en Configuración)
    const numFolio = await siguienteNumeroFolioEmpeno();
    const { data: e, error: ee } = await sb
      .from("empenos")
      .insert({
        folio: formatoFolioEmpeno(numFolio),
        cliente_id: clienteId,
        prenda_id: p.id,
        monto_prestado: data.montoPrestado,
        tasa_interes: data.tasaInteres,
        almacenaje_pct: data.almacenajePct,
        iva_pct: IVA_FIJO, // fijo de la sucursal, no lo que mande el cliente
        metodo_pago: data.metodoPago,
        comisionista: data.comisionista,
        centro_costo: data.centroCosto,
        periodo: data.periodo,
        plazo_periodos: data.plazoPeriodos,
        fecha_inicio: data.fechaInicio,
        fecha_vencimiento: fechaVencimiento,
        dias_gracia: data.diasGracia,
        estado: estadoInicial,
        notas: data.notas,
      })
      .select("id, folio")
      .single();
    if (ee) throw ee;
    await confirmarFolioEmpeno(numFolio);

    if (especial) {
      await solicitarAutorizacion({
        tipo: "interes_especial",
        clienteNombre: nombreClienteAut,
        bien: data.prenda.descripcion,
        monto: data.montoPrestado,
        tasaSolicitada: tasaTotal,
        tasaEstandar: TASA_MINIMA_LIBRE,
        motivo: `Empeño ${e.folio} en borrador por tasa especial`,
        referencia: e.folio,
        empenoId: e.id,
      });
    }

    // 4) Salida de caja — solo si NO está en borrador (si es especial, se
    //    registra al aprobar la autorización, no antes).
    if (!especial) {
      await registrarSalidaPrestamo(e.id, e.folio, data.montoPrestado);
    }

    await bitacoraAuto("Empeño creado (asistente)", `Préstamo ${data.montoPrestado} MXN`, e.folio);
    await marcarCotizacionConvertida(data.cotizacionId, e.folio);
    revalidatePaths();
    return { empenoId: e.id, folio: e.folio };
  }

  // ---- memoria ----
  const store = getStore();
  const ts = new Date().toISOString();
  let clienteId = data.clienteExistenteId;
  if (!clienteId && data.clienteNuevo) {
    const cn = data.clienteNuevo;
    const c: Cliente = {
      id: nuevoId("c"),
      nombre: cn.nombre,
      apellidoPaterno: cn.apellidoPaterno,
      apellidoMaterno: cn.apellidoMaterno,
      curp: cn.curp,
      rfc: null,
      telefono: telefonoParaGuardar(cn.telefono),
      email: cn.email,
      tipoIdentificacion: cn.tipoIdentificacion,
      numeroIdentificacion: cn.numeroIdentificacion,
      direccion: cn.direccion,
      fechaNacimiento: cn.fechaNacimiento,
      foto: cn.foto,
      notas: null,
      creadoEn: ts,
    };
    store.clientes.push(c);
    clienteId = c.id;
  }
  if (!clienteId) throw new Error("Cliente requerido");

  const prenda: Prenda = {
    id: nuevoId("p"),
    folio: siguienteFolio(store.prendas, "PR"),
    categoria: data.prenda.categoria,
    descripcion: data.prenda.descripcion,
    marca: data.prenda.marca,
    submarca: data.prenda.submarca,
    modelo: data.prenda.modelo,
    color: data.prenda.color,
    serie: data.prenda.serie,
    placas: data.prenda.placas,
    metal: data.prenda.metal,
    kilataje: data.prenda.kilataje,
    gramos: data.prenda.gramos,
    valorAvaluo: data.prenda.valorAvaluo,
    montoPrestamoSugerido: sugeridoPrenda,
    estado: "empenada",
    fotos: data.prenda.fotos,
    ubicacionResguardo: data.prenda.ubicacionResguardo,
    resguardo: { ...RESGUARDO_VACIO, tipo: tipoResguardo },
    seguro: data.prenda.seguro,
    gps: data.prenda.gps,
    garantia: data.prenda.garantia,
    tipoVehiculo: data.prenda.tipoVehiculo,
    transmision: data.prenda.transmision,
    numeroMotor: data.prenda.numeroMotor,
    kilometraje: data.prenda.kilometraje,
    cilindros: data.prenda.cilindros,
    claveVehicular: data.prenda.claveVehicular,
    nivelGasolina: data.prenda.nivelGasolina,
    numeroFactura: data.prenda.numeroFactura,
    emisorFactura: data.prenda.emisorFactura,
    valorFactura: data.prenda.valorFactura,
    fechaFactura: data.prenda.fechaFactura,
    aseguradora: data.prenda.aseguradora,
    poliza: data.prenda.poliza,
    danios: data.prenda.danios,
    gpsUbicacion: data.prenda.gpsUbicacion,
    seguroMensual: data.prenda.seguroMensual,
    pensionMensual: data.prenda.pensionMensual,
    gpsMensual: data.prenda.gpsMensual,
    verificado: data.prenda.verificado,
    repuveFolio: data.prenda.repuveFolio,
    modalidad: data.prenda.modalidad ?? null,
    notas: data.prenda.notas,
    creadoEn: ts,
  };
  store.prendas.push(prenda);

  const numFolio = await siguienteNumeroFolioEmpeno();
  const empeno: Empeno = {
    id: nuevoId("e"),
    folio: formatoFolioEmpeno(numFolio),
    clienteId,
    prendaId: prenda.id,
    montoPrestado: data.montoPrestado,
    tasaInteres: data.tasaInteres,
    almacenajePct: data.almacenajePct,
    ivaPct: IVA_FIJO, // fijo de la sucursal, no lo que mande el cliente
    metodoPago: data.metodoPago,
    abonoCapital: 0,
    comisionista: data.comisionista,
    centroCosto: data.centroCosto,
    realSucursal: null,
    periodo: data.periodo,
    plazoPeriodos: data.plazoPeriodos,
    fechaInicio: data.fechaInicio,
    fechaVencimiento,
    diasGracia: data.diasGracia,
    estado: estadoInicial,
    notas: data.notas,
    firmaCliente: null,
    firmaFecha: null,
    creadoEn: ts,
  };
  store.empenos.push(empeno);
  await confirmarFolioEmpeno(numFolio);
  if (especial) {
    await solicitarAutorizacion({
      tipo: "interes_especial",
      clienteNombre: nombreClienteAut,
      bien: data.prenda.descripcion,
      monto: data.montoPrestado,
      tasaSolicitada: tasaTotal,
      tasaEstandar: TASA_MINIMA_LIBRE,
      motivo: `Empeño ${empeno.folio} en borrador por tasa especial`,
      referencia: empeno.folio,
      empenoId: empeno.id,
    });
  }
  if (!especial) {
    await registrarSalidaPrestamo(empeno.id, empeno.folio, data.montoPrestado);
  }

  await bitacoraAuto("Empeño creado (asistente)", `Préstamo ${data.montoPrestado} MXN`, empeno.folio);
  revalidatePaths();
  await marcarCotizacionConvertida(data.cotizacionId, empeno.folio);
  return { empenoId: empeno.id, folio: empeno.folio };
}

// ----------------- NOTIFICACIONES (WhatsApp) -----------------

/** Mismos montos que se cobran en caja: con moratorios y menos los abonos al refrendo pendiente. */
async function mensajeRecordatorio(e: Awaited<ReturnType<typeof obtenerEmpeno>>, festivos: import("@/lib/ajustesBase").ReglasCalculo): Promise<string> {
  if (!e) return "";
  const calc = calcularLiquidacion(e, undefined, festivos);
  const moratorios = moratoriosSugeridos(e, calc.diasMoratorios);
  const { total: abonado, pendiente: p } = await infoAbonosRefrendo(e, moratorios);
  const refrendo = round2(p.moratorios + p.intereses + p.almacenaje + p.iva);
  const liquidar = Math.max(0, round2(calc.totalDesempeno - abonado));
  const notas = [
    p.moratorios > 0 ? `incluye ${formatMXN(p.moratorios)} de moratorios` : "",
    abonado > 0 ? `ya descontados sus abonos por ${formatMXN(abonado)}` : "",
  ].filter(Boolean).join("; ");
  const venc = calc.diasMoratorios > 0 ? "venció" : "vence";
  return (
    `Hola ${e.cliente.nombre}, le recordamos su empeño *${e.folio}* ` +
    `(${e.prenda.descripcion}) que ${venc} el ${formatFecha(e.fechaVencimiento)}.\n\n` +
    `• ${abonado > 0 ? "Saldo del refrendo" : "Refrendo"}${notas ? ` (${notas})` : ""}: ${formatMXN(refrendo)}\n` +
    `• Liquidar (desempeño): ${formatMXN(liquidar)}\n\n` +
    `Acuda a refrendar o liquidar para conservar su prenda. ¡Gracias!`
  );
}

export async function enviarRecordatorioWhatsApp(empenoId: string) {
  if (await esInvitado()) return;
  const e = await obtenerEmpeno(empenoId);
  if (!e) return;
  const res = await enviarWhatsApp(e.cliente.telefono, await mensajeRecordatorio(e, await obtenerReglasCalculo()));
  await bitacoraAuto(
    res.ok ? "Recordatorio WhatsApp enviado" : "Recordatorio WhatsApp falló",
    res.ok ? `a ${e.cliente.nombre}` : res.error ?? null,
    e.folio
  );
  revalidatePath("/recordatorios");
}

/** Envía recordatorios a todos los empeños vencidos o por vencer (≤3 días). Usado por el cron. */
export async function enviarRecordatoriosPendientes(): Promise<{ enviados: number; fallidos: number }> {
  const [empenos, festivos] = await Promise.all([listarEmpenos(), obtenerReglasCalculo()]);
  let enviados = 0;
  let fallidos = 0;
  for (const e of empenos) {
    if (e.estado !== "activo" && e.estado !== "refrendado") continue;
    const calc = calcularLiquidacion(e, undefined, festivos);
    if (!(calc.vencido || calc.diasParaVencer <= 3)) continue;
    if (!e.cliente.telefono) continue;
    const res = await enviarWhatsApp(e.cliente.telefono, await mensajeRecordatorio(e, festivos));
    if (res.ok) enviados++;
    else fallidos++;
  }
  await bitacoraAuto("Recordatorios automáticos", `${enviados} enviados, ${fallidos} fallidos`, null);
  return { enviados, fallidos };
}

/** Envía la foto del vehículo a su propietario por WhatsApp (prueba de resguardo). */
export async function enviarFotoVehiculo(empenoId: string) {
  if (await esInvitado()) return;
  const e = await obtenerEmpeno(empenoId);
  if (!e || !e.prenda.fotos[0]) return;
  const caption =
    `Hola ${e.cliente.nombre}, le compartimos la foto de su vehículo en resguardo ` +
    `(${e.prenda.garantia ?? e.prenda.descripcion}). Empeño ${e.folio}. Su unidad está segura con nosotros.`;
  const res = await enviarWhatsAppMedia(e.cliente.telefono, e.prenda.fotos[0], caption);
  await bitacoraAuto(
    res.ok ? "Foto de vehículo enviada" : "Foto de vehículo falló",
    res.ok ? `a ${e.cliente.nombre}` : res.error ?? null,
    e.folio
  );
  revalidatePath(`/empenos/${empenoId}`);
}

/** Envío semanal (sábado): foto del vehículo a cada propietario con empeño activo. */
export async function enviarFotosVehiculosSemanal(): Promise<{ enviados: number; fallidos: number }> {
  const empenos = await listarEmpenos();
  let enviados = 0;
  let fallidos = 0;
  for (const e of empenos) {
    if (e.estado !== "activo" && e.estado !== "refrendado") continue;
    if (e.prenda.categoria !== "Vehículos") continue;
    if (!e.prenda.fotos[0] || !e.cliente.telefono) continue;
    const caption =
      `Hola ${e.cliente.nombre}, foto semanal de su vehículo en resguardo ` +
      `(${e.prenda.garantia ?? e.prenda.descripcion}). Empeño ${e.folio}.`;
    const res = await enviarWhatsAppMedia(e.cliente.telefono, e.prenda.fotos[0], caption);
    if (res.ok) enviados++;
    else fallidos++;
  }
  await bitacoraAuto("Fotos semanales de vehículos", `${enviados} enviadas, ${fallidos} fallidas`, null);
  return { enviados, fallidos };
}

// ----------------- FOTOS (STORAGE) -----------------

export async function subirFotoPrenda(prendaId: string, formData: FormData) {
  if (await esInvitado()) return;
  const file = formData.get("foto") as File | null;
  if (!file || file.size === 0) return;

  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const buf = Buffer.from(await file.arrayBuffer());
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
    const path = `${prendaId}/${Date.now()}.${ext}`;
    const { error } = await sb.storage.from("prendas").upload(path, buf, {
      contentType: file.type || "image/jpeg",
      upsert: false,
    });
    if (error) throw error;
    const { data: pub } = sb.storage.from("prendas").getPublicUrl(path);
    const { data: p } = await sb.from("prendas").select("fotos").eq("id", prendaId).single();
    const fotos = [...(p?.fotos ?? []), pub.publicUrl];
    await sb.from("prendas").update({ fotos }).eq("id", prendaId);
  } else {
    const p = getStore().prendas.find((x) => x.id === prendaId);
    if (p) p.fotos.push(file.name);
  }
  await bitacoraAuto("Foto agregada a prenda", null, prendaId);
  revalidatePath(`/prendas/${prendaId}`);
  revalidatePath("/prendas");
}

/** Actualiza la ubicación de resguardo (Matriz o externa, con pin de mapa). */
export async function actualizarResguardo(prendaId: string, form: FormData) {
  const u = await getUsuarioActual();
  if (!u || !["admin", "gerente", "cajero", "valuador"].includes(u.rol)) throw new Error("No autorizado.");
  const resguardo: Resguardo = {
    tipo: (s(form, "tipoUbicacion") || "Matriz") as Resguardo["tipo"],
    calle: sn(form, "calle"),
    numero: sn(form, "numero"),
    colonia: sn(form, "colonia"),
    ciudad: sn(form, "ciudad"),
    cp: sn(form, "cp"),
    referencia: sn(form, "referencia"),
    mapsUrl: sn(form, "mapsUrl"),
  };
  // En bodega sin liga capturada, usar la ubicación fija de la bodega.
  if (resguardo.tipo === "Bodega" && !resguardo.mapsUrl && !resguardo.calle) resguardo.mapsUrl = BODEGA_RESGUARDO.mapsUrl;
  const resumen = resumenResguardo(resguardo);

  if (supabaseConfigured) {
    await getServerSupabase()
      .from("prendas")
      .update({
        ubicacion_resguardo: resumen,
        resguardo_tipo: resguardo.tipo,
        resguardo_calle: resguardo.calle,
        resguardo_numero: resguardo.numero,
        resguardo_colonia: resguardo.colonia,
        resguardo_ciudad: resguardo.ciudad,
        resguardo_cp: resguardo.cp,
        resguardo_referencia: resguardo.referencia,
        resguardo_maps_url: resguardo.mapsUrl,
      })
      .eq("id", prendaId);
  } else {
    const p = getStore().prendas.find((x) => x.id === prendaId);
    if (p) {
      p.ubicacionResguardo = resumen;
      p.resguardo = resguardo;
    }
  }
  revalidatePath(`/prendas/${prendaId}`);
}

export async function eliminarFotoPrenda(prendaId: string, url: string) {
  if (await esInvitado()) return;
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: p } = await sb.from("prendas").select("fotos").eq("id", prendaId).single();
    const fotos = (p?.fotos ?? []).filter((u: string) => u !== url);
    await sb.from("prendas").update({ fotos }).eq("id", prendaId);
    // Borrar del bucket (best-effort)
    const idx = url.indexOf("/prendas/");
    if (idx >= 0) {
      const path = url.slice(idx + "/prendas/".length);
      await sb.storage.from("prendas").remove([path]);
    }
  } else {
    const p = getStore().prendas.find((x) => x.id === prendaId);
    if (p) p.fotos = p.fotos.filter((u) => u !== url);
  }
  revalidatePath(`/prendas/${prendaId}`);
}

// ----------------- REMATES Y VENTAS -----------------

/**
 * Pasa un empeño vencido a remate y su prenda a «en venta». Devuelve el id de la prenda.
 * Lanza error si el empeño ya no está vencido/activo o si un abono al refrendo lo protege.
 */
async function pasarARemate(empenoId: string): Promise<{ prendaId: string; folio: string; descripcion: string }> {
  const emp = await obtenerEmpeno(empenoId);
  if (!emp) throw new Error("Empeño no encontrado.");
  if (emp.estado !== "activo" && emp.estado !== "refrendado") {
    throw new Error(`El empeño ${emp.folio} ya no está activo (estado: ${emp.estado}).`);
  }
  // Un abono al refrendo protege la prenda hasta el siguiente vencimiento.
  const hasta = protegidoHasta(emp, abonosRefrendoPendiente(await listarPagosEmpeno(empenoId)));
  if (hasta && hasta >= hoyISO()) {
    throw new Error(`Este empeño tiene abonos al refrendo; la prenda está protegida hasta el ${formatFecha(hasta)}.`);
  }
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { error } = await sb.from("empenos").update({ estado: "en_remate" }).eq("id", empenoId);
    if (error) throw error;
    const { error: ep } = await sb.from("prendas").update({ estado: "en_venta" }).eq("id", emp.prendaId);
    if (ep) throw ep;
  } else {
    const store = getStore();
    const e = store.empenos.find((x) => x.id === empenoId);
    if (e) e.estado = "en_remate";
    const p = store.prendas.find((x) => x.id === emp.prendaId);
    if (p) p.estado = "en_venta";
  }
  await bitacoraAuto("Empeño enviado a remate", emp.prenda.descripcion, emp.folio);
  return { prendaId: emp.prendaId, folio: emp.folio, descripcion: emp.prenda.descripcion };
}

function revalidarVenta() {
  revalidatePath("/remates");
  revalidatePath("/empenos");
  revalidatePath("/prendas");
  revalidatePath("/ventas");
  revalidatePath("/tienda"); // catálogo público de remates
}

/** Envía un empeño vencido a remate: la prenda pasa a estar en venta. */
export async function enviarARemate(empenoId: string) {
  if (await esInvitado()) return;
  await pasarARemate(empenoId);
  revalidarVenta();
  // La prenda ya está a la venta: el cajero continúa en el punto de venta.
  redirect("/ventas");
}

/**
 * Desde /ventas: pasa un empeño vencido (no refrendado) a la venta y, si se marca,
 * lo publica de una vez en la tienda en línea con el precio indicado.
 */
export async function enviarATienda(empenoId: string, form: FormData) {
  const u = await getUsuarioActual();
  if (!u || u.rol === "invitado") return;
  const { prendaId, folio, descripcion } = await pasarARemate(empenoId);
  const publicar = form.get("publicar") === "on" && puedeAcceder(u.rol, "/remates/tienda");
  const precio = num(form, "precio");
  if (publicar || precio > 0) {
    const { tienda } = await obtenerAjustes();
    const previo = tienda.articulos[prendaId];
    await escribirAjuste(
      "tienda",
      {
        articulos: {
          ...tienda.articulos,
          [prendaId]: {
            visible: publicar,
            precio: precio > 0 ? round2(precio) : (previo?.precio ?? null),
            destacado: previo?.destacado ?? false,
            descripcion: previo?.descripcion ?? null,
          },
        },
      },
      u.nombre
    );
    if (publicar) await bitacoraAuto("Artículo publicado en tienda", descripcion, folio);
  }
  revalidarVenta();
}

/** Alta directa de un artículo a la venta desde /ventas (sin empeño de origen). */
export async function agregarArticuloVenta(
  _prev: ResultadoOperacion | null,
  form: FormData
): Promise<ResultadoOperacion> {
  const u = await getUsuarioActual();
  if (!u || u.rol === "invitado") return { ok: false, mensaje: "Modo demo: no se guardan cambios." };
  try {
    const descripcion = s(form, "descripcion");
    if (!descripcion) return { ok: false, mensaje: "Escribe la descripción del artículo." };
    const precioVenta = num(form, "precioVenta");
    if (!(precioVenta > 0)) return { ok: false, mensaje: "Indica el precio de venta." };
    const valorAvaluo = num(form, "valorAvaluo") > 0 ? round2(num(form, "valorAvaluo")) : round2(precioVenta);
    const categoria = (s(form, "categoria") || "Otro") as CategoriaPrenda;
    const origen = sn(form, "origen");
    const costo = num(form, "costo");
    const notas =
      [
        origen ? `Origen: ${origen}` : null,
        costo > 0 ? `Costo de adquisición: ${formatMXN(costo)}` : null,
        sn(form, "notas"),
      ]
        .filter(Boolean)
        .join("\n") || null;
    const datos = {
      categoria,
      descripcion,
      marca: sn(form, "marca"),
      submarca: sn(form, "submarca"),
      modelo: sn(form, "modelo"),
      color: sn(form, "color"),
      serie: sn(form, "serie"),
      placas: sn(form, "placas"),
      metal: sn(form, "metal"),
      kilataje: sn(form, "kilataje"),
      gramos: num(form, "gramos") > 0 ? num(form, "gramos") : null,
      valor_avaluo: valorAvaluo,
      monto_prestamo_sugerido: 0,
      estado: "en_venta" as const,
      ubicacion_resguardo: sn(form, "ubicacionResguardo"),
      notas,
    };
    const archivos = form
      .getAll("fotos")
      .filter((f): f is File => typeof f === "object" && f !== null && "size" in f && (f as File).size > 0)
      .slice(0, 8);

    let prendaId: string;
    let folio: string;
    if (supabaseConfigured) {
      const sb = getServerSupabase();
      const { data, error } = await sb.from("prendas").insert(datos).select("id, folio").single();
      if (error) throw error;
      prendaId = data.id;
      folio = data.folio ?? "Artículo";
      const fotos: string[] = [];
      for (const [i, file] of archivos.entries()) {
        const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
        const path = `${prendaId}/${Date.now()}-${i}.${ext}`;
        const { error: eu } = await sb.storage
          .from("prendas")
          .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type || "image/jpeg", upsert: false });
        if (!eu) fotos.push(sb.storage.from("prendas").getPublicUrl(path).data.publicUrl);
      }
      if (fotos.length) await sb.from("prendas").update({ fotos }).eq("id", prendaId);
    } else {
      const store = getStore();
      const prenda: Prenda = {
        id: nuevoId("p"),
        folio: siguienteFolio(store.prendas, "PR"),
        categoria,
        descripcion,
        marca: datos.marca,
        submarca: datos.submarca,
        modelo: datos.modelo,
        color: datos.color,
        serie: datos.serie,
        placas: datos.placas,
        metal: datos.metal,
        kilataje: datos.kilataje,
        gramos: datos.gramos,
        valorAvaluo,
        montoPrestamoSugerido: 0,
        estado: "en_venta",
        fotos: archivos.map((f) => f.name),
        ubicacionResguardo: datos.ubicacion_resguardo,
        resguardo: RESGUARDO_VACIO,
        ...CAMPOS_VEHICULO_VACIOS,
        seguro: null,
        gps: null,
        garantia: null,
        verificado: false,
        repuveFolio: null,
        notas,
        creadoEn: new Date().toISOString(),
      };
      store.prendas.push(prenda);
      prendaId = prenda.id;
      folio = prenda.folio;
    }

    // Publicación: el precio de venta es el mismo en mostrador y en la tienda.
    const publicar = form.get("publicar") === "on" && puedeAcceder(u.rol, "/remates/tienda");
    const { tienda } = await obtenerAjustes();
    await escribirAjuste(
      "tienda",
      {
        articulos: {
          ...tienda.articulos,
          [prendaId]: {
            visible: publicar,
            precio: round2(precioVenta),
            destacado: publicar && form.get("destacado") === "on",
            descripcion: sn(form, "descripcionPublica"),
          },
        },
      },
      u.nombre
    );
    await bitacoraAuto("Artículo agregado a la venta", descripcion, folio);
    if (publicar) await bitacoraAuto("Artículo publicado en tienda", descripcion, folio);
    revalidarVenta();
    return {
      ok: true,
      folio,
      mensaje: `${folio} · ${descripcion} quedó a la venta en ${formatMXN(precioVenta)}${publicar ? " y publicado en la tienda" : ""}.`,
    };
  } catch (e) {
    const m = e instanceof Error ? e.message : (e as { message?: string })?.message;
    return { ok: false, mensaje: m || "No se pudo guardar el artículo." };
  }
}

/** Registra la venta de una prenda en venta. */
// ----------------- VENTA / APARTADO DESDE /ventas -----------------

export type ResultadoOperacion = { ok: boolean; mensaje?: string; folio?: string };

type DatosComprador = { clienteId: string | null; nombre: string | null; telefono: string | null; email: string | null };

/** Lee al comprador del formulario: cliente registrado (opcional) + nombre/teléfono/correo capturados. */
async function leerComprador(form: FormData): Promise<DatosComprador> {
  const clienteId = sn(form, "clienteId");
  let nombre = sn(form, "compradorNombre");
  let telefono = sn(form, "compradorTelefono");
  const email = sn(form, "compradorEmail");
  if (clienteId && (!nombre || !telefono)) {
    const c = await obtenerCliente(clienteId);
    if (c) {
      nombre ??= [c.nombre, c.apellidoPaterno, c.apellidoMaterno].filter(Boolean).join(" ");
      telefono ??= c.telefono;
    }
  }
  return { clienteId, nombre, telefono: telefono ? telefonoParaGuardar(telefono) : null, email };
}

/** Fecha de la operación: si es hoy se usa la hora actual; si es otro día, mediodía de ese día. */
function fechaOperacion(form: FormData): string {
  const f = s(form, "fecha");
  if (!f || f === hoyISO()) return new Date().toISOString();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) throw new Error("Fecha inválida.");
  if (f > hoyISO()) throw new Error("La fecha no puede ser futura.");
  return new Date(`${f}T12:00:00`).toISOString();
}

/** Descuentos de más del tope sobre el avalúo requieren Gerencia o Dirección General. */
async function validarDescuentoVenta(valorAvaluo: number, total: number) {
  if (valorAvaluo > 0 && total < valorAvaluo) {
    const pct = ((valorAvaluo - total) / valorAvaluo) * 100;
    if (pct > DESCUENTO_TOPE_VENTA) {
      const rol = (await getUsuarioActual())?.rol;
      if (rol !== "admin" && rol !== "gerente") {
        throw new Error(
          `Descuentos de más del ${DESCUENTO_TOPE_VENTA}% sobre el avalúo requieren autorización de Gerencia o Dirección General.`
        );
      }
    }
  }
}

/** Mensaje claro si la base aún no tiene las columnas del comprador. */
function errorBD(e: { code?: string; message?: string }): Error {
  if (e.code === "PGRST204" || e.code === "42703" || /column .* does not exist|schema cache/i.test(e.message ?? "")) {
    return new Error("Falta actualizar la base de datos: corre supabase/ventas_comprador.sql en Supabase → SQL Editor.");
  }
  return new Error(e.message ?? "Error de base de datos.");
}

type DatosVenta = {
  prendaId: string;
  comprador: DatosComprador;
  precioLista: number;
  descuento: number;
  total: number;
  metodoPago: MetodoPago;
  fecha: string;
  notas: string | null;
  vendedor: string | null;
  apartadoId: string | null;
};

/** Inserta la venta, marca la prenda vendida y el empeño rematado. Opcionalmente registra la entrada en caja. */
async function registrarVentaInterna(d: DatosVenta, conCaja: boolean): Promise<string> {
  let folioVenta = "";
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: v, error } = await sb
      .from("ventas")
      .insert({
        prenda_id: d.prendaId,
        cliente_id: d.comprador.clienteId,
        precio: d.total,
        metodo_pago: d.metodoPago,
        fecha: d.fecha,
        notas: d.notas,
        comprador_nombre: d.comprador.nombre,
        comprador_telefono: d.comprador.telefono,
        comprador_email: d.comprador.email,
        precio_lista: d.precioLista,
        descuento: d.descuento,
        vendedor: d.vendedor,
        apartado_id: d.apartadoId,
      })
      .select("id, folio")
      .single();
    if (error) throw errorBD(error);
    folioVenta = v.folio;
    await sb.from("prendas").update({ estado: "vendida" }).eq("id", d.prendaId);
    // Si la prenda venía de un empeño en remate, marcarlo rematado
    await sb.from("empenos").update({ estado: "rematado" }).eq("prenda_id", d.prendaId).eq("estado", "en_remate");
  } else {
    const store = getStore();
    const venta: Venta = {
      id: nuevoId("v"),
      folio: siguienteFolio(store.ventas, "VT"),
      prendaId: d.prendaId,
      clienteId: d.comprador.clienteId,
      precio: d.total,
      metodoPago: d.metodoPago,
      fecha: d.fecha,
      notas: d.notas,
      creadoEn: new Date().toISOString(),
      compradorNombre: d.comprador.nombre,
      compradorTelefono: d.comprador.telefono,
      compradorEmail: d.comprador.email,
      precioLista: d.precioLista,
      descuento: d.descuento,
      vendedor: d.vendedor,
      apartadoId: d.apartadoId,
    };
    store.ventas.push(venta);
    folioVenta = venta.folio;
    const p = store.prendas.find((x) => x.id === d.prendaId);
    if (p) p.estado = "vendida";
    const e = store.empenos.find((x) => x.prendaId === d.prendaId && x.estado === "en_remate");
    if (e) e.estado = "rematado";
  }
  if (conCaja) {
    await registrarMovimientoCaja({
      tipo: "venta", monto: d.total, esEntrada: true, concepto: `Venta ${folioVenta}`, referencia: folioVenta,
    });
  }
  await bitacoraAuto("Venta registrada", `${formatMXN(d.total)} · ${d.comprador.nombre ?? "comprador"}`, folioVenta);
  revalidatePath("/ventas");
  revalidatePath("/prendas");
  revalidatePath("/caja");
  revalidatePath("/remates");
  revalidatePath("/tienda"); // la prenda vendida sale del catálogo público
  return folioVenta;
}

/** Lee y valida lo común a vender y apartar: prenda a la venta, comprador, precio y descuento. */
async function leerOperacion(form: FormData) {
  const prendaId = s(form, "prendaId");
  const prenda = await obtenerPrenda(prendaId);
  if (!prenda || prenda.estado !== "en_venta") throw new Error("El artículo ya no está a la venta.");
  const comprador = await leerComprador(form);
  if (!comprador.nombre) throw new Error("Captura el nombre del comprador.");
  const precioLista = round2(num(form, "precioLista"));
  const descuento = round2(Math.max(0, num(form, "descuento")));
  if (precioLista <= 0) throw new Error("El precio debe ser mayor a cero.");
  if (descuento >= precioLista) throw new Error("El descuento no puede ser igual o mayor al precio.");
  const total = round2(precioLista - descuento);
  const metodoPago = (s(form, "metodoPago") || "efectivo") as MetodoPago;
  if (!["efectivo", "tarjeta", "transferencia", "cheque"].includes(metodoPago)) throw new Error("Método de pago inválido.");
  await validarDescuentoVenta(prenda.valorAvaluo, total);

  // PLD (art. 32 LFPIORPI): venta de vehículo desde 3,210 UMA no admite efectivo en ninguna proporción.
  const actividadPLD = actividadPorCategoria(prenda.categoria);
  if (actividadPLD) {
    const ev = evaluarOperacionPLD(actividadPLD, total, total, metodoPago === "efectivo");
    if (ev.efectivoIndebido) {
      throw new Error(`Por PLD, una operación de vehículo de ${formatMXN(total)} no puede pagarse en efectivo. Usa transferencia, cheque o tarjeta.`);
    }
    if (ev.requiereIdentificacion && !comprador.clienteId) {
      throw new Error("Por PLD, esta operación requiere identificar al comprador: selecciona un cliente registrado con su identificación.");
    }
  }
  const u = await getUsuarioActual();
  return { prenda, comprador, precioLista, descuento, total, metodoPago, fecha: fechaOperacion(form), notas: sn(form, "notas"), vendedor: u?.nombre ?? null };
}

/** Venta en mostrador con datos del comprador (modal de /ventas). */
export async function venderArticulo(_prev: ResultadoOperacion | null, form: FormData): Promise<ResultadoOperacion> {
  if (await esInvitado()) return { ok: false, mensaje: "Modo demo: no se guardan cambios." };
  try {
    const op = await leerOperacion(form);
    const folio = await registrarVentaInterna(
      {
        prendaId: op.prenda.id,
        comprador: op.comprador,
        precioLista: op.precioLista,
        descuento: op.descuento,
        total: op.total,
        metodoPago: op.metodoPago,
        fecha: op.fecha,
        notas: op.notas,
        vendedor: op.vendedor,
        apartadoId: null,
      },
      true
    );
    return { ok: true, folio, mensaje: `Venta ${folio} registrada: ${formatMXN(op.total)} a ${op.comprador.nombre}.` };
  } catch (e) {
    return { ok: false, mensaje: e instanceof Error ? e.message : "No se pudo registrar la venta." };
  }
}

/** Aparta un artículo con enganche y datos del comprador (modal de /ventas). Se liquida en /apartados. */
export async function apartarArticulo(_prev: ResultadoOperacion | null, form: FormData): Promise<ResultadoOperacion> {
  if (await esInvitado()) return { ok: false, mensaje: "Modo demo: no se guardan cambios." };
  try {
    const op = await leerOperacion(form);
    if (!op.comprador.telefono) throw new Error("Para apartar, captura el teléfono del comprador.");
    const enganche = round2(num(form, "enganche"));
    if (enganche <= 0) throw new Error("Captura el monto del apartado (enganche).");
    if (enganche >= op.total) throw new Error("El enganche cubre el total: mejor registra la venta.");
    const fechaLimite = sn(form, "fechaLimite");
    if (fechaLimite && (!/^\d{4}-\d{2}-\d{2}$/.test(fechaLimite) || fechaLimite < hoyISO())) {
      throw new Error("La fecha límite debe ser hoy o posterior.");
    }

    let folio = "";
    if (supabaseConfigured) {
      const sb = getServerSupabase();
      const { data: a, error } = await sb
        .from("apartados")
        .insert({
          prenda_id: op.prenda.id,
          cliente_id: op.comprador.clienteId,
          precio_total: op.total,
          abonado: enganche,
          estado: "activo",
          fecha: op.fecha,
          notas: op.notas,
          comprador_nombre: op.comprador.nombre,
          comprador_telefono: op.comprador.telefono,
          comprador_email: op.comprador.email,
          precio_lista: op.precioLista,
          descuento: op.descuento,
          metodo_pago: op.metodoPago,
          fecha_limite: fechaLimite,
          vendedor: op.vendedor,
        })
        .select("folio")
        .single();
      if (error) throw errorBD(error);
      folio = a.folio;
      await sb.from("prendas").update({ estado: "apartada" }).eq("id", op.prenda.id);
    } else {
      const store = getStore();
      const apartado: Apartado = {
        id: nuevoId("ap"),
        folio: siguienteFolio(store.apartados, "AP"),
        prendaId: op.prenda.id,
        clienteId: op.comprador.clienteId,
        precioTotal: op.total,
        abonado: enganche,
        estado: "activo",
        fecha: op.fecha,
        notas: op.notas,
        creadoEn: new Date().toISOString(),
        compradorNombre: op.comprador.nombre,
        compradorTelefono: op.comprador.telefono,
        compradorEmail: op.comprador.email,
        precioLista: op.precioLista,
        descuento: op.descuento,
        vendedor: op.vendedor,
        metodoPago: op.metodoPago,
        fechaLimite,
      };
      store.apartados.push(apartado);
      folio = apartado.folio;
      const p = store.prendas.find((x) => x.id === op.prenda.id);
      if (p) p.estado = "apartada";
    }
    await registrarMovimientoCaja({
      tipo: "abono", monto: enganche, esEntrada: true, concepto: `Enganche apartado ${folio}`, referencia: folio,
    });
    await bitacoraAuto("Artículo apartado", `${formatMXN(enganche)} de ${formatMXN(op.total)} · ${op.comprador.nombre}`, folio);
    revalidatePath("/ventas");
    revalidatePath("/apartados");
    revalidatePath("/prendas");
    revalidatePath("/caja");
    revalidatePath("/remates");
    revalidatePath("/tienda"); // el artículo apartado sale del catálogo público
    return { ok: true, folio, mensaje: `Apartado ${folio}: ${formatMXN(enganche)} de ${formatMXN(op.total)} · ${op.comprador.nombre}.` };
  } catch (e) {
    return { ok: false, mensaje: e instanceof Error ? e.message : "No se pudo registrar el apartado." };
  }
}

// ----------------- COMPRA DIRECTA -----------------

/** Compra directa: se adquiere un artículo (crea prenda en venta + salida de caja). */
export async function crearCompra(form: FormData) {
  if (await esInvitado()) return;
  const monto = num(form, "monto");
  const clienteId = sn(form, "clienteId");
  const prendaBase = {
    categoria: s(form, "categoria") || "Otro",
    descripcion: s(form, "descripcion"),
    marca: sn(form, "marca"),
    modelo: sn(form, "modelo"),
    color: sn(form, "color"),
    serie: sn(form, "serie"),
  };

  let folioCompra = "";
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: p, error } = await sb
      .from("prendas")
      .insert({
        categoria: prendaBase.categoria,
        descripcion: prendaBase.descripcion,
        marca: prendaBase.marca,
        modelo: prendaBase.modelo,
        color: prendaBase.color,
        serie: prendaBase.serie,
        valor_avaluo: monto,
        monto_prestamo_sugerido: 0,
        estado: "en_venta",
        notas: sn(form, "notas"),
      })
      .select("id")
      .single();
    if (error) throw error;
    const { data: c, error: ec } = await sb
      .from("compras")
      .insert({ prenda_id: p.id, cliente_id: clienteId, monto, notas: sn(form, "notas") })
      .select("folio")
      .single();
    if (ec) throw ec;
    folioCompra = c.folio;
  } else {
    const store = getStore();
    const prenda: Prenda = {
      id: nuevoId("p"),
      folio: siguienteFolio(store.prendas, "PR"),
      categoria: prendaBase.categoria as CategoriaPrenda,
      descripcion: prendaBase.descripcion,
      marca: prendaBase.marca,
      submarca: null,
      modelo: prendaBase.modelo,
      color: prendaBase.color,
      serie: prendaBase.serie,
      placas: null,
      metal: null,
      kilataje: null,
      gramos: null,
      valorAvaluo: monto,
      montoPrestamoSugerido: 0,
      estado: "en_venta",
      fotos: [],
      ubicacionResguardo: null,
      resguardo: RESGUARDO_VACIO,
      ...CAMPOS_VEHICULO_VACIOS,
      seguro: null,
      gps: null,
      garantia: null,
      verificado: false,
      repuveFolio: null,
      notas: sn(form, "notas"),
      creadoEn: new Date().toISOString(),
    };
    store.prendas.push(prenda);
    const compra: Compra = {
      id: nuevoId("cp"),
      folio: siguienteFolio(store.compras, "CP"),
      prendaId: prenda.id,
      clienteId,
      monto,
      fecha: new Date().toISOString(),
      notas: sn(form, "notas"),
      creadoEn: new Date().toISOString(),
    };
    store.compras.push(compra);
    folioCompra = compra.folio;
  }
  await registrarMovimientoCaja({
    tipo: "compra", monto, esEntrada: false, concepto: `Compra directa ${folioCompra}`, referencia: folioCompra,
  });
  await bitacoraAuto("Compra directa", `${monto} MXN`, null);
  revalidatePath("/compras");
  revalidatePath("/prendas");
  revalidatePath("/caja");
  redirect("/compras");
}

// ----------------- APARTADOS (LAYAWAY) -----------------

/** Crea un apartado sobre una prenda en venta, con enganche inicial. */
export async function crearApartado(form: FormData) {
  if (await esInvitado()) return;
  const prendaId = s(form, "prendaId");
  const clienteId = s(form, "clienteId");
  const precioTotal = num(form, "precioTotal");
  const enganche = num(form, "enganche");

  let folioApartado = "";
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: a, error } = await sb
      .from("apartados")
      .insert({
        prenda_id: prendaId,
        cliente_id: clienteId,
        precio_total: precioTotal,
        abonado: enganche,
        estado: "activo",
        notas: sn(form, "notas"),
      })
      .select("folio")
      .single();
    if (error) throw error;
    folioApartado = a.folio;
    await sb.from("prendas").update({ estado: "apartada" }).eq("id", prendaId);
  } else {
    const store = getStore();
    const apartado: Apartado = {
      id: nuevoId("ap"),
      folio: siguienteFolio(store.apartados, "AP"),
      prendaId,
      clienteId,
      precioTotal,
      abonado: enganche,
      estado: "activo",
      fecha: new Date().toISOString(),
      notas: sn(form, "notas"),
      creadoEn: new Date().toISOString(),
      compradorNombre: null,
      compradorTelefono: null,
      compradorEmail: null,
      precioLista: precioTotal,
      descuento: 0,
      vendedor: null,
      metodoPago: null,
      fechaLimite: null,
    };
    store.apartados.push(apartado);
    folioApartado = apartado.folio;
    const p = store.prendas.find((x) => x.id === prendaId);
    if (p) p.estado = "apartada";
  }
  if (enganche > 0) {
    await registrarMovimientoCaja({
      tipo: "abono", monto: enganche, esEntrada: true, concepto: `Enganche apartado ${folioApartado}`, referencia: folioApartado,
    });
  }
  revalidatePath("/apartados");
  revalidatePath("/prendas");
  revalidatePath("/caja");
}

/** Registra un abono a un apartado; si se completa, se liquida y queda registrada la venta con el comprador. */
export async function abonarApartado(id: string, form: FormData) {
  if (await esInvitado()) return;
  const monto = round2(num(form, "monto"));
  if (monto <= 0) throw new Error("El abono debe ser mayor a cero.");
  const metodoPago = (s(form, "metodoPago") || "efectivo") as MetodoPago;

  let ap: Apartado | null = null;
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data, error } = await sb.from("apartados").select("*").eq("id", id).single();
    if (error) throw error;
    ap = rowToApartado(data);
  } else {
    ap = getStore().apartados.find((x) => x.id === id) ?? null;
  }
  if (!ap || ap.estado !== "activo") throw new Error("El apartado no está activo.");

  const nuevoAbonado = round2(ap.abonado + monto);
  const liquidado = nuevoAbonado >= ap.precioTotal;
  if (supabaseConfigured) {
    await getServerSupabase()
      .from("apartados")
      .update({ abonado: nuevoAbonado, estado: liquidado ? "liquidado" : "activo" })
      .eq("id", id);
  } else {
    const a = getStore().apartados.find((x) => x.id === id)!;
    a.abonado = nuevoAbonado;
    if (liquidado) a.estado = "liquidado";
  }
  await registrarMovimientoCaja({
    tipo: "abono", monto, esEntrada: true, concepto: `Abono apartado ${ap.folio}`, referencia: ap.folio,
  });

  if (liquidado) {
    // El dinero ya entró a caja con el enganche y los abonos: la venta se registra sin otro movimiento.
    const u = await getUsuarioActual();
    let nombre = ap.compradorNombre;
    let telefono = ap.compradorTelefono;
    if (ap.clienteId && !nombre) {
      const c = await obtenerCliente(ap.clienteId);
      if (c) {
        nombre = [c.nombre, c.apellidoPaterno, c.apellidoMaterno].filter(Boolean).join(" ");
        telefono ??= c.telefono;
      }
    }
    await registrarVentaInterna(
      {
        prendaId: ap.prendaId,
        comprador: { clienteId: ap.clienteId, nombre, telefono, email: ap.compradorEmail },
        precioLista: ap.precioLista ?? ap.precioTotal,
        descuento: ap.descuento,
        total: ap.precioTotal,
        metodoPago,
        fecha: new Date().toISOString(),
        notas: `Liquidación del apartado ${ap.folio}`,
        vendedor: u?.nombre ?? ap.vendedor,
        apartadoId: ap.id,
      },
      false
    );
  }
  revalidatePath("/apartados");
  revalidatePath("/prendas");
  revalidatePath("/caja");
}

/** Cancela un apartado; la prenda vuelve a estar en venta. */
export async function cancelarApartado(id: string) {
  if (await esInvitado()) return;
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: a, error } = await sb.from("apartados").select("prenda_id").eq("id", id).single();
    if (error) throw error;
    await sb.from("apartados").update({ estado: "cancelado" }).eq("id", id);
    await sb.from("prendas").update({ estado: "en_venta" }).eq("id", a.prenda_id);
  } else {
    const store = getStore();
    const a = store.apartados.find((x) => x.id === id);
    if (!a) return;
    a.estado = "cancelado";
    const p = store.prendas.find((x) => x.id === a.prendaId);
    if (p) p.estado = "en_venta";
  }
  revalidatePath("/apartados");
  revalidatePath("/prendas");
}

// ----------------- CAJA -----------------

export async function registrarMovimiento(form: FormData) {
  const u = await getUsuarioActual();
  if (!u || !["admin", "gerente", "cajero"].includes(u.rol)) throw new Error("No autorizado.");
  const tipo = (s(form, "tipo") || "gasto") as TipoMovimiento;
  // "Gasto" es el tipo de mayor riesgo (sale dinero sin un préstamo/venta que
  // lo respalde) — se reserva a Dirección General o Gerencia.
  if (tipo === "gasto" && !["admin", "gerente"].includes(u.rol)) {
    throw new Error("Solo Dirección General o Gerencia pueden registrar un gasto manual.");
  }
  const entradas: TipoMovimiento[] = ["desempeno", "refrendo", "abono", "venta", "apertura", "deposito"];
  // "transferencia" puede ser entrada o salida según lo que elija el usuario
  // (a diferencia de los demás tipos, que ya implican una sola dirección).
  const esEntrada = tipo === "transferencia" ? form.get("direccion") === "entrada" : entradas.includes(tipo);
  await registrarMovimientoCaja({
    tipo,
    monto: num(form, "monto"),
    esEntrada,
    concepto: s(form, "concepto") || "Movimiento manual",
    referencia: sn(form, "referencia"),
  });
  revalidatePath("/caja");
  revalidatePath("/corte");
}

// ----------------- CORTE DE CAJA -----------------

export async function registrarCorte(form: FormData) {
  if (await esInvitado()) return;
  const contado = num(form, "contado");
  const notas = sn(form, "notas");
  const hoy = hoyISO();

  const movs = await listarMovimientos();
  const esperado = movs.reduce((s, m) => s + (m.esEntrada ? m.monto : -m.monto), 0);
  const delDia = movs.filter((m) => m.fecha.slice(0, 10) === hoy);
  const entradasDia = delDia.filter((m) => m.esEntrada).reduce((s, m) => s + m.monto, 0);
  const salidasDia = delDia.filter((m) => !m.esEntrada).reduce((s, m) => s + m.monto, 0);
  const diferencia = Math.round((contado - esperado) * 100) / 100;
  const u = await getUsuarioActual();

  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("cortes_caja").insert({
      esperado, contado, diferencia, entradas_dia: entradasDia, salidas_dia: salidasDia,
      usuario_nombre: u?.nombre ?? null, notas,
    });
    if (error) throw error;
  } else {
    getStore().cortes.unshift({
      id: nuevoId("ct"), fecha: hoy, esperado, contado, diferencia,
      entradasDia, salidasDia, usuarioNombre: u?.nombre ?? null, notas,
      creadoEn: new Date().toISOString(),
    } as CorteCaja);
  }
  await bitacoraAuto("Corte de caja", `Esperado ${esperado} · contado ${contado} · dif ${diferencia}`, null);
  revalidatePath("/corte");
  revalidatePath("/caja");
}

/** Envía recordatorios de WhatsApp a todos los vencidos/por vencer (acción manual del día). */
export async function enviarRecordatoriosHoy() {
  if (await esInvitado()) return;
  await enviarRecordatoriosPendientes();
  revalidatePath("/recordatorios");
}

function revalidatePaths() {
  revalidatePath("/empenos");
  revalidatePath("/clientes");
  revalidatePath("/prendas");
  revalidatePath("/caja");
  revalidatePath("/");
}

// ----------------- COTIZACIONES -----------------

function sumarDiasISO(iso: string, dias: number): string {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
}

export async function crearCotizacion(input: CotizacionInput): Promise<{ id: string; folio: string }> {
  if (await esInvitado()) return { id: "", folio: "" };
  const valuador = (await getUsuarioActual())?.nombre ?? null;
  const vigenciaDias = 1; // caduca en 24 h si no hay acción
  const vigenciaHasta = sumarDiasISO(hoyISO(), vigenciaDias);

  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: existentes } = await sb.from("cotizaciones").select("folio");
    const folio = siguienteFolio(existentes ?? [], "COT");
    const { data, error } = await sb
      .from("cotizaciones")
      .insert({
        folio,
        tipo: input.tipo,
        categoria: input.categoria,
        descripcion: input.descripcion,
        prospecto_nombre: input.prospectoNombre,
        prospecto_telefono: telefonoParaGuardar(input.prospectoTelefono),
        marca: input.marca,
        submarca: input.submarca,
        modelo: input.modelo,
        serie: input.serie,
        placas: input.placas,
        kilometraje: input.kilometraje,
        condicion: input.condicion,
        metal: input.metal,
        kilataje: input.kilataje,
        gramos: input.gramos,
        valor_mercado: input.valorMercado,
        valor_estimado: input.valorEstimado,
        monto_solicitado: input.montoSolicitado,
        busqueda_facebook: input.busquedaFacebook,
        porcentaje_prestamo: input.porcentajePrestamo,
        prestamo_ofrecido: input.prestamoOfrecido,
        contacto: input.contacto,
        vigencia_dias: vigenciaDias,
        vigencia_hasta: vigenciaHasta,
        estado: "vigente",
        fotos: input.fotos,
        valuador_nombre: valuador,
        notas: input.notas,
      })
      .select("id, folio")
      .single();
    if (error) throw error;
    await bitacoraAuto("Cotización creada", `${input.descripcion} · ${formatMXN(input.prestamoOfrecido)}`, data.folio);
    revalidatePath("/cotizaciones");
    return { id: data.id, folio: data.folio };
  }

  const store = getStore();
  const folio = siguienteFolio(store.cotizaciones, "COT");
  const cot: Cotizacion = {
    id: nuevoId("cot"),
    folio,
    tipo: input.tipo,
    categoria: input.categoria,
    descripcion: input.descripcion,
    clienteId: null,
    prospectoNombre: input.prospectoNombre,
    prospectoTelefono: telefonoParaGuardar(input.prospectoTelefono),
    marca: input.marca,
    submarca: input.submarca,
    modelo: input.modelo,
    serie: input.serie,
    placas: input.placas,
    kilometraje: input.kilometraje,
    condicion: input.condicion,
    metal: input.metal,
    kilataje: input.kilataje,
    gramos: input.gramos,
    valorMercado: input.valorMercado,
    valorEstimado: input.valorEstimado,
    montoSolicitado: input.montoSolicitado,
    busquedaFacebook: input.busquedaFacebook,
    porcentajePrestamo: input.porcentajePrestamo,
    prestamoOfrecido: input.prestamoOfrecido,
    contacto: input.contacto,
    avaluoMecanico: null,
    comentarioMecanico: null,
    checklistMecanico: null,
    avaluoEstado: null,
    seEmpeno: null,
    motivoNo: null,
    vigenciaDias,
    vigenciaHasta,
    estado: "vigente",
    fotos: input.fotos,
    documentos: [],
    valuadorNombre: valuador,
    notas: input.notas,
    creadoEn: new Date().toISOString(),
  };
  store.cotizaciones.push(cot);
  revalidatePath("/cotizaciones");
  return { id: cot.id, folio: cot.folio };
}

/**
 * Autocotización pública (página /cotiza-vehiculo): el cliente captura los
 * datos básicos de su vehículo y cuánto necesita. Queda registrada como
 * cotización normal, "sujeta a evaluación" — el valor real y el préstamo
 * ofrecido los define el personal después, no hay tabla de precios todavía
 * para calcular un estimado automático.
 */
export async function crearCotizacionPublica(input: {
  nombre: string;
  telefono: string;
  descripcion: string;
  marca: string | null;
  modelo: string | null;
  montoSolicitado: number;
  /** Campo trampa para bots — un humano nunca lo llena. */
  honeypot?: string;
}): Promise<{ ok: boolean; folio?: string; error?: string }> {
  if (input.honeypot) return { ok: true }; // bot: finge éxito, no revela que se detectó
  if (await limitadoPorIP("cotiza-vehiculo")) return { ok: false, error: "Demasiados intentos. Espera unos minutos." };
  if (!input.nombre.trim()) return { ok: false, error: "Falta el nombre." };
  if (!formatearNumeroMX(input.telefono)) return { ok: false, error: "Teléfono inválido." };
  if (!input.descripcion.trim()) return { ok: false, error: "Falta la descripción del vehículo." };
  if (!input.montoSolicitado || input.montoSolicitado <= 0) {
    return { ok: false, error: "Indica cuánto necesitas aproximadamente." };
  }

  const r = await crearCotizacion({
    tipo: "vehiculo",
    categoria: "Vehículos",
    descripcion: input.descripcion.trim(),
    prospectoNombre: input.nombre.trim(),
    prospectoTelefono: telefonoParaGuardar(input.telefono) ?? input.telefono.trim(),
    marca: input.marca,
    submarca: null,
    modelo: input.modelo,
    serie: null,
    placas: null,
    kilometraje: null,
    condicion: "bueno",
    metal: null,
    kilataje: null,
    gramos: null,
    valorMercado: 0,
    valorEstimado: 0,
    montoSolicitado: input.montoSolicitado,
    busquedaFacebook: null,
    porcentajePrestamo: 0,
    prestamoOfrecido: 0,
    contacto: "Cotizador web",
    fotos: [],
    notas: "Autocotización del cliente — sujeta a evaluación física del vehículo.",
  });
  if (!r.folio) return { ok: false, error: "No se pudo registrar. Intenta de nuevo." };
  return { ok: true, folio: r.folio };
}

/** Cotizaciones sin acción en 24 h pasan a "no proceden" (vencida). Para el cron. */
export async function caducarCotizaciones(): Promise<{ caducadas: number }> {
  const limite = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  if (supabaseConfigured) {
    const { data, error } = await getServerSupabase()
      .from("cotizaciones")
      .update({ estado: "vencida" })
      .eq("estado", "vigente")
      .is("se_empeno", null)
      .lt("creado_en", limite)
      .select("id");
    if (error) throw error;
    revalidatePath("/cotizaciones");
    return { caducadas: data?.length ?? 0 };
  }
  let n = 0;
  for (const c of getStore().cotizaciones) {
    if (c.estado === "vigente" && c.seEmpeno === null && c.creadoEn < limite) {
      c.estado = "vencida";
      n++;
    }
  }
  revalidatePath("/cotizaciones");
  return { caducadas: n };
}

// ----------------- PRODUCTOS DE INTERÉS (catálogo) -----------------

async function soloDireccion() {
  const u = await getUsuarioActual();
  if (!u || u.rol !== "admin") throw new Error("Solo Dirección General.");
  return u;
}

export async function crearProductoInteres(form: FormData) {
  await soloDireccion();
  const datos = {
    nombre: s(form, "nombre").toUpperCase(),
    modalidad: sn(form, "modalidad"),
    tipo: s(form, "tipo") || "tradicional",
    tasa: num(form, "tasa"),
    periodo: s(form, "periodo") || "mensual",
    plazo_periodos: Math.max(1, Math.round(num(form, "plazoPeriodos")) || 1),
    orden: Math.round(num(form, "orden")) || 99,
    activo: true,
  };
  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("productos_interes").insert(datos);
    if (error) throw error;
  } else {
    getStore().productosInteres.push({
      id: nuevoId("pi"),
      nombre: datos.nombre,
      modalidad: datos.modalidad as "gps" | "resguardo" | null,
      tipo: datos.tipo as "tradicional" | "fijo",
      tasa: datos.tasa,
      periodo: datos.periodo as PeriodoInteres,
      plazoPeriodos: datos.plazo_periodos,
      orden: datos.orden,
      activo: true,
      creadoEn: new Date().toISOString(),
    });
  }
  revalidatePath("/configuracion");
  revalidatePath("/empenos/asistente");
}

export async function actualizarProductoInteres(id: string, form: FormData) {
  await soloDireccion();
  const datos = { tasa: num(form, "tasa"), activo: form.get("activo") === "on", orden: Math.round(num(form, "orden")) || 0 };
  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("productos_interes").update(datos).eq("id", id);
    if (error) throw error;
  } else {
    const p = getStore().productosInteres.find((x) => x.id === id);
    if (p) {
      p.tasa = datos.tasa;
      p.activo = datos.activo;
      p.orden = datos.orden;
    }
  }
  revalidatePath("/configuracion");
  revalidatePath("/empenos/asistente");
}

export async function eliminarProductoInteres(id: string) {
  await soloDireccion();
  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("productos_interes").delete().eq("id", id);
    if (error) throw error;
  } else {
    const store = getStore();
    store.productosInteres = store.productosInteres.filter((x) => x.id !== id);
  }
  revalidatePath("/configuracion");
  revalidatePath("/empenos/asistente");
}

// ----------------- AUTORIZACIONES (Dirección General) -----------------

/**
 * Avisa por WhatsApp a Dirección (número de /configuracion) que hay una
 * autorización de tasa especial pendiente. Si no hay número en ajustes, usa
 * SUPERVISOR_TEL del entorno.
 */
async function notificarSupervisorAutorizacion(input: AutorizacionInput, folio: string) {
  const { direccion } = await obtenerAjustes().catch(() => ({ direccion: { whatsapp: "" } }));
  const tel = direccion.whatsapp || process.env.SUPERVISOR_TEL;
  if (!tel) return;
  const texto = [
    `🔒 Autorización de tasa especial (${folio})`,
    `Cliente: ${input.clienteNombre ?? "—"}`,
    input.bien ? `Bien: ${input.bien}` : null,
    `Tasa solicitada: ${input.tasaSolicitada ?? "?"}% (catálogo ${input.tasaEstandar ?? "?"}%)`,
    input.monto ? `Préstamo: ${formatMXN(input.monto)}` : null,
    `Autoriza aquí: ${APP_URL}/autorizaciones`,
  ].filter(Boolean).join("\n");
  await enviarWhatsApp(tel, texto).catch(() => {});
}

/** Crea una solicitud de autorización (p. ej. tasa de interés especial). */
export async function solicitarAutorizacion(input: AutorizacionInput): Promise<{ id: string; folio: string }> {
  if (await esInvitado()) return { id: "", folio: "" };
  const solicitante = (await getUsuarioActual())?.nombre ?? null;

  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: existentes } = await sb.from("autorizaciones").select("folio");
    const folio = siguienteFolio(existentes ?? [], "AUT");
    const { data, error } = await sb
      .from("autorizaciones")
      .insert({
        folio,
        tipo: input.tipo,
        estado: "pendiente",
        solicitante_nombre: solicitante,
        cliente_nombre: input.clienteNombre,
        bien: input.bien,
        monto: input.monto,
        tasa_solicitada: input.tasaSolicitada,
        tasa_estandar: input.tasaEstandar,
        motivo: input.motivo,
        referencia: input.referencia,
        empeno_id: input.empenoId ?? null,
      })
      .select("id, folio")
      .single();
    if (error) throw error;
    await bitacoraAuto("Autorización solicitada", `${input.tipo} · tasa ${input.tasaSolicitada ?? "?"}%`, data.folio);
    await notificarSupervisorAutorizacion(input, data.folio);
    revalidatePath("/autorizaciones");
    return { id: data.id, folio: data.folio };
  }

  const store = getStore();
  const folio = siguienteFolio(store.autorizaciones, "AUT");
  const aut: Autorizacion = {
    id: nuevoId("aut"),
    folio,
    tipo: input.tipo,
    estado: "pendiente",
    solicitanteNombre: solicitante,
    autorizadorNombre: null,
    clienteNombre: input.clienteNombre,
    bien: input.bien,
    monto: input.monto,
    tasaSolicitada: input.tasaSolicitada,
    tasaEstandar: input.tasaEstandar,
    motivo: input.motivo,
    comentarioResolucion: null,
    referencia: input.referencia,
    empenoId: input.empenoId ?? null,
    creadoEn: new Date().toISOString(),
    resueltoEn: null,
  };
  store.autorizaciones.push(aut);
  await notificarSupervisorAutorizacion(input, aut.folio);
  revalidatePath("/autorizaciones");
  return { id: aut.id, folio: aut.folio };
}

/** Aprueba o rechaza una solicitud. Solo Dirección General (admin) o Gerente. */
export async function resolverAutorizacion(id: string, aprobada: boolean, comentario: string | null) {
  const u = await getUsuarioActual();
  if (!u || (u.rol !== "admin" && u.rol !== "gerente")) {
    throw new Error("Solo Dirección General puede autorizar.");
  }
  const estado = aprobada ? "aprobada" : "rechazada";
  const ahora = new Date().toISOString();
  let empenoId: string | null = null;
  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: aut } = await sb.from("autorizaciones").select("empeno_id").eq("id", id).maybeSingle();
    empenoId = aut?.empeno_id ?? null;
    const { error } = await sb
      .from("autorizaciones")
      .update({ estado, autorizador_nombre: u.nombre, comentario_resolucion: comentario, resuelto_en: ahora })
      .eq("id", id);
    if (error) throw error;
  } else {
    const a = getStore().autorizaciones.find((x) => x.id === id);
    if (a) {
      a.estado = estado;
      a.autorizadorNombre = u.nombre;
      a.comentarioResolucion = comentario;
      a.resueltoEn = ahora;
      empenoId = a.empenoId;
    }
  }

  // Efecto sobre el empeño en borrador ligado a la autorización.
  if (empenoId) {
    const emp = await obtenerEmpeno(empenoId);
    if (emp && emp.estado === "borrador") {
      if (aprobada) {
        if (supabaseConfigured) {
          await getServerSupabase().from("empenos").update({ estado: "activo" }).eq("id", empenoId).eq("estado", "borrador");
        } else {
          const e = getStore().empenos.find((x) => x.id === empenoId);
          if (e) e.estado = "activo";
        }
        // Recién ahora se entrega el préstamo: se registra la salida de caja.
        await registrarSalidaPrestamo(empenoId, emp.folio, emp.montoPrestado);
      } else {
        // Rechazado: el empeño se cancela y la prenda vuelve a estar disponible.
        if (supabaseConfigured) {
          const sb = getServerSupabase();
          await sb.from("empenos").update({ estado: "cancelado" }).eq("id", empenoId).eq("estado", "borrador");
          await sb.from("prendas").update({ estado: "en_avaluo" }).eq("id", emp.prendaId);
        } else {
          const e = getStore().empenos.find((x) => x.id === empenoId);
          if (e) e.estado = "cancelado";
          const p = getStore().prendas.find((x) => x.id === emp.prendaId);
          if (p) p.estado = "en_avaluo";
        }
      }
    }
  }

  await bitacoraAuto(aprobada ? "Autorización aprobada" : "Autorización rechazada", comentario, id);
  revalidatePath("/autorizaciones");
  if (empenoId) revalidatePath(`/empenos/${empenoId}`);
}

/**
 * Al crear un empeño desde una cotización, ésta queda como "convertida"
 * (¿Se empeñó? = Sí) y se anota el folio del contrato en sus notas.
 */
async function marcarCotizacionConvertida(cotizacionId: string | null | undefined, folioEmpeno: string) {
  if (!cotizacionId) return;
  try {
    const cot = await obtenerCotizacion(cotizacionId);
    if (!cot) return;
    const nota = `Convertida a empeño ${folioEmpeno}`;
    const notas = cot.notas ? `${cot.notas}\n${nota}` : nota;
    if (supabaseConfigured) {
      await getServerSupabase()
        .from("cotizaciones")
        .update({ se_empeno: true, motivo_no: null, estado: "convertida", notas })
        .eq("id", cotizacionId);
    } else {
      const c = getStore().cotizaciones.find((x) => x.id === cotizacionId);
      if (c) {
        c.seEmpeno = true;
        c.motivoNo = null;
        c.estado = "convertida";
        c.notas = notas;
      }
    }
    await bitacoraAuto("Cotización convertida a empeño", `${cot.folio} → ${folioEmpeno}`, cot.folio);
    revalidatePath("/cotizaciones");
  } catch {
    // No bloquear el empeño ya creado si falla la marca de la cotización.
  }
}

/** Marca el resultado de una cotización: si terminó en empeño o el motivo de rechazo. */
export async function marcarResultadoCotizacion(id: string, seEmpeno: boolean, motivo: string | null) {
  if (await esInvitado()) return;
  const estado: EstadoCotizacion = seEmpeno ? "convertida" : "rechazada";
  if (supabaseConfigured) {
    const { error } = await getServerSupabase()
      .from("cotizaciones")
      .update({ se_empeno: seEmpeno, motivo_no: seEmpeno ? null : motivo, estado })
      .eq("id", id);
    if (error) throw error;
  } else {
    const c = getStore().cotizaciones.find((x) => x.id === id);
    if (c) {
      c.seEmpeno = seEmpeno;
      c.motivoNo = seEmpeno ? null : motivo;
      c.estado = estado;
    }
  }
  revalidatePath("/cotizaciones");
}

// ----------------- AVALÚO DEL MECÁNICO -----------------

/** Envía la cotización del vehículo al mecánico para que dé su avalúo (retro). */
export async function solicitarAvaluoMecanico(cotizacionId: string): Promise<{ ok: boolean }> {
  if (await esInvitado()) return { ok: false };
  if (supabaseConfigured) {
    const { error } = await getServerSupabase()
      .from("cotizaciones")
      .update({ avaluo_estado: "solicitado" })
      .eq("id", cotizacionId);
    if (error) throw error;
  } else {
    const c = getStore().cotizaciones.find((x) => x.id === cotizacionId);
    if (c) c.avaluoEstado = "solicitado";
  }
  const cot = await obtenerCotizacion(cotizacionId);
  const tel = process.env.MECANICO_TEL;
  if (tel && cot) {
    const fb = cot.busquedaFacebook ? formatMXN(cot.busquedaFacebook) : "s/d";
    await enviarWhatsApp(
      tel,
      `🔧 Vehículo para avalúo\n${cot.descripcion}${cot.modelo ? ` (${cot.modelo})` : ""}\nValor de referencia (Facebook): ${fb}\n\nDa tu retroalimentación aquí:\n${APP_URL}/avaluos`
    ).catch(() => {});
  }
  revalidatePath("/cotizaciones");
  revalidatePath("/avaluos");
  return { ok: true };
}

/** El mecánico guarda su avalúo (monto, comentario y checklist) sobre el vehículo. */
export async function responderAvaluoMecanico(
  cotizacionId: string,
  monto: number,
  comentario: string | null,
  checklist: Record<string, string> | null = null
) {
  const u = await getUsuarioActual();
  if (!u || !["mecanico", "admin", "gerente"].includes(u.rol)) throw new Error("No autorizado");
  if (supabaseConfigured) {
    const { error } = await getServerSupabase()
      .from("cotizaciones")
      .update({ avaluo_mecanico: monto, comentario_mecanico: comentario, checklist_mecanico: checklist, avaluo_estado: "respondido" })
      .eq("id", cotizacionId);
    if (error) throw error;
  } else {
    const c = getStore().cotizaciones.find((x) => x.id === cotizacionId);
    if (c) {
      c.avaluoMecanico = monto;
      c.comentarioMecanico = comentario;
      c.checklistMecanico = checklist;
      c.avaluoEstado = "respondido";
    }
  }
  await bitacoraAuto("Avalúo del mecánico", `${formatMXN(monto)}`, cotizacionId);
  revalidatePath("/avaluos");
  revalidatePath("/cotizaciones");
}

/** Guarda la firma digital del consumidor en el empeño (respaldo electrónico). */
export async function guardarFirmaEmpeno(empenoId: string, firmaDataUrl: string) {
  if (await esInvitado()) return;
  // La firma (cadena vacía = borrar) debe ser una imagen dataURL de tamaño razonable.
  if (firmaDataUrl && (!firmaDataUrl.startsWith("data:image/") || firmaDataUrl.length > 400_000)) return;
  const empenoFirma = await obtenerEmpeno(empenoId);
  if (!empenoFirma) return;
  // No sobrescribir una firma ya registrada (evita manipulación desde el enlace público).
  if (empenoFirma.firmaCliente && firmaDataUrl) return;
  // Borrar una firma ya registrada (firmaDataUrl vacío) solo lo puede hacer
  // personal con sesión real — el enlace público de /firmar nunca debe poder
  // borrar una firma legal ya capturada.
  if (empenoFirma.firmaCliente && !firmaDataUrl) {
    const actual = await getUsuarioActual();
    if (!actual?.esSesionReal) return;
  }
  const ahora = new Date().toISOString();
  if (supabaseConfigured) {
    const { error } = await getServerSupabase()
      .from("empenos")
      .update({ firma_cliente: firmaDataUrl, firma_fecha: ahora })
      .eq("id", empenoId);
    if (error) throw error;
  } else {
    const e = getStore().empenos.find((x) => x.id === empenoId);
    if (e) {
      e.firmaCliente = firmaDataUrl;
      e.firmaFecha = ahora;
    }
  }
  await bitacoraAuto("Contrato firmado por el cliente", null, empenoId);
  revalidatePath(`/empenos/${empenoId}/contrato`);
  revalidatePath(`/firmar/${empenoId}`);
}

/** Envía al cliente por WhatsApp el enlace del contrato para que lo revise y firme. */
export async function enviarContratoWhatsApp(empenoId: string): Promise<void> {
  if (await esInvitado()) return;
  const e = await obtenerEmpeno(empenoId);
  if (!e) return;
  await enviarWhatsApp(
    e.cliente.telefono,
    `Hola ${e.cliente.nombre}, aquí está tu contrato de empeño ${e.folio}. Ábrelo para revisarlo y firmarlo:\n${APP_URL}/firmar/${empenoId}`
  ).catch(() => {});
  await bitacoraAuto("Contrato enviado al cliente por WhatsApp", null, e.folio);
  revalidatePath(`/empenos/${empenoId}/contrato`);
}

/** Adjunta un documento del vehículo (foto/PDF) a una cotización. */
export async function subirDocumentoCotizacion(cotizacionId: string, dataUrl: string): Promise<string | null> {
  if (await esInvitado()) return null;
  const p = dividirDataUrl(dataUrl);
  if (!p || !supabaseConfigured) return null;
  const sb = getServerSupabase();
  const ext = p.mime.split("/")[1] || "jpg";
  const path = `cotizaciones/${cotizacionId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const { error } = await sb.storage
    .from("prendas")
    .upload(path, Buffer.from(p.base64, "base64"), { contentType: p.mime, upsert: false });
  if (error) return null;
  const url = sb.storage.from("prendas").getPublicUrl(path).data.publicUrl;
  const { data } = await sb.from("cotizaciones").select("documentos").eq("id", cotizacionId).single();
  const docs = [...(((data?.documentos as string[]) ?? [])), url];
  await sb.from("cotizaciones").update({ documentos: docs }).eq("id", cotizacionId);
  await bitacoraAuto("Documento adjuntado a cotización", url, cotizacionId);
  revalidatePath("/cotizaciones");
  return url;
}

// ----------------- CITAS DE GPS -----------------

/** Avisa por WhatsApp al cliente y al equipo cuando se agenda una cita de GPS. */
async function notificarCitaAgendada(input: CitaGpsInput) {
  const dir = SUCURSAL.direccion ?? "";
  const cuando = `${formatFecha(input.fecha)} a las ${input.hora} hrs`;
  if (input.telefono) {
    const saludo = input.clienteNombre ? ` ${input.clienteNombre}` : "";
    await enviarWhatsApp(
      input.telefono,
      `Hola${saludo}, tu cita para la instalación del GPS quedó agendada:\n\n📅 ${cuando}\n📍 ${SUCURSAL.nombre} — ${dir}\n\nGracias por tu preferencia.`
    ).catch(() => {});
  }
  const equipo = process.env.GPS_EQUIPO_TEL;
  if (equipo) {
    await enviarWhatsApp(
      equipo,
      `🔔 Nueva cita de GPS\n${cuando}\nCliente: ${input.clienteNombre ?? "—"} (${input.telefono ?? "s/tel"})\nVehículo: ${input.vehiculo ?? "s/d"}`
    ).catch(() => {});
  }
}

export async function agendarCitaGps(input: CitaGpsInput): Promise<{ ok: boolean; error?: string }> {
  const actual = await getUsuarioActual();
  if (actual?.rol === "invitado") return { ok: false, error: "En modo demo no se agendan citas." };
  // Esta acción la usa tanto la página pública (sin sesión) como el personal
  // desde /gps/citas — el honeypot/rate-limit solo aplica al público.
  if (!actual?.esSesionReal) {
    if (input.honeypot) return { ok: true }; // bot: finge éxito, no revela que se detectó
    if (await limitadoPorIP("agendar-gps")) return { ok: false, error: "Demasiados intentos. Espera unos minutos." };
  }
  if (!input.fecha || !input.hora) return { ok: false, error: "Falta fecha u hora." };
  // Página pública: exigir nombre y un teléfono válido (mitiga abuso/spam).
  if (!input.clienteNombre || !input.clienteNombre.trim()) return { ok: false, error: "Falta el nombre." };
  if (!formatearNumeroMX(input.telefono)) return { ok: false, error: "Teléfono inválido." };
  if (input.fecha < hoyISO()) return { ok: false, error: "La fecha ya pasó." };

  if (supabaseConfigured) {
    const sb = getServerSupabase();
    const { data: ocupado } = await sb
      .from("citas_gps")
      .select("id")
      .eq("fecha", input.fecha)
      .eq("hora", input.hora)
      .neq("estado", "cancelada");
    if (ocupado && ocupado.length > 0) return { ok: false, error: "Ese horario ya está ocupado." };
    const { error } = await sb.from("citas_gps").insert({
      fecha: input.fecha,
      hora: input.hora,
      cliente_nombre: input.clienteNombre,
      telefono: telefonoParaGuardar(input.telefono),
      vehiculo: input.vehiculo,
      notas: input.notas,
      estado: "agendada",
    });
    if (error) throw error;
    await bitacoraAuto("Cita de GPS agendada", `${input.fecha} ${input.hora}`, input.clienteNombre);
    await notificarCitaAgendada(input);
    revalidatePath("/gps/citas");
    return { ok: true };
  }

  const store = getStore();
  if (store.citasGps.some((c) => c.fecha === input.fecha && c.hora === input.hora && c.estado !== "cancelada")) {
    return { ok: false, error: "Ese horario ya está ocupado." };
  }
  const cita: CitaGps = {
    id: nuevoId("cita"),
    fecha: input.fecha,
    hora: input.hora,
    clienteNombre: input.clienteNombre,
    telefono: telefonoParaGuardar(input.telefono),
    vehiculo: input.vehiculo,
    empenoId: null,
    estado: "agendada",
    notas: input.notas,
    creadoEn: new Date().toISOString(),
  };
  store.citasGps.push(cita);
  await notificarCitaAgendada(input);
  revalidatePath("/gps/citas");
  return { ok: true };
}

/** Guarda el checklist diario de revisión física de vehículos en resguardo. */
export async function guardarChecklistVehicular(
  responsable: string,
  filas: FilaChecklistVehiculo[],
  incidencias: string | null
) {
  const u = await getUsuarioActual();
  if (!u || !["admin", "gerente", "lider", "cajero", "mecanico"].includes(u.rol)) throw new Error("No autorizado.");
  if (!responsable.trim() || filas.length === 0) throw new Error("Falta el responsable o no hay vehículos para revisar.");
  const fecha = hoyISO();

  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("checklists_vehiculares").insert({
      fecha,
      responsable: responsable.trim(),
      filas,
      incidencias: incidencias?.trim() || null,
    });
    if (error) throw error;
  } else {
    getStore().checklistsVehiculares.unshift({
      id: nuevoId("cv"),
      fecha,
      responsable: responsable.trim(),
      filas,
      incidencias: incidencias?.trim() || null,
      creadoEn: new Date().toISOString(),
    });
  }
  await bitacoraAuto("Checklist diario de vehículos", `${filas.length} vehículo(s) revisados`, responsable.trim());
  revalidatePath("/checklist-vehiculos");
}

/** Recordatorio de citas de GPS del día siguiente (para el cron). */
export async function enviarRecordatoriosCitasGps(): Promise<{ enviados: number; fallidos: number }> {
  const manana = sumarDiasISO(hoyISO(), 1);
  const citas = (await listarCitasGps()).filter(
    (c) => c.estado === "agendada" && c.fecha === manana && c.telefono
  );
  let enviados = 0;
  let fallidos = 0;
  for (const c of citas) {
    const r = await enviarWhatsApp(
      c.telefono,
      `Recordatorio: mañana ${formatFecha(c.fecha)} a las ${c.hora} hrs es tu cita de instalación de GPS en ${SUCURSAL.nombre}, ${SUCURSAL.direccion ?? ""}. Te esperamos.`
    );
    if (r.ok) enviados++;
    else fallidos++;
  }
  return { enviados, fallidos };
}

// ----------------- ENCUESTA DE SATISFACCIÓN -----------------

/** Guarda una respuesta de la encuesta (pública, la responde el cliente). */
export async function guardarEncuesta(input: EncuestaInput, honeypot?: string): Promise<{ ok: boolean }> {
  if (honeypot) return { ok: true }; // bot: finge éxito, no revela que se detectó
  if (await limitadoPorIP("encuesta")) return { ok: false };
  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("encuestas").insert({
      amable: input.amable,
      tiempo_adecuado: input.tiempoAdecuado,
      resolvio_dudas: input.resolvioDudas,
      ofrecio_alternativas: input.ofrecioAlternativas,
      profesionalismo_satisfecho: input.profesionalismoSatisfecho,
      comunicacion_facil: input.comunicacionFacil,
      horario_satisfecho: input.horarioSatisfecho,
      calificacion: input.calificacion,
      comentario: input.comentario,
    });
    if (error) throw error;
  } else {
    getStore().encuestas.push({ id: nuevoId("enc"), ...input, creadoEn: new Date().toISOString() });
  }
  revalidatePath("/encuestas");
  return { ok: true };
}

export async function actualizarEstadoCitaGps(id: string, estado: EstadoCitaGps) {
  if (await esInvitado()) return;
  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("citas_gps").update({ estado }).eq("id", id);
    if (error) throw error;
  } else {
    const c = getStore().citasGps.find((x) => x.id === id);
    if (c) c.estado = estado;
  }
  revalidatePath("/gps/citas");
}

// ----------------- AJUSTES (Dirección, % de préstamo, días festivos) -----------------

const SQL_AJUSTES_AYUDA =
  "Falta la tabla `ajustes` en Supabase. Ejecuta supabase/ajustes.sql en el SQL Editor y vuelve a intentar.";

async function guardarAjuste<K extends ClaveAjuste>(clave: K, valor: Ajustes[K]) {
  const u = await soloDireccion();
  await escribirAjuste(clave, valor, u.nombre);
  await bitacoraAuto("Ajustes actualizados", clave, null);
  revalidatePath("/", "layout");
}

/** Escribe un ajuste SIN validar el rol (quien llama ya lo validó). */
async function escribirAjuste<K extends ClaveAjuste>(clave: K, valor: Ajustes[K], por: string | null = null) {
  if (supabaseConfigured) {
    const { error } = await getServerSupabase()
      .from("ajustes")
      .upsert({ clave, valor, actualizado_en: new Date().toISOString(), actualizado_por: por });
    if (error) {
      if (/ajustes/i.test(error.message) && /(not exist|schema cache|not find)/i.test(error.message)) {
        throw new Error(SQL_AJUSTES_AYUDA);
      }
      throw error;
    }
  } else {
    getStore().ajustes[clave] = structuredClone(valor);
  }
}

export async function guardarAjustesDireccion(form: FormData) {
  const correo = s(form, "correo").toLowerCase();
  const whatsappRaw = s(form, "whatsapp");
  if (correo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) throw new Error("Correo de Dirección inválido.");
  const whatsapp = whatsappRaw.trim() ? formatearNumeroMX(whatsappRaw) : "";
  if (whatsapp === null) throw new Error("WhatsApp de Dirección inválido: captura 10 dígitos (o con 52/521).");
  await guardarAjuste("direccion", { correo, whatsapp });
}

export async function guardarAjustesPrestamo(form: FormData) {
  const umbral = num(form, "umbral");
  const pctHastaUmbral = num(form, "pctHastaUmbral");
  const pctArribaUmbral = num(form, "pctArribaUmbral");
  const pctValido = (p: number) => p > 0 && p <= 100;
  if (!(umbral >= 0)) throw new Error("El monto del umbral debe ser 0 o mayor.");
  if (!pctValido(pctHastaUmbral) || !pctValido(pctArribaUmbral)) {
    throw new Error("Los porcentajes de préstamo deben estar entre 1 y 100.");
  }
  await guardarAjuste("prestamo", { umbral, pctHastaUmbral, pctArribaUmbral });
}

export async function guardarAjustesDesempeno(form: FormData) {
  const modo = s(form, "modo");
  if (modo !== "completo" && modo !== "proporcional" && modo !== "gracia") throw new Error("Modo inválido.");
  const diasGracia = Math.round(num(form, "diasGracia"));
  if (!(diasGracia >= 0 && diasGracia <= 15)) throw new Error("Los días de gracia deben estar entre 0 y 15.");
  await guardarAjuste("desempeno", { modo, diasGracia });
}

export async function guardarAjustesHorario(form: FormData) {
  const reHora = /^([01]\d|2[0-3]):[0-5]\d$/;
  const turno = (pre: string, nombre: string) => {
    const abierto = form.get(`${pre}Abierto`) === "on";
    const abre = s(form, `${pre}Abre`) || "09:00";
    const cierra = s(form, `${pre}Cierra`) || "13:00";
    if (!reHora.test(abre) || !reHora.test(cierra)) throw new Error(`Hora inválida en ${nombre}.`);
    if (abierto && abre >= cierra) throw new Error(`En ${nombre} la hora de cierre debe ser después de la de apertura.`);
    return { abierto, abre, cierra };
  };
  await guardarAjuste("horario", {
    lunesViernes: turno("lv", "lunes a viernes"),
    sabado: turno("sab", "sábado"),
    domingo: turno("dom", "domingo"),
  });
}

function normalizarFestivos(lista: DiaFestivo[]): DiaFestivo[] {
  const porFecha = new Map<string, DiaFestivo>();
  for (const f of lista) porFecha.set(f.fecha, f);
  return [...porFecha.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
}

export async function agregarDiaFestivo(form: FormData) {
  const fecha = s(form, "fecha");
  const nombre = s(form, "nombre") || "Día festivo";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error("Fecha inválida.");
  const { festivos } = await obtenerAjustes();
  await guardarAjuste("festivos", normalizarFestivos([...festivos, { fecha, nombre }]));
}

export async function eliminarDiaFestivo(fecha: string) {
  const { festivos } = await obtenerAjustes();
  await guardarAjuste("festivos", festivos.filter((f) => f.fecha !== fecha));
}

/** Precarga los días de descanso obligatorio (Art. 74 LFT) del año indicado. */
export async function cargarFestivosOficiales(form: FormData) {
  const anio = Math.round(num(form, "anio"));
  if (!(anio >= 2000 && anio <= 2100)) throw new Error("Año inválido.");
  const { festivos } = await obtenerAjustes();
  await guardarAjuste("festivos", normalizarFestivos([...festivosMexicoConNombre(anio), ...festivos]));
}

// ----------------- REPORTE A DIRECCIÓN -----------------

/** Manda por WhatsApp a Dirección el reporte del periodo (número de /configuracion). */
export async function enviarReporteDireccion(desde: string, hasta: string): Promise<{ ok: boolean; mensaje: string }> {
  const u = await getUsuarioActual();
  if (!u || !["admin", "gerente"].includes(u.rol)) return { ok: false, mensaje: "Solo Gerencia o Dirección pueden enviar el reporte." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) return { ok: false, mensaje: "Rango de fechas inválido." };
  const { direccion } = await obtenerAjustes();
  if (!direccion.whatsapp) return { ok: false, mensaje: "Falta el WhatsApp de Dirección en Configuración." };
  const [empenos, pagos, ventas, prendas] = await Promise.all([listarEmpenos(), listarPagos(), listarVentas(), listarPrendas()]);
  const rep = calcularReporteSemanal(empenos, pagos, ventas, desde, hasta, prendas);
  const res = await enviarWhatsApp(direccion.whatsapp, textoReporte(rep, SUCURSAL.nombre));
  await bitacoraAuto("Reporte enviado a Dirección", res.ok ? `WhatsApp ${desde} a ${hasta}` : `Falló: ${res.error}`, null);
  return res.ok
    ? { ok: true, mensaje: "Reporte enviado por WhatsApp a Dirección." }
    : { ok: false, mensaje: `No se pudo enviar: ${res.error}` };
}

// ----------------- CHECKLIST SEMANAL (viernes, video/fotos 360°) -----------------

const ROLES_CHECKLIST = ["admin", "gerente", "lider", "cajero", "mecanico"];

/**
 * Prepara la subida directa de un video/foto al bucket "prendas" (el navegador
 * sube el archivo con la liga firmada: los videos superan el límite de las
 * acciones del servidor).
 */
export async function crearSubidaChecklist(
  prendaId: string,
  nombreArchivo: string
): Promise<{ ok: true; urlSubida: string; urlPublica: string } | { ok: false; error: string }> {
  const u = await getUsuarioActual();
  if (!u || !ROLES_CHECKLIST.includes(u.rol)) return { ok: false, error: "No autorizado." };
  if (!supabaseConfigured) return { ok: false, error: "La subida de archivos requiere Supabase." };
  const ext = (nombreArchivo.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "mp4";
  const path = `checklist-semanal/${prendaId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const sb = getServerSupabase();
  const { data, error } = await sb.storage.from("prendas").createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: error?.message ?? "No se pudo preparar la subida." };
  return { ok: true, urlSubida: data.signedUrl, urlPublica: sb.storage.from("prendas").getPublicUrl(path).data.publicUrl };
}

export async function guardarChecklistSemanal(input: {
  prendaId: string;
  semana: string;
  responsable: string;
  archivos: string[];
  observaciones: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const u = await getUsuarioActual();
  if (!u || !ROLES_CHECKLIST.includes(u.rol)) return { ok: false, error: "No autorizado." };
  if (!input.responsable.trim()) return { ok: false, error: "Falta el responsable." };
  if (input.archivos.length === 0) return { ok: false, error: "Sube al menos un video o foto del vehículo." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.semana)) return { ok: false, error: "Semana inválida." };
  const fila = {
    prenda_id: input.prendaId,
    semana: input.semana,
    responsable: input.responsable.trim(),
    archivos: input.archivos,
    observaciones: input.observaciones?.trim() || null,
  };
  if (supabaseConfigured) {
    const { error } = await getServerSupabase().from("checklists_semanales").insert(fila);
    if (error) {
      return {
        ok: false,
        error: /checklists_semanales/.test(error.message)
          ? "Falta la tabla de revisiones semanales: ejecuta supabase/ajustes.sql en Supabase."
          : error.message,
      };
    }
  } else {
    getStore().checklistsSemanales.unshift({
      id: nuevoId("cs"),
      prendaId: fila.prenda_id,
      semana: fila.semana,
      responsable: fila.responsable,
      archivos: fila.archivos,
      observaciones: fila.observaciones,
      creadoEn: new Date().toISOString(),
    });
  }
  await bitacoraAuto("Revisión semanal de vehículo", `Semana ${input.semana}`, null);
  revalidatePath("/checklist-vehiculos");
  revalidatePath(`/prendas/${input.prendaId}`);
  return { ok: true };
}

// ----------------- ASISTENTE DE COTIZACIÓN (IA) -----------------

/** "¿Cuánto le presto por…?" — estimado con base en el historial de la sucursal. */
export async function preguntarCotizador(pregunta: string): Promise<{ ok: boolean; respuesta: string }> {
  const u = await getUsuarioActual();
  if (!u || u.rol === "invitado") return { ok: false, respuesta: "Inicia sesión con tu usuario para usar el asistente." };
  const q = pregunta.trim().slice(0, 500);
  if (!q) return { ok: false, respuesta: "Escribe qué quieres cotizar." };
  if (await limitadoPorIP("cotizador-ia", 30, 10 * 60 * 1000)) {
    return { ok: false, respuesta: "Demasiadas preguntas seguidas. Espera unos minutos." };
  }
  const { responderCotizacion } = await import("@/lib/cotizadorIA");
  return { ok: true, respuesta: await responderCotizacion(q) };
}

// ----------------- FOLIO DE CONTRATOS (con contraseña de Dirección) -----------------

/** Confirma la contraseña del usuario admin en sesión (Supabase Auth o tabla `usuarios`). */
async function verificarPasswordAdmin(password: string): Promise<boolean> {
  const u = await getUsuarioActual();
  if (!u || u.rol !== "admin" || !password) return false;
  if (!supabaseConfigured) {
    // Modo demo local sin BD: no hay contra qué validar.
    return process.env.NODE_ENV !== "production" && !u.esSesionReal;
  }
  const sb = getServerSupabase();
  const { data: fila } = await sb.from("usuarios").select("email, password_hash").eq("id", u.uid).maybeSingle();
  let email = (fila?.email as string | undefined) ?? null;
  if (!email) {
    const { data } = await sb.auth.admin.getUserById(u.uid).catch(() => ({ data: { user: null } }));
    email = data.user?.email ?? null;
  }
  if (email) {
    const { data: auth } = await getAuthSupabase().auth.signInWithPassword({ email, password });
    if (auth.user) return true;
  }
  if (fila?.password_hash) {
    return verifyPassword(password, fila.password_hash as string);
  }
  return false;
}

export type EstadoFormulario = { ok: boolean; mensaje: string } | null;

/** Define el número del SIGUIENTE contrato de empeño. Requiere la contraseña de Dirección. */
export async function cambiarFolioEmpeno(_prev: EstadoFormulario, form: FormData): Promise<EstadoFormulario> {
  const u = await getUsuarioActual();
  if (!u || u.rol !== "admin") return { ok: false, mensaje: "Solo Dirección General puede cambiar el folio." };
  const n = Math.floor(num(form, "siguienteEmpeno"));
  if (!Number.isFinite(n) || n < 1 || n > 99999999) return { ok: false, mensaje: "Captura un número de folio válido." };
  if (!(await verificarPasswordAdmin(s(form, "password")))) {
    await bitacoraAuto("Intento fallido de cambio de folio", `Contraseña incorrecta (folio ${n})`, null);
    return { ok: false, mensaje: "Contraseña de administrador incorrecta." };
  }
  // No se puede repetir un folio que ya existe.
  let maxUsado = 0;
  if (supabaseConfigured) {
    const { data } = await getServerSupabase().from("empenos").select("folio");
    for (const r of data ?? []) maxUsado = Math.max(maxUsado, numeroDeFolio(String(r.folio ?? "")));
  } else {
    for (const e of getStore().empenos) maxUsado = Math.max(maxUsado, numeroDeFolio(e.folio));
  }
  if (n <= maxUsado) {
    return {
      ok: false,
      mensaje: `Ya existe el contrato ${formatoFolioEmpeno(maxUsado)}. El siguiente folio debe ser ${maxUsado + 1} o mayor (borra primero los contratos de prueba si quieres reiniciar).`,
    };
  }
  const anterior = (await obtenerAjustes()).folios.siguienteEmpeno;
  await escribirAjuste("folios", { siguienteEmpeno: n }, u.nombre);
  await bitacoraAuto("Folio de contratos actualizado", `Siguiente folio: ${formatoFolioEmpeno(anterior)} → ${formatoFolioEmpeno(n)}`, null);
  revalidatePath("/configuracion");
  return { ok: true, mensaje: `Listo. El siguiente contrato será ${formatoFolioEmpeno(n)}.` };
}

// ----------------- TIENDA EN LÍNEA (artículos en remate) -----------------

/** Publica / oculta un artículo en remate en la tienda pública, con su precio al público. */
export async function guardarArticuloTienda(prendaId: string, form: FormData) {
  const u = await getUsuarioActual();
  if (!u || u.rol === "invitado") return;
  if (!puedeAcceder(u.rol, "/remates/tienda")) throw new Error("No autorizado.");
  const prenda = await obtenerPrenda(prendaId);
  if (!prenda) throw new Error("Artículo no encontrado.");
  const precio = num(form, "precio");
  const { tienda } = await obtenerAjustes();
  const previo = tienda.articulos[prendaId];
  const articulo: ArticuloTienda = {
    // Desde /ventas la visibilidad la maneja el switch: el formulario de publicación la conserva.
    visible: form.get("conservarVisible") === "1" ? (previo?.visible ?? false) : form.get("visible") === "on",
    precio: precio > 0 ? round2(precio) : null,
    destacado: form.get("destacado") === "on",
    descripcion: sn(form, "descripcion"),
  };
  await escribirAjuste("tienda", { articulos: { ...tienda.articulos, [prendaId]: articulo } }, u.nombre);
  if (!previo || previo.visible !== articulo.visible) {
    await bitacoraAuto(articulo.visible ? "Artículo publicado en tienda" : "Artículo retirado de tienda", prenda.descripcion, prenda.folio);
  }
  revalidatePath("/ventas");
  revalidatePath("/remates");
  revalidatePath("/tienda");
}

/** Estrella rápida "Destacado" (desde /ventas): solo cambia el destacado, conserva lo demás. */
export async function cambiarDestacadoTienda(prendaId: string, destacado: boolean): Promise<{ ok: boolean; mensaje?: string }> {
  const u = await getUsuarioActual();
  if (!u || u.rol === "invitado") return { ok: false, mensaje: "Modo demo: no se guardan cambios." };
  if (!puedeAcceder(u.rol, "/remates/tienda")) return { ok: false, mensaje: "No autorizado." };
  const prenda = await obtenerPrenda(prendaId);
  if (!prenda || prenda.estado !== "en_venta") return { ok: false, mensaje: "El artículo ya no está a la venta." };
  const { tienda } = await obtenerAjustes();
  const previo: ArticuloTienda = tienda.articulos[prendaId] ?? { visible: false, precio: null, destacado: false, descripcion: null };
  await escribirAjuste("tienda", { articulos: { ...tienda.articulos, [prendaId]: { ...previo, destacado } } }, u.nombre);
  revalidatePath("/ventas");
  revalidatePath("/tienda");
  return { ok: true };
}

/** Switch rápido "Mostrar en tienda" (desde /ventas): solo cambia la visibilidad, conserva precio y descripción. */
export async function cambiarVisibleTienda(prendaId: string, visible: boolean): Promise<{ ok: boolean; mensaje?: string }> {
  const u = await getUsuarioActual();
  if (!u || u.rol === "invitado") return { ok: false, mensaje: "Modo demo: no se guardan cambios." };
  if (!puedeAcceder(u.rol, "/remates/tienda")) return { ok: false, mensaje: "No autorizado." };
  const prenda = await obtenerPrenda(prendaId);
  if (!prenda || prenda.estado !== "en_venta") return { ok: false, mensaje: "El artículo ya no está a la venta." };
  const { tienda } = await obtenerAjustes();
  const previo: ArticuloTienda = tienda.articulos[prendaId] ?? { visible: false, precio: null, destacado: false, descripcion: null };
  await escribirAjuste("tienda", { articulos: { ...tienda.articulos, [prendaId]: { ...previo, visible } } }, u.nombre);
  await bitacoraAuto(visible ? "Artículo publicado en tienda" : "Artículo retirado de tienda", prenda.descripcion, prenda.folio);
  revalidatePath("/ventas");
  revalidatePath("/remates/tienda");
  revalidatePath("/remates");
  revalidatePath("/tienda");
  return { ok: true };
}
