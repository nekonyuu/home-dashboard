import { type ReactNode, useEffect, useRef, useState } from "react";

/**
 * Ne rend son contenu que lorsque le <details> parent est ouvert (événement `toggle`) : les requêtes des graphiques
 * qu'il contient ne partent pas tant que le bloc est replié.
 */
export function WhenOpen({ children }: { children: () => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const details = ref.current?.closest("details");
    if (!details) return;
    const sync = () => setOpen(details.open);
    sync();
    details.addEventListener("toggle", sync);
    return () => details.removeEventListener("toggle", sync);
  }, []);
  return <div ref={ref}>{open && children()}</div>;
}
