// Design system « Maison » : jetons (tokens.css), styles (ds.css) et composants. Vitrine : /design.
export { DayTimeline, type DayTimelineProps, type Interval, type TimelineLane, type TimelineLine, type TimelineSegment } from "./DayTimeline";
export { type BarLane, DayBars, type DayBarsProps } from "./DayBars";
export { greeting, gaugeGeometry, isNight, percentOf, spanPercent } from "./geometry";
export { HouseScene, type HouseSceneProps, type SceneAppliance } from "./HouseScene";
export {
  BigValue,
  Gauge,
  LegendItem,
  MetricTile,
  ProgressRing,
  SectionTitle,
  SplitBar,
  type SplitPart,
  Status,
  Surface,
  SurfaceHead,
  Swatch,
  type Tone,
} from "./primitives";
export { Figure, type HeroTone, TopicHero } from "./TopicHero";
export { type HourColumn, HourStrip, RangeRow, SkyHero } from "./Sky";
