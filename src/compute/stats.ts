/**
 * Was die Statistik-Ebene aus Rangliste und Punkten je Spieltag rechnet:
 * die laufende Saison als Zahlenreihe je Manager, Tabellenstände, die
 * eigenen Kennzahlen und die Meilensteine der Saison.
 *
 * Kein DOM, kein Netz. Alles kommt als Eingabe herein.
 */

import type { LeagueAdjustment, LeagueRanking, ManagerPerformance, ManagerSeason } from '../api/types.js';
import { LIVE_BUFFER_MS } from './performance.js';

/** Wie viele Spieltage eine Saison hat, solange die Daten nichts anderes sagen. */
export const DEFAULT_DAY_COUNT = 34;

/** Ab wie vielen gewerteten Spieltagen die Meilensteine etwas aussagen. */
export const MILESTONES_FROM = 3;

/**
 * Ohne Spielplan kennt die Historie nur den ersten Anstoß eines Spieltags.
 * Ein Spieltag reicht von Freitagabend bis Sonntag, mit Nachzügler bis
 * Montag; dreieinhalb Tage decken das ab.
 */
const OPEN_WITHOUT_SCHEDULE_MS = 3.5 * 24 * 60 * 60 * 1000;

export interface SeasonManager {
  id: string;
  name: string;
  /** Profilbild relativ zum CDN, leer wenn keins. */
  imagePath: string;
  isMe: boolean;
  /** Punkte je angepfiffenem Spieltag, Index 0 = Spieltag 1. */
  points: number[];
  /** Spieltagssieg laut Kickbase, gleiche Länge wie `points`. */
  won: boolean[];
  /**
   * Punktabzüge und Boni der Admins, älteste zuerst. Die Spieltagspunkte
   * enthalten sie nicht, die Tabellenstände schon.
   */
  adjustments: SeasonAdjustment[];
  /**
   * Was die Admins am Budget gebucht haben, in Euro, älteste zuerst. Nur was
   * der Feed oder das Gedächtnis kennt; an den Punkten ändert es nichts.
   */
  budgetAdjustments: SeasonAdjustment[];
}

export interface SeasonAdjustment {
  /** Mit Vorzeichen: negativ ist ein Abzug, positiv ein Bonus. Bei Budget in Euro. */
  amount: number;
  /** Buchungszeit, ISO 8601. Leer, wenn der Feed den Eintrag nicht führt. */
  date: string;
  /** Der Spieltag, in den die Buchung fiel. Ohne Datum Spieltag 1, wie bei Kickbase. */
  day: number;
}

export interface LeagueSeason {
  /** Beschriftung, etwa "2026/2027". */
  title: string;
  /** Spieltage der Saison insgesamt. */
  dayCount: number;
  /** Spieltage, die schon angepfiffen wurden. */
  playedDays: number;
  /** Der letzte angepfiffene Spieltag, solange er nicht durch ist; 0 sonst. */
  openDay: number;
  /** In der Reihenfolge der Rangliste. */
  managers: SeasonManager[];
}

export interface BuildInput {
  ranking: LeagueRanking;
  /** Je Manager-Id die Historie. Fehlt eine, gibt es keine Saison. */
  performances: Record<string, ManagerPerformance>;
  /** Eigene Nutzer-Id, markiert `isMe`. */
  userId: string;
  /** Korrekturen aller Manager an Punkten und Budget aus dem Liga-Feed. */
  adjustments: LeagueAdjustment[];
  /** Anstoß je Verein und Spieltag aus dem Spielplan, null ohne Score-Lauf. */
  kickoffs: Record<string, Record<number, string>> | null;
  now: number;
}

function currentSeason(performance: ManagerPerformance): ManagerSeason | null {
  return performance.seasons[performance.seasons.length - 1] ?? null;
}

function timestamp(iso: string): number {
  if (!iso) return Number.NaN;
  return new Date(iso).getTime();
}

/**
 * Die laufende Saison aus den Historien aller Manager. Null, wenn eine fehlt:
 * ein Tabellenstand aus halben Daten wäre falsch, nicht nur unvollständig.
 *
 * Ein Spieltag zählt als angepfiffen, sobald sein erster Anstoß vorbei ist
 * oder irgendwer dort Punkte hat. Ob er noch offen ist, sagt der Spielplan:
 * der letzte Anstoß des Spieltags plus das Live-Fenster aus `performance.ts`.
 * Ohne Spielplan bleibt der Abstand zum ersten Anstoß.
 */
