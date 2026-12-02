// Identidad de Jesed Presta.
// El logo (public/img/logo.jpg) se muestra recortado en círculo.

export function MarcaIcono({ className = "h-9 w-9" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/img/logo.jpg"
      alt="Jesed Presta"
      className={`shrink-0 rounded-full object-cover ${className}`}
    />
  );
}
