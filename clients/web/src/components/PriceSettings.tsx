import { useEffect, useState } from "react";

import { useEnergy, usePrices, useSetPrices } from "../api/hooks";
import { atlanticPrices, formatPrice, parsePrice } from "../lib/plugEnergy";
import { isoDay } from "../lib/range";
import { Card, ErrorState } from "./ui";

const DAY_MS = 86_400_000;
const text = (price: number | null | undefined) => (price == null ? "" : String(price).replace(".", ","));

/**
 * Prix du kWh en heures creuses et pleines : les mêmes que dans l'application Atlantic. Ils servent à chiffrer la
 * consommation des prises ; celle de la pompe à chaleur est déjà chiffrée par Atlantic. Les prix que l'on déduit des
 * jours d'Atlantic sont proposés pour comparaison, jamais appliqués sans validation.
 */
export function PriceSettings() {
  const prices = usePrices();
  const save = useSetPrices();
  const now = Date.now();
  const energy = useEnergy(isoDay(now - 60 * DAY_MS), isoDay(now));
  const atlantic = atlanticPrices(energy.data);

  const [offPeak, setOffPeak] = useState("");
  const [peak, setPeak] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!prices.data) return;
    setOffPeak(text(prices.data.off_peak));
    setPeak(text(prices.data.peak));
  }, [prices.data]);

  const parsedOff = parsePrice(offPeak);
  const parsedPeak = parsePrice(peak);
  const invalid = parsedOff === undefined || parsedPeak === undefined;
  const unchanged = !!prices.data && parsedOff === prices.data.off_peak && parsedPeak === prices.data.peak;

  const field = (
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    bad: boolean,
    hint: number | null,
  ) => (
    <label className="price-field" htmlFor={id}>
      {label}
      <span className="price-input">
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0,0000"
          value={value}
          aria-invalid={bad}
          onChange={(e) => {
            set(e.target.value);
            setSaved(false);
          }}
        />
        <span className="unit">€/kWh</span>
      </span>
      <span className="meta">
        {hint === null ? "Atlantic : pas encore de jour chiffré" : `Atlantic facture en moyenne ${formatPrice(hint)} €/kWh`}
      </span>
    </label>
  );

  return (
    <Card title="Prix du kWh" subtitle="Les mêmes que ceux saisis dans l'application Atlantic">
      {prices.error && <ErrorState error={prices.error} />}
      <form
        className="price-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (invalid) return;
          save.mutate({ off_peak: parsedOff, peak: parsedPeak }, { onSuccess: () => setSaved(true) });
        }}
      >
        <p className="plug-hint">
          Ils servent à chiffrer la consommation des prises et le total de la maison sur la page Énergie. Le coût de la pompe à
          chaleur reste celui d'Atlantic. Laissez un champ vide pour ne pas chiffrer ce tarif.
        </p>
        <div className="price-fields">
          {field("price-off-peak", "Heures creuses", offPeak, setOffPeak, parsedOff === undefined, atlantic.off_peak)}
          {field("price-peak", "Heures pleines", peak, setPeak, parsedPeak === undefined, atlantic.peak)}
        </div>
        {invalid && <p className="meta">Saisissez un prix entre 0 et 10 €, par exemple 0,2516.</p>}
        <div className="price-actions">
          <button type="submit" className="btn" disabled={invalid || unchanged || save.isPending || prices.isPending}>
            Enregistrer
          </button>
          {(atlantic.off_peak !== null || atlantic.peak !== null) && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (atlantic.off_peak !== null) setOffPeak(text(atlantic.off_peak));
                if (atlantic.peak !== null) setPeak(text(atlantic.peak));
                setSaved(false);
              }}
            >
              Reprendre ceux d'Atlantic
            </button>
          )}
          {saved && <span className="meta" role="status">Enregistré</span>}
        </div>
        {save.isError && <ErrorState error={save.error} />}
      </form>
    </Card>
  );
}