export function buildLeagueSeason(input: BuildInput): LeagueSeason | null {
  const { ranking, performances, userId, kickoffs, now } = input;
  const seasons: {
    rank: LeagueRanking['managers'][number];
    season: ManagerSeason;
    previous: ManagerSeason | null;
  }[] = [];
  for (const rank of ranking.managers) {
    const performance = performances[rank.id];
    const season = performance ? currentSeason(performance) : null;
    if (!performance || !season) return null;
    seasons.push({ rank, season, previous: performance.seasons[performance.seasons.length - 2] ?? null });
  }
  if (seasons.length === 0) return null;

  const first = seasons[0]!.season;
  const dayCount = Math.max(
    DEFAULT_DAY_COUNT,
    ...seasons.map((s) => s.season.matchdays.reduce((max, d) => Math.max(max, d.day), 0)),
  );

  const firstKickoff = (day: number): number =>
    timestamp(first.matchdays.find((d) => d.day === day)?.kickoff ?? '');
  const anyPoints = (day: number): boolean =>
    seasons.some((s) => (s.season.matchdays.find((d) => d.day === day)?.points ?? 0) > 0);

  let playedDays = 0;
  for (let day = 1; day <= dayCount; day++) {
    const kickoff = firstKickoff(day);
    const started = (!Number.isNaN(kickoff) && kickoff <= now) || anyPoints(day);
    if (started) playedDays = day;
  }

  let openDay = 0;
  if (playedDays > 0) {
    const last = lastKickoff(kickoffs, playedDays);
    if (last !== null) {
      if (last + LIVE_BUFFER_MS > now) openDay = playedDays;
    } else {
      const kickoff = firstKickoff(playedDays);
      if (!Number.isNaN(kickoff) && kickoff + OPEN_WITHOUT_SCHEDULE_MS > now) openDay = playedDays;
    }
  }

  // Der Spieltag, der zu einem Zeitpunkt lief: der letzte mit Anstoß davor.
  const dayAt = (time: number): number => {
    let found = 1;
    for (let day = 1; day <= dayCount; day++) {
      const kickoff = firstKickoff(day);
      if (!Number.isNaN(kickoff) && kickoff <= time) found = day;
    }
    return found;
  };

  const managers: SeasonManager[] = seasons.map(({ rank, season, previous }) => {
    const points: number[] = [];
    const won: boolean[] = [];
    for (let day = 1; day <= playedDays; day++) {
      const entry = season.matchdays.find((d) => d.day === day);
      points.push(entry?.points ?? 0);
      won.push(entry?.won ?? false);
    }
    const booked = input.adjustments.filter((a) => a.managerId === rank.id);
    return {
      id: rank.id,
      name: rank.name,
      imagePath: rank.imagePath,
      isMe: rank.id === userId,
      points,
      won,
      adjustments: adjustmentsOf(season, previous, booked.filter((a) => a.kind === 'points'), dayAt),
      budgetAdjustments: bookedThisSeason(previous, booked.filter((a) => a.kind === 'budget'), dayAt),
    };
  });

  return { title: first.title, dayCount, playedDays, openDay, managers };
}

/**
 * Die Punktkorrekturen eines Managers in dieser Saison. Die Summe steht in
 * der Historie: `totalPoints` enthält sie, die Spieltage nicht (gegen die
 * echte API geprüft, 19.09.2026). Der Feed liefert Datum und Einzelbeträge.
 * Was er nicht führt, bleibt als Rest ohne Datum stehen.
 */
function adjustmentsOf(
  season: ManagerSeason,
  previous: ManagerSeason | null,
  booked: LeagueAdjustment[],
  dayAt: (time: number) => number,
): SeasonAdjustment[] {
  const net = season.totalPoints - season.matchdays.reduce((sum, d) => sum + d.points, 0);
  const list = bookedThisSeason(previous, booked, dayAt);
  const rest = net - list.reduce((sum, a) => sum + a.amount, 0);
  if (rest !== 0) list.unshift({ amount: rest, date: '', day: 1 });
  return list;
}

