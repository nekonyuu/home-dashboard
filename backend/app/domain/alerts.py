"""Alertes et notifications : règles pures (aucune I/O, l'heure est toujours passée en paramètre).

Deux familles :
- les **alertes d'état** (``Alert``) : une condition qui s'installe puis disparaît (collecte en panne, eau chaude
  froide…). On notifie à l'apparition et au rétablissement, jamais entre les deux ;
- les **événements** (fin de cycle d'un appareil), notifiés une fois chacun.

Un trou reste un trou : une règle qui manque de données renvoie ``active=None`` (inconnu) et l'état en cours est
conservé, jamais deviné.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from enum import StrEnum
from urllib.parse import urlsplit

from app.domain.values import Instant

DEFAULT_NTFY_URL = "http://ntfy:80"
_TOPIC_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

# Seuils (modifiables ici ; l'utilisateur n'active ou désactive que les règles).
COLLECTION_STALE_SECONDS = 30 * 60  # aucun relevé réussi depuis 30 min
DHW_COLD_ON = 40.0  # °C : sous ce seuil pendant DHW_COLD_FOR, l'eau chaude est « froide »
DHW_COLD_OFF = 45.0  # °C : rétablie au-dessus (hystérésis)
DHW_COLD_FOR = 60 * 60
# Les chauffes de l'ECS observées sont ~1 par jour avec des jours sans : 24 h donnerait de fausses alertes.
DHW_IDLE_AFTER = 48 * 3600
PRESSURE_LOW_ON = 0.8  # bar
PRESSURE_LOW_OFF = 1.0
CO2_HIGH_ON = 1500.0  # ppm : « confiné »
CO2_HIGH_OFF = 1000.0
CO2_HIGH_FOR = 15 * 60
APPLIANCE_DONE_MAX_AGE = 3 * 3600  # une fin de cycle plus ancienne n'est plus annoncée


class Rule(StrEnum):
    """Groupes de notifications que l'utilisateur active ou non dans les réglages."""

    COLLECTION = "collection"
    DHW = "dhw"
    PRESSURE = "pressure"
    APPLIANCE = "appliance"
    CO2 = "co2"


ALL_RULES = frozenset(Rule)


@dataclass(frozen=True, slots=True)
class Notification:
    title: str
    message: str
    priority: int = 3  # 1 (min) à 5 (max), comme ntfy
    tags: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class NotifyTarget:
    url: str
    topic: str


@dataclass(frozen=True, slots=True)
class NotificationSettings:
    """Réglages de l'utilisateur : le serveur ntfy, le sujet, et les règles actives. Désactivé par défaut."""

    enabled: bool = False
    url: str = DEFAULT_NTFY_URL
    topic: str = ""
    rules: frozenset[Rule] = field(default=ALL_RULES)

    def __post_init__(self) -> None:
        url = self.url.strip().rstrip("/")
        parts = urlsplit(url)
        if (
            parts.scheme not in ("http", "https")
            or not parts.hostname
            or parts.query
            or parts.fragment
            or parts.password
        ):
            raise ValueError("l'adresse du serveur doit être de la forme http://hôte:port")
        object.__setattr__(self, "url", url)
        topic = self.topic.strip()
        if topic and not _TOPIC_RE.match(topic):
            raise ValueError("le sujet ne peut contenir que des lettres, chiffres, tirets et tirets bas (64 au plus)")
        if self.enabled and not topic:
            raise ValueError("un sujet est requis pour activer les notifications")
        object.__setattr__(self, "topic", topic)

    @property
    def target(self) -> NotifyTarget:
        return NotifyTarget(self.url, self.topic)


@dataclass(frozen=True, slots=True)
class Alert:
    """Une condition surveillée. ``active=None`` : on ne sait pas (pas de données), l'état en cours est conservé."""

    key: str
    rule: Rule
    active: bool | None
    raised: Notification
    cleared: Notification


@dataclass(frozen=True, slots=True)
class AlertState:
    """Ce qui est mémorisé entre deux évaluations.

    Alerte d'état : sa présence signifie « déjà annoncée », ``since`` est l'instant de l'annonce.
    Événement d'appareil : ``since`` est le curseur (dernière mesure déjà traitée).
    """

    key: str
    rule: Rule
    since: Instant


