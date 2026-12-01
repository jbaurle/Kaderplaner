/**
 * Gedächtnis für die Korrekturen der Liga-Admins an Punkten und Budget, je
 * Liga eine Liste.
 *
 * Der Liga-Feed reicht nur rund zwei Monate zurück (gegen die echte API
 * geprüft, 01.12.2026: ältester Eintrag 26.09.2026, auch mit Paging über
 * `start`). Danach stünde eine Korrektur ohne Datum in der Statistik. Deshalb
 * bleibt jede Buchung, die der Feed einmal geliefert hat, auf dem Gerät.
 * Anders als der Cache in `state/stats.ts` läuft die Liste nicht ab.
 */

import type { LeagueAdjustment, LeagueId } from '../api/types.js';
import * as storage from '../storage/local.js';

/**
 * Buchungen, die aus dem Feed gefallen sind, bevor es dieses Gedächtnis gab.
 * Kickbase liefert sie nicht mehr; die Einträge stammen aus dem Feed vom
 * 19.09.2026.
 */
const KNOWN: Record<LeagueId, LeagueAdjustment[]> = {
  '1909854': [
    { managerId: '3614536', kind: 'budget', amount: -10_000_000, date: '2026-09-19T06:11:07Z' },
    { managerId: '3614536', kind: 'points', amount: -300, date: '2026-09-19T06:10:34Z' },
  ],
};

function key(leagueId: LeagueId): string {
  return `adjustments.${leagueId}`;
}

function isAdjustment(value: unknown): value is LeagueAdjustment {
  if (!value || typeof value !== 'object') return false;
  const a = value as Partial<LeagueAdjustment>;
  return typeof a.managerId === 'string' && (a.kind === 'points' || a.kind === 'budget')
    && typeof a.amount === 'number' && typeof a.date === 'string';
}

/** Gleiche Buchung, wenn Manager, Art, Betrag und Zeitpunkt übereinstimmen. */
function merge(...lists: unknown[][]): LeagueAdjustment[] {
  const seen = new Set<string>();
  const merged: LeagueAdjustment[] = [];
  for (const entry of lists.flat()) {
    if (!isAdjustment(entry)) continue;
    const id = `${entry.managerId}|${entry.kind}|${entry.amount}|${entry.date}`;
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push({ managerId: entry.managerId, kind: entry.kind, amount: entry.amount, date: entry.date });
  }
  const time = (a: LeagueAdjustment): number => Date.parse(a.date) || 0;
  return merged.sort((a, b) => time(b) - time(a));
}

/**
 * Legt die Buchungen aus dem Feed zu den gemerkten und gibt alle zurück,
 * neueste zuerst. Ein leerer Feed, etwa nach einem Fehler, lässt die
 * gemerkten stehen.
 */
export function rememberAdjustments(leagueId: LeagueId, feed: LeagueAdjustment[]): LeagueAdjustment[] {
  const stored = storage.load<unknown>(key(leagueId));
  const remembered = merge(feed, Array.isArray(stored) ? stored : []);
  if (remembered.length > 0) storage.save(key(leagueId), remembered);
  return merge(remembered, KNOWN[leagueId] ?? []);
}
