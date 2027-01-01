import { type ReactNode, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useMatch } from "react-router-dom";

import { useEquipment, useHealth } from "../api/hooks";
import { formatAge } from "../lib/format";
import { weatherModules } from "../lib/weather";
import {
  IconAppliances,
  IconAuto,
  IconBolt,
  IconChart,
  IconDrop,
  IconFlame,
  IconGauge,
  IconHome,
  IconMoon,
  IconMore,
  IconServer,
  IconSliders,
  IconSun,
  IconTablet,
  IconWeather,
} from "./icons";
import { StatusBanner } from "./StatusBanner";
import { Status } from "./ui";

type Theme = "auto" | "light" | "dark";
const THEME_KEY = "pac-theme";

function readTheme(): Theme {
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === "light" || t === "dark" ? t : "auto";
  } catch {
    return "auto";
  }
}

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* stockage indisponible : le choix vaut pour la session */
    }
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "auto" ? "light" : t === "light" ? "dark" : "auto"))];
}

const THEME = {
  auto: { icon: <IconAuto />, label: "Thème : système" },
  light: { icon: <IconSun />, label: "Thème : clair" },
  dark: { icon: <IconMoon />, label: "Thème : sombre" },
};

interface NavItem {
  to: string;
  label: string;
  short: string;
  icon: ReactNode;
  end?: boolean;
}

/** Navigation centrée sur ce qui compte : la maison, la pompe à chaleur (confort, eau chaude, énergie), puis le reste. */
const NAV: NavItem[] = [
  { to: "/", label: "Maison", short: "Maison", icon: <IconHome />, end: true },
  { to: "/chauffage", label: "Chauffage", short: "Chauffage", icon: <IconFlame /> },
  { to: "/ecs", label: "Eau chaude", short: "Eau chaude", icon: <IconDrop /> },
  { to: "/energie", label: "Énergie", short: "Énergie", icon: <IconBolt /> },
  { to: "/meteo", label: "Météo", short: "Météo", icon: <IconWeather /> },
  { to: "/air", label: "Air", short: "Air", icon: <IconGauge /> },
  { to: "/appareils", label: "Appareils", short: "Appareils", icon: <IconAppliances /> },
  { to: "/historique", label: "Historique", short: "Historique", icon: <IconChart /> },
];

/** Mobile : quatre onglets principaux, le reste derrière « Plus ». */
const TABS: NavItem[] = [...NAV.filter((i) => ["/", "/chauffage", "/ecs", "/meteo"].includes(i.to)), { to: "/plus", label: "Plus", short: "Plus", icon: <IconMore /> }];
const MORE_PATHS = ["/plus", "/energie", "/air", "/appareils", "/historique", "/reglages", "/systeme", "/tablette"];

function CollectStatus() {
  const { data, isError } = useHealth();
  if (isError) return <Status tone="critical">Serveur injoignable</Status>;
  if (!data) return null;
  if (data.poller.stopped_reason) return <Status tone="critical">Collecte arrêtée</Status>;
  if (data.poller.stale) return <Status tone="warning">Collecte en retard</Status>;
  return <Status tone="good">Collecte active</Status>;
}

export function Layout() {
  const [theme, nextTheme] = useTheme();
  const { pathname } = useLocation();
  const kiosk = useMatch("/tablette") !== null;
  const health = useHealth();
  const last = health.data?.poller.last_success;
  // la station Netatmo est optionnelle : la page Air n'apparaît dans la navigation qu'une fois ses modules découverts
  const hasStation = weatherModules(useEquipment().data).length > 0;
  const nav = NAV.filter((i) => i.to !== "/air" || hasStation);

  return (
    <div className={`shell${kiosk ? " kiosk-mode" : ""}`}>
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">
            <IconHome size={17} />
          </span>
          <span>
            Ma maison<small>Tableau de bord</small>
          </span>
        </div>
        <nav aria-label="Pages">
          {nav.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className="nav-link">
              {i.icon}
              {i.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <NavLink to="/reglages" className="nav-link">
            <IconSliders />
            Réglages
          </NavLink>
          <NavLink to="/systeme" className="nav-link">
            <IconServer />
            Système
          </NavLink>
          <NavLink to="/tablette" className="nav-link">
            <IconTablet />
            Mode tablette
          </NavLink>
          <div className="sidebar-status">
            <CollectStatus />
            {last ? <span>Dernière collecte {formatAge(Date.now() / 1000 - last)}</span> : null}
          </div>
          <button type="button" className="btn" onClick={nextTheme} aria-label={THEME[theme].label}>
            {THEME[theme].icon}
            {THEME[theme].label}
          </button>
        </div>
      </aside>

      <div className="main">
        <div className="mobile-brand">
          <span className="brand-mark">
            <IconHome size={17} />
          </span>
          <span style={{ marginRight: "auto" }}>Ma maison</span>
          <button type="button" className="btn icon" onClick={nextTheme} aria-label={THEME[theme].label}>
            {THEME[theme].icon}
          </button>
        </div>
        {/* la page Système affiche déjà l'état dans son bandeau */}
        {!pathname.startsWith("/systeme") && <StatusBanner />}
        <Outlet />
      </div>

      <nav className="tabbar" aria-label="Pages">
        {TABS.map((i) => (
          <NavLink
            key={i.to}
            to={i.to}
            end={i.end}
            className={({ isActive }) =>
              isActive || (i.to === "/plus" && MORE_PATHS.some((p) => pathname.startsWith(p))) ? "active" : undefined
            }
          >
            {i.icon}
            {i.short}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
