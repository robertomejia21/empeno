import { getUsuarioActual } from "@/lib/session";
import { puedeAcceder } from "@/lib/auth";
import { rangoMesActual } from "@/lib/reporteSemanal";
import { obtenerEstadoCuentaFiscal, leerIsr, leerFecha } from "@/lib/contabilidadServer";
import { estadoCuentaFiscalPdf } from "@/lib/contabilidadPdf";
import { hoySucursal } from "@/lib/contabilidad";
import { bitacoraAuto } from "@/lib/bitacora";

/** PDF del estado de cuenta fiscal. Solo Dirección General (admin). */
export async function GET(req: Request) {
  const actual = await getUsuarioActual();
  if (!actual) return new Response("No autorizado", { status: 401 });
  if (!puedeAcceder(actual.rol, "/contabilidad")) return new Response("No autorizado", { status: 403 });

  const sp = new URL(req.url).searchParams;
  const mes = rangoMesActual(hoySucursal());
  const desde = leerFecha(sp.get("desde")) ?? mes.desde;
  const hasta = leerFecha(sp.get("hasta")) ?? mes.hasta;
  if (desde > hasta) return new Response("Rango de fechas inválido", { status: 400 });

  const r = await obtenerEstadoCuentaFiscal(desde, hasta, leerIsr(sp.get("isr")));
  const bytes = await estadoCuentaFiscalPdf(r);
  await bitacoraAuto("Estado de cuenta fiscal descargado", `Del ${desde} al ${hasta}`, null);
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="estado_cuenta_fiscal_${desde}_a_${hasta}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