# --- outils -----------------------------------------------------------------------------------------------------


def duration_fr(seconds: int) -> str:
    minutes = max(seconds, 0) // 60
    if minutes < 60:
        return f"{minutes} min"
    hours, rest = divmod(minutes, 60)
    if hours >= 48:
        return f"{hours // 24} j"
    return f"{hours} h {rest:02d}" if rest else f"{hours} h"


def number_fr(value: float, digits: int = 1) -> str:
    return f"{value:.{digits}f}".replace(".", ",")


def trailing_run(points: Sequence[tuple[Instant, float]], holds: Callable[[float], bool]) -> Instant | None:
    """Instant depuis lequel ``holds`` est vraie sans interruption jusqu'à la dernière valeur (triées par instant).

    Les mesures ne sont enregistrées qu'à leur changement : une valeur vaut jusqu'à la suivante. ``None`` si la
    dernière valeur ne satisfait pas ``holds`` (ou s'il n'y a aucune valeur).
    """
    if not points or not holds(points[-1][1]):
        return None
    since = points[-1][0]
    for instant, value in reversed(points[:-1]):
        if not holds(value):
            break
        since = instant
    return since


# --- alertes d'état ---------------------------------------------------------------------------------------------


def collection_alerts(now: Instant, last_success: Instant | None, credentials_rejected: bool) -> list[Alert]:
    """Collecte Atlantic : refus d'identifiants (arrêt définitif) ou plus aucun relevé depuis 30 min."""
    credentials = Alert(
        key="credentials",
        rule=Rule.COLLECTION,
        active=credentials_rejected,
        raised=Notification(
            "Identifiants Atlantic refusés",
            "La collecte est arrêtée pour ne pas risquer un blocage du compte. Vérifiez COZYTOUCH_USERNAME et "
            "COZYTOUCH_PASSWORD, puis redémarrez le conteneur.",
            priority=5,
            tags=("rotating_light",),
        ),
        cleared=Notification(
            "Collecte relancée", "Les identifiants sont de nouveau acceptés.", tags=("white_check_mark",)
        ),
    )
    if last_success is None or credentials_rejected:
        stale: bool | None = None  # jamais collecté, ou déjà expliqué par le refus d'identifiants
    else:
        stale = now - last_success >= COLLECTION_STALE_SECONDS
    down = Alert(
        key="collection_down",
        rule=Rule.COLLECTION,
        active=stale,
        raised=Notification(
            "Collecte en panne",
            f"Aucun relevé depuis {duration_fr(now - last_success) if last_success else '?'}. "
            "Les données du tableau de bord ne sont plus à jour.",
            priority=4,
            tags=("warning",),
        ),
        cleared=Notification("Collecte rétablie", "Les relevés ont repris.", tags=("white_check_mark",)),
    )
    return [credentials, down]


def dhw_cold_alert(
    now: Instant,
    temperatures: Sequence[tuple[Instant, float]],
    *,
    was_active: bool,
    floor: Instant | None = None,
    enabled: bool = True,
) -> Alert:
    """Eau chaude sous 40 °C depuis plus d'une heure (rétablie au-dessus de 45 °C).

    ``floor`` : fin du dernier trou de collecte, avant lequel on ne sait pas ce qui s'est passé.
    ``enabled`` faux (ECS désactivée par l'utilisateur) : la règle ne dit rien.
    """
    active: bool | None
    if not enabled or not temperatures:
        active = None
    elif was_active:
        active = temperatures[-1][1] < DHW_COLD_OFF
    else:
        since = trailing_run(temperatures, lambda v: v < DHW_COLD_ON)
        if since is not None and floor is not None:
            since = max(since, floor)
        active = since is not None and now - since >= DHW_COLD_FOR
    current = temperatures[-1][1] if temperatures else 0.0
    return Alert(
        key="dhw_cold",
        rule=Rule.DHW,
        active=active,
        raised=Notification(
            "Eau chaude trop froide",
            f"Le ballon est à {number_fr(current)} °C, sous {number_fr(DHW_COLD_ON, 0)} °C depuis plus d'une heure.",
            priority=4,
            tags=("cold_face",),
        ),
        cleared=Notification(
            "Eau chaude remontée", f"Le ballon est de nouveau à {number_fr(current)} °C.", tags=("white_check_mark",)
        ),
    )


