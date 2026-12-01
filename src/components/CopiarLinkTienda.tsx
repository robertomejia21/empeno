"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink, Globe } from "lucide-react";

/** Liga pública de la tienda con botón para copiarla rápido (para WhatsApp, redes, etc.). */
export function CopiarLinkTienda({ url }: { url: string }) {
  const [copiado, setCopiado] = useState(false);

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Respaldo para navegadores sin permiso de portapapeles.
      const t = document.createElement("textarea");
      t.value = url;
      document.body.appendChild(t);
      t.select();
      document.execCommand("copy");
      t.remove();
    }
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2000);
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 shadow-soft">
      <Globe className="h-4 w-4 shrink-0 text-primary" aria-hidden />
      <span className="text-xs font-medium text-muted">Tienda en línea:</span>
      <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 truncate text-sm font-medium text-foreground hover:text-primary">
        {url.replace(/^https?:\/\//, "")} <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
      </a>
      <button
        type="button"
        onClick={copiar}
        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
          copiado ? "bg-success text-white" : "bg-primary text-primary-fg hover:opacity-90"
        }`}
      >
        {copiado ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
        {copiado ? "¡Copiado!" : "Copiar link"}
      </button>
    </div>
  );
}
