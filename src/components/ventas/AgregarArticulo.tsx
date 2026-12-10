"use client";

import { useActionState, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { CheckCircle2, ImagePlus, PackagePlus, Plus, X } from "lucide-react";
import { agregarArticuloVenta, type ResultadoOperacion } from "@/lib/actions";

const CATEGORIAS = [
  "Joyería",
  "Electrónica",
  "Herramientas",
  "Relojes",
  "Vehículos",
  "Instrumentos",
  "Electrodomésticos",
  "Otro",
] as const;

const ORIGENES = ["Compra directa", "Consignación", "Inventario propio", "Empeño anterior", "Otro"] as const;

const inputCls =
  "w-full rounded-lg border border-border bg-surface-2 px-2.5 py-2 text-sm text-foreground outline-none transition focus:border-primary-2 focus:bg-surface focus:ring-2 focus:ring-primary-2/20";

const MAX_FOTOS = 8;

/** Reduce la foto a máx. 1600 px en JPEG para no exceder el límite de subida. */
async function comprimir(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file);
    const escala = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * escala);
    canvas.height = Math.round(bmp.height * escala);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/** Botón «Agregar artículo» + modal para dar de alta un artículo directamente a la venta. */
export function AgregarArticulo({ habilitado, puedePublicar }: { habilitado: boolean; puedePublicar: boolean }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [n, setN] = useState(0);
  const [abierto, setAbierto] = useState(false);

  const abrir = () => {
    if (!habilitado) {
      alert("Modo demo: no se guardan cambios.");
      return;
    }
    setN((x) => x + 1);
    setAbierto(true);
    dlg.current?.showModal();
  };

  return (
    <>
      <button
        type="button"
        onClick={abrir}
        className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-fg shadow-soft hover:opacity-90"
      >
        <Plus className="h-4 w-4" aria-hidden /> Agregar artículo
      </button>
      <dialog
        ref={dlg}
        onClose={() => setAbierto(false)}
        className="m-auto w-[min(680px,96vw)] max-h-[94vh] overflow-y-auto rounded-2xl border border-border bg-surface p-0 text-foreground shadow-elevated backdrop:bg-black/40"
      >
        {abierto && <FormArticulo key={n} puedePublicar={puedePublicar} cerrar={() => dlg.current?.close()} />}
      </dialog>
    </>
  );
}

function Campo({
  etiqueta,
  children,
  className = "",
}: {
  etiqueta: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-[11px] font-medium text-muted">{etiqueta}</span>
      {children}
    </label>
  );
}