def dhw_idle_alert(
    status_in_window: Sequence[tuple[Instant, float]],
    *,
    heating_now: bool | None,
    window_covered: bool,
    enabled: bool = True,
) -> Alert:
    """Aucune chauffe de l'eau chaude depuis 48 h.

    ``status_in_window`` : mesures d'état de la vanne dans les 48 h (1 = chauffe). ``window_covered`` : on dispose de
    données sur toute la fenêtre (installation assez ancienne, aucun trou de collecte) ; sinon la règle ne dit rien.
    """
    active: bool | None
    if not enabled or not window_covered or heating_now is None:
        active = None
    else:
        active = not heating_now and not any(v == 1 for _, v in status_in_window)
    return Alert(
        key="dhw_idle",
        rule=Rule.DHW,
        active=active,
        raised=Notification(
            "Pas de chauffe de l'eau chaude",
            f"Le ballon n'a pas été chauffé depuis plus de {duration_fr(DHW_IDLE_AFTER)}.",
            priority=4,
            tags=("warning",),
        ),
        cleared=Notification(
            "Chauffe de l'eau chaude", "Le ballon a de nouveau été chauffé.", tags=("white_check_mark",)
        ),
    )


def pressure_alert(pressure: float | None, *, was_active: bool) -> Alert:
    """Pression d'eau du circuit sous 0,8 bar (rétablie à 1 bar)."""
    active: bool | None
    if pressure is None:
        active = None
    elif was_active:
        active = pressure < PRESSURE_LOW_OFF
    else:
        active = pressure < PRESSURE_LOW_ON
    shown = number_fr(pressure, 2) if pressure is not None else "?"
    return Alert(
        key="pressure_low",
        rule=Rule.PRESSURE,
        active=active,
        raised=Notification(
            "Pression du circuit basse",
            f"La pression d'eau du circuit de chauffage est de {shown} bar. Vérifiez le circuit.",
            priority=4,
            tags=("warning",),
        ),
        cleared=Notification(
            "Pression du circuit rétablie", f"La pression est remontée à {shown} bar.", tags=("white_check_mark",)
        ),
    )


def co2_alert(
    sensor_id: str,
    label: str,
    now: Instant,
    values: Sequence[tuple[Instant, float]],
    *,
    was_active: bool,
    floor: Instant | None = None,
) -> Alert:
    """Air « confiné » (> 1 500 ppm) depuis 15 min (rétabli sous 1 000 ppm) : penser à aérer."""
    active: bool | None
    if not values:
        active = None
    elif was_active:
        active = values[-1][1] > CO2_HIGH_OFF
    else:
        since = trailing_run(values, lambda v: v > CO2_HIGH_ON)
        if since is not None and floor is not None:
            since = max(since, floor)
        active = since is not None and now - since >= CO2_HIGH_FOR
    current = values[-1][1] if values else 0.0
    return Alert(
        key=f"co2:{sensor_id}",
        rule=Rule.CO2,
        active=active,
        raised=Notification(
            f"Air confiné : {label}",
            f"{number_fr(current, 0)} ppm de CO₂. Pensez à aérer.",
            tags=("window",),
        ),
        cleared=Notification(
            f"Air renouvelé : {label}",
            f"Le CO₂ est redescendu à {number_fr(current, 0)} ppm.",
            tags=("white_check_mark",),
        ),
    )


# --- événements -------------------------------------------------------------------------------------------------

_DONE_HINT = {"washer": "Le linge peut être sorti.", "dishwasher": "La vaisselle peut être rangée."}


def appliance_done(label: str, kind: str) -> Notification:
    return Notification(f"{label} : cycle terminé", _DONE_HINT.get(kind, "Le cycle est terminé."), tags=("tada",))