/**
 * Die datierten Buchungen dieser Saison, älteste zuerst. Einträge bis zum
 * letzten Anstoß der Vorsaison gehören noch zu der.
 */
function bookedThisSeason(
  previous: ManagerSeason | null,
  booked: LeagueAdjustment[],
  dayAt: (time: number) => number,
): SeasonAdjustment[] {
  const since = Math.max(
    Number.NEGATIVE_INFINITY,
    ...(previous?.matchdays ?? []).map((d) => timestamp(d.kickoff)).filter((t) => !Number.isNaN(t)),
  );
  return booked
    .map((a) => ({ ...a, time: timestamp(a.date) }))
    .filter((a) => !Number.isNaN(a.time) && a.time > since)
    .sort((a, b) => a.time - b.time)
    .map((a) => ({ amount: a.amount, date: a.date, day: dayAt(a.time) }));
}

/** Summe der Korrekturen, die in die Spieltage `from` bis `to` fielen. */
function adjustmentBetween(manager: SeasonManager, from: number, to: number): number {
  return manager.adjustments.reduce((sum, a) => (a.day >= from && a.day <= to ? sum + a.amount : sum), 0);
}

/** Der späteste Anstoß eines Spieltags über alle Vereine, null ohne Spielplan. */
function lastKickoff(
  kickoffs: Record<string, Record<number, string>> | null,
  day: number,
): number | null {
  if (!kickoffs) return null;
  let last: number | null = null;
  for (const byDay of Object.values(kickoffs)) {
    const time = timestamp(byDay[day] ?? '');
    if (Number.isNaN(time)) continue;
    if (last === null || time > last) last = time;
  }
  return last;
}

// ---------- Tabellenstände ----------

export interface StandingRow {
  manager: SeasonManager;
  /** Mit den Korrekturen des Bereichs. */
  total: number;
  /** Summe der Korrekturen im Bereich, in `total` schon enthalten. */
  adjustment: number;
  /** Spieltagssiege, der offene Spieltag zählt noch nicht. */
  wins: number;
  /** Punkte je Spieltag, gerundet. */
  average: number;
}

/** Gesamtstand nach `upTo` Spieltagen, Führender zuerst. */
export function standings(season: LeagueSeason, upTo = season.playedDays): StandingRow[] {
  return standingsBetween(season, 1, upTo);
}

/**
 * Stand über die Spieltage `from` bis `to` (1-basiert, beide dabei), soweit
 * sie gespielt sind. Führender zuerst. Damit rechnet die Tabelle Gesamt,
 * Hinrunde und Rückrunde mit einer Funktion. Korrekturen zählen in dem
 * Bereich, in den ihr Buchungstag fällt.
 */
export function standingsBetween(season: LeagueSeason, from: number, to: number): StandingRow[] {
  const first = Math.max(1, from);
  const last = Math.min(to, season.playedDays);
  const rows = season.managers.map((manager) => {
    let total = 0;
    let wins = 0;
    /*
     * Der Schnitt lässt den offenen Spieltag aus. Sonst teilt ein
     * Zwischenstand von null Punkten die Summe durch einen Tag mehr: nach
     * Spieltag 1 stand da die Hälfte des einzigen Ergebnisses.
     */
    let settledTotal = 0;
    let settledDays = 0;
    for (let day = first; day <= last; day++) {
      const points = manager.points[day - 1] ?? 0;
      total += points;
      if (day === season.openDay) continue;
      settledTotal += points;
      settledDays++;
      if (manager.won[day - 1]) wins++;
    }
    const adjustment = adjustmentBetween(manager, first, last);
    return {
      manager,
      total: total + adjustment,
      adjustment,
      wins,
      average: settledDays > 0 ? Math.round(settledTotal / settledDays) : 0,
    };
  });
  return rows.sort((a, b) => b.total - a.total);
}

/** Die drei Bereiche der Tabelle. Bei ungerader Spieltagszahl bekommt die Hinrunde den mehr. */
export type RangeKey = 'gesamt' | 'hin' | 'rueck';

export interface DayRange {
  key: RangeKey;
  label: string;
  /** Erster und letzter Spieltag des Bereichs, 1-basiert. */
  from: number;
  to: number;
  /** Gespielte Spieltage darin, aufsteigend. */
  played: number[];
}

