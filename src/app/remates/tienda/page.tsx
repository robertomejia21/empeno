import { redirect } from "next/navigation";

// La administración de la tienda en línea se fusionó con el punto de venta (/ventas).
export default async function TiendaAdminPage({ searchParams }: { searchParams: Promise<{ ver?: string }> }) {
  const { ver } = await searchParams;
  redirect(ver ? `/ventas?ver=${encodeURIComponent(ver)}` : "/ventas");
}