function FormArticulo({ puedePublicar, cerrar }: { puedePublicar: boolean; cerrar: () => void }) {
  const [res, accion] = useActionState<ResultadoOperacion | null, FormData>(agregarArticuloVenta, null);
  const [categoria, setCategoria] = useState<string>("Otro");
  const [publicar, setPublicar] = useState(puedePublicar);
  const [fotos, setFotos] = useState<{ file: File; url: string }[]>([]);
  const [procesando, setProcesando] = useState(false);

  const agregarFotos = async (lista: FileList | null) => {
    if (!lista?.length) return;
    setProcesando(true);
    const nuevas = await Promise.all(
      Array.from(lista)
        .slice(0, MAX_FOTOS - fotos.length)
        .map(async (f) => {
          const file = await comprimir(f);
          return { file, url: URL.createObjectURL(file) };
        })
    );
    setFotos((prev) => [...prev, ...nuevas].slice(0, MAX_FOTOS));
    setProcesando(false);
  };
  const quitarFoto = (i: number) =>
    setFotos((prev) => {
      URL.revokeObjectURL(prev[i].url);
      return prev.filter((_, j) => j !== i);
    });

  if (res?.ok) {
    return (
      <div className="p-6 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-success" aria-hidden />
        <p className="mt-3 text-lg font-bold">Artículo agregado</p>
        <p className="mt-1 text-sm text-muted">{res.mensaje}</p>
        <div className="mt-5 flex justify-center">
          <button type="button" onClick={cerrar} className="rounded-lg bg-primary px-5 py-2 text-sm font-medium text-primary-fg">
            Listo
          </button>
        </div>
      </div>
    );
  }

  const esJoya = categoria === "Joyería" || categoria === "Relojes";
  const esVehiculo = categoria === "Vehículos";

  return (
    <form
      action={(fd) => {
        fd.delete("fotos");
        fotos.forEach((f) => fd.append("fotos", f.file));
        return accion(fd);
      }}
    >
      {/* Encabezado */}
      <div className="flex items-start gap-3 border-b border-border p-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
          <PackagePlus className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold">Agregar artículo a la venta</p>
          <p className="text-xs text-muted">Mercancía que no viene de un empeño: compra, consignación o inventario propio.</p>
        </div>
        <button type="button" onClick={cerrar} className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-foreground" aria-label="Cerrar">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="space-y-5 p-4">
        {/* Artículo */}
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Artículo</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            <Campo etiqueta="Categoría *">
              <select name="categoria" value={categoria} onChange={(e) => setCategoria(e.target.value)} className={inputCls}>
                {CATEGORIAS.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="Descripción *" className="sm:col-span-2">
              <input name="descripcion" required maxLength={200} placeholder="Ej. Pantalla Samsung 55” 4K" className={inputCls} />
            </Campo>
            <Campo etiqueta="Marca">
              <input name="marca" maxLength={80} className={inputCls} />
            </Campo>
            <Campo etiqueta={esVehiculo ? "Año / modelo" : "Modelo"}>
              <input name="modelo" maxLength={80} className={inputCls} />
            </Campo>
            <Campo etiqueta="Color">
              <input name="color" maxLength={40} className={inputCls} />
            </Campo>
            <Campo etiqueta={esVehiculo ? "No. de serie / NIV" : "No. de serie"}>
              <input name="serie" maxLength={80} className={inputCls} />
            </Campo>
            {esVehiculo && (
              <>
                <Campo etiqueta="Submarca / línea">
                  <input name="submarca" maxLength={80} className={inputCls} />
                </Campo>
                <Campo etiqueta="Placas">
                  <input name="placas" maxLength={20} className={inputCls} />
                </Campo>
              </>
            )}
            {esJoya && (
              <>
                <Campo etiqueta="Metal">
                  <select name="metal" defaultValue="" className={inputCls}>
                    <option value="">—</option>
                    <option>Oro</option>
                    <option>Plata</option>
                    <option>Oro blanco</option>
                    <option>Platino</option>
                    <option>Acero</option>
                    <option>Otro</option>
                  </select>
                </Campo>
                <Campo etiqueta="Kilataje">
                  <select name="kilataje" defaultValue="" className={inputCls}>
                    <option value="">—</option>
                    <option>10k</option>
                    <option>14k</option>
                    <option>18k</option>
                    <option>24k</option>
                    <option>.925</option>
                  </select>
                </Campo>
                <Campo etiqueta="Gramos">
                  <input name="gramos" type="number" min={0} step="0.01" className={inputCls} />
                </Campo>
              </>
            )}
          </div>
        </fieldset>

        {/* Precio */}
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Precio y origen</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            <Campo etiqueta="Precio de venta *">
              <input name="precioVenta" type="number" min={1} step="0.01" required placeholder="0.00" className={inputCls} />
            </Campo>
            <Campo etiqueta="Valor de referencia (avalúo)">
              <input name="valorAvaluo" type="number" min={0} step="0.01" placeholder="= precio de venta" className={inputCls} />
            </Campo>
            <Campo etiqueta="Costo de adquisición">
              <input name="costo" type="number" min={0} step="0.01" placeholder="Opcional" className={inputCls} />
            </Campo>
            <Campo etiqueta="Origen">
              <select name="origen" defaultValue="Inventario propio" className={inputCls}>
                {ORIGENES.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </Campo>
            <Campo etiqueta="Ubicación / resguardo" className="sm:col-span-2">
              <input name="ubicacionResguardo" maxLength={120} placeholder="Ej. Vitrina 2, Matriz" className={inputCls} />
            </Campo>
            <Campo etiqueta="Notas internas" className="sm:col-span-3">
              <textarea name="notas" rows={2} maxLength={500} placeholder="Estado, accesorios incluidos, detalles…" className={inputCls} />
            </Campo>
          </div>
          <p className="text-[11px] text-muted">
            El valor de referencia se usa para validar descuentos al vender. Si compraste el artículo con dinero de caja, regístralo mejor en Compras.
          </p>
        </fieldset>

        {/* Fotos */}
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
            Fotos ({fotos.length}/{MAX_FOTOS})
          </legend>
          <div className="flex flex-wrap gap-2">
            {fotos.map((f, i) => (
              <div key={f.url} className="relative h-20 w-20 overflow-hidden rounded-lg border border-border">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.url} alt="" className="h-full w-full object-cover" />
                <button
                  type="button"
                  onClick={() => quitarFoto(i)}
                  className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80"
                  aria-label="Quitar foto"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {fotos.length < MAX_FOTOS && (
              <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border bg-surface-2 text-[11px] text-muted hover:text-foreground">
                <ImagePlus className="h-5 w-5" aria-hidden />
                {procesando ? "Procesando…" : "Agregar"}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    agregarFotos(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </div>
        </fieldset>

        {/* Tienda en línea */}
        <fieldset className="space-y-2 rounded-xl border border-border p-3">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted">Tienda en línea</legend>
          {puedePublicar ? (
            <>
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="publicar"
                  checked={publicar}
                  onChange={(e) => setPublicar(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                Publicar en la tienda en línea
              </label>
              {publicar && (
                <>
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <input type="checkbox" name="destacado" className="h-4 w-4 accent-primary" />
                    Destacado en la tienda
                  </label>
                  <Campo etiqueta="Descripción para el público">
                    <textarea
                      name="descripcionPublica"
                      rows={2}
                      maxLength={300}
                      placeholder="Opcional: si no, se muestra la descripción del artículo"
                      className={inputCls}
                    />
                  </Campo>
                </>
              )}
            </>
          ) : (
            <p className="text-xs text-muted">Tu usuario no puede publicar en la tienda; el artículo quedará solo a la venta en mostrador.</p>
          )}
        </fieldset>

        {res && !res.ok && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{res.mensaje}</p>}
      </div>

      <div className="sticky bottom-0 flex justify-end gap-2 border-t border-border bg-surface p-4">
        <button type="button" onClick={cerrar} className="rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-surface-2">
          Cancelar
        </button>
        <BotonGuardar deshabilitado={procesando} />
      </div>
    </form>
  );
}

function BotonGuardar({ deshabilitado }: { deshabilitado: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || deshabilitado}
      className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2 text-sm font-medium text-primary-fg hover:opacity-90 disabled:opacity-60"
    >
      <PackagePlus className="h-4 w-4" aria-hidden />
      {pending ? "Guardando…" : "Agregar a la venta"}
    </button>
  );
}