export function rangesOf(season: LeagueSeason): DayRange[] {
  const half = Math.ceil(season.dayCount / 2);
  const make = (key: RangeKey, label: string, from: number, to: number): DayRange => {
    const played: number[] = [];
    for (let day = from; day <= Math.min(to, season.playedDays); day++) played.push(day);
    return { key, label, from, to, played };
  };
  return [
    make('gesamt', 'Gesamt', 1, season.dayCount),
    make('hin', 'Hinrunde', 1, half),
    make('rueck', 'Rückrunde', half + 1, season.dayCount),
  ];
}

export interface DayRow {
  manager: SeasonManager;
  points: number;
  won: boolean;
}

/** Alle Manager an einem Spieltag, bester zuerst. */
export function dayStandings(season: LeagueSeason, day: number): DayRow[] {
  const i = day - 1;
  return season.managers
    .map((manager) => ({ manager, points: manager.points[i] ?? 0, won: manager.won[i] ?? false }))
    .sort((a, b) => b.points - a.points);
}

function bestOfDay(season: LeagueSeason, i: number): number {
  return Math.max(0, ...season.managers.map((m) => m.points[i] ?? 0));
}

// ---------- Eigene Sicht ----------

export interface MyFigures {
  manager: SeasonManager;
  place: number;
  total: number;
  /** Abstand zum Ersten, 0 wenn man selbst vorn liegt. */
  gapToFirst: number;
  /** Vorsprung auf den Zweiten, 0 wenn man nicht vorn liegt oder allein ist. */
  leadOverSecond: number;
  average: number;
  wins: number;
  /** Summe dessen, was je Spieltag zum Tagesbesten fehlte. */
  lostToBest: number;
  /** Platz am jeweiligen Spieltag, Index 0 = Spieltag 1. */
  dayPlaces: number[];
}

export function myFigures(season: LeagueSeason): MyFigures | null {
  const rows = standings(season);
  const index = rows.findIndex((r) => r.manager.isMe);
  if (index < 0) return null;
  const row = rows[index]!;
  const first = rows[0]!;
  const second = rows[1];
  let lostToBest = 0;
  const dayPlaces: number[] = [];
  for (let i = 0; i < season.playedDays; i++) {
    const ordered = dayStandings(season, i + 1);
    // Der Platz kommt für jeden Spieltag in die Liste, auch für den offenen:
    // die Balken lesen sie über den Index.
    dayPlaces.push(ordered.findIndex((d) => d.manager.isMe) + 1);
    // Die Kennzahlen daneben zählen den offenen Spieltag nicht mit, solange
    // sein Ergebnis nur ein Zwischenstand ist.
    if (i + 1 === season.openDay) continue;
    lostToBest += bestOfDay(season, i) - (row.manager.points[i] ?? 0);
  }
  return {
    manager: row.manager,
    place: index + 1,
    total: row.total,
    gapToFirst: first.total - row.total,
    leadOverSecond: index === 0 && second ? row.total - second.total : 0,
    average: row.average,
    wins: row.wins,
    lostToBest,
    dayPlaces,
  };
}

export type DayGrade = 'good' | 'mid' | 'weak';

/**
 * Güte eines eigenen Spieltags gegen den Tagesbesten, wie die Balken im
 * Spielerdialog: gewonnen, nah dran, weit weg.
 */
export function gradeOfDay(mine: number, best: number): DayGrade {
  if (best > 0 && mine >= best) return 'good';
  if (mine < best * 0.6) return 'weak';
  return 'mid';
}

// ---------- Meilensteine ----------

export interface Milestones {
  /** Wie viele Spieltage gezählt wurden, der offene nicht. */
  countedDays: number;
  bestDay: { points: number; day: number; manager: SeasonManager };
  worstDay: { points: number; day: number; manager: SeasonManager };
  /** Kleinster Abstand zwischen Erstem und Zweitem eines Spieltags. */
  closestDay: { gap: number; day: number };
  widestWin: { gap: number; day: number; manager: SeasonManager };
  /** Wer nach den meisten Spieltagen vorn lag. */
  longestOnTop: { days: number; manager: SeasonManager };
  /** Meiste Plätze von einem Spieltag zum nächsten gutgemacht, null wenn nie. */
  biggestJump: { gain: number; day: number; manager: SeasonManager } | null;
}

/**
 * Null, solange weniger als {@link MILESTONES_FROM} Spieltage gewertet sind
 * oder die Liga nur einen Manager hat: knappster Spieltag und deutlichster
 * Sieg brauchen einen Zweiten.
 */
export function milestones(season: LeagueSeason): Milestones | null {
  const counted: number[] = [];
  for (let i = 0; i < season.playedDays; i++) if (i + 1 !== season.openDay) counted.push(i);
  if (counted.length < MILESTONES_FROM || season.managers.length < 2) return null;

  let bestDay: Milestones['bestDay'] | null = null;
  let worstDay: Milestones['worstDay'] | null = null;
  let closestDay: Milestones['closestDay'] | null = null;
  let widestWin: Milestones['widestWin'] | null = null;
  for (const i of counted) {
    const day = i + 1;
    for (const manager of season.managers) {
      const points = manager.points[i] ?? 0;
      if (!bestDay || points > bestDay.points) bestDay = { points, day, manager };
      if (!worstDay || points < worstDay.points) worstDay = { points, day, manager };
    }
    const ordered = dayStandings(season, day);
    const gap = ordered[0]!.points - ordered[1]!.points;
    if (!closestDay || gap < closestDay.gap) closestDay = { gap, day };
    if (!widestWin || gap > widestWin.gap) widestWin = { gap, day, manager: ordered[0]!.manager };
  }

  // Wer nach jedem Spieltag vorn lag, und die Plätze für den Sprung.
  const running = season.managers.map(() => 0);
  const daysOnTop = season.managers.map(() => 0);
  const places = season.managers.map(() => [] as number[]);
  for (const i of counted) {
    season.managers.forEach((m, index) => {
      running[index] = (running[index] ?? 0) + (m.points[i] ?? 0) + adjustmentBetween(m, i + 1, i + 1);
    });
    const order = running.map((total, index) => ({ index, total })).sort((a, b) => b.total - a.total);
    daysOnTop[order[0]!.index] = (daysOnTop[order[0]!.index] ?? 0) + 1;
    order.forEach((entry, place) => places[entry.index]!.push(place + 1));
  }
  let topIndex = 0;
  daysOnTop.forEach((days, index) => { if (days > (daysOnTop[topIndex] ?? 0)) topIndex = index; });

  let biggestJump: Milestones['biggestJump'] = null;
  places.forEach((series, index) => {
    for (let k = 1; k < series.length; k++) {
      const gain = (series[k - 1] ?? 0) - (series[k] ?? 0);
      if (gain > 0 && (!biggestJump || gain > biggestJump.gain)) {
        biggestJump = { gain, day: (counted[k] ?? 0) + 1, manager: season.managers[index]! };
      }
    }
  });

  if (!bestDay || !worstDay || !closestDay || !widestWin) return null;
  return {
    countedDays: counted.length,
    bestDay,
    worstDay,
    closestDay,
    widestWin,
    longestOnTop: { days: daysOnTop[topIndex] ?? 0, manager: season.managers[topIndex]! },
    biggestJump,
  };
}

// ---------- Platzierungen ----------

export interface PlacementRow {
  manager: SeasonManager;
  /** Wie oft Erster, Zweiter, Dritter und dahinter, über die gewerteten Spieltage. */
  counts: [number, number, number, number];
}

/**
 * Wie oft jeder Manager an einem Spieltag Erster, Zweiter oder Dritter war.
 * Der offene Spieltag zählt nicht mit. Sortiert nach ersten, dann zweiten,
 * dann dritten Plätzen; bei Gleichstand bleibt die Reihenfolge der Rangliste.
 */
export function placements(season: LeagueSeason): { countedDays: number; rows: PlacementRow[] } {
  const rows: PlacementRow[] = season.managers.map((manager) => ({ manager, counts: [0, 0, 0, 0] }));
  let countedDays = 0;
  for (let day = 1; day <= season.playedDays; day++) {
    if (day === season.openDay) continue;
    countedDays++;
    dayStandings(season, day).forEach((entry, index) => {
      const row = rows.find((r) => r.manager === entry.manager);
      if (row) row.counts[Math.min(index, 3) as 0 | 1 | 2 | 3]++;
    });
  }
  rows.sort((a, b) => b.counts[0] - a.counts[0] || b.counts[1] - a.counts[1] || b.counts[2] - a.counts[2]);
  return { countedDays, rows };
}
