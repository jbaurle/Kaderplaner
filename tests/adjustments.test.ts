import { beforeEach, describe, expect, it } from 'vitest';
import type { LeagueAdjustment } from '../src/api/types.js';
import { rememberAdjustments } from '../src/state/adjustments.js';

const OLD: LeagueAdjustment = { managerId: 'a', kind: 'points', amount: -300, date: '2026-09-19T06:10:34Z' };
const NEW: LeagueAdjustment = { managerId: 'b', kind: 'points', amount: -300, date: '2026-11-27T22:47:38Z' };

beforeEach(() => {
  localStorage.clear();
});

describe('rememberAdjustments', () => {
  it('behält eine Buchung, die der Feed nicht mehr liefert', () => {
    expect(rememberAdjustments('L1', [OLD])).toEqual([OLD]);
    expect(rememberAdjustments('L1', [NEW])).toEqual([NEW, OLD]);
    // Auch ein leerer Feed, etwa nach einem Fehler, nimmt nichts weg.
    expect(rememberAdjustments('L1', [])).toEqual([NEW, OLD]);
  });

  it('führt dieselbe Buchung nur einmal', () => {
    rememberAdjustments('L1', [NEW, OLD]);
    expect(rememberAdjustments('L1', [NEW, OLD])).toEqual([NEW, OLD]);
  });

  it('trennt die Ligen', () => {
    rememberAdjustments('L1', [OLD]);
    expect(rememberAdjustments('L2', [NEW])).toEqual([NEW]);
  });

  it('übergeht kaputte Einträge im Speicher', () => {
    const noKind = { managerId: 'a', amount: -5, date: OLD.date };
    localStorage.setItem('kb.adjustments.L1', JSON.stringify([OLD, { managerId: 'x' }, noKind, null, 'quatsch']));
    expect(rememberAdjustments('L1', [])).toEqual([OLD]);
    localStorage.setItem('kb.adjustments.L1', '{"kein":"Array"}');
    expect(rememberAdjustments('L1', [NEW])).toEqual([NEW]);
  });

  it('hält Punkte und Budget auseinander, auch bei gleichem Betrag und Zeitpunkt', () => {
    const budget: LeagueAdjustment = { ...OLD, kind: 'budget' };
    expect(rememberAdjustments('L1', [OLD, budget])).toEqual([OLD, budget]);
  });

  it('kennt die Buchungen vom 19.09.2026, die aus dem Feed gefallen sind', () => {
    const points: LeagueAdjustment = { managerId: '3614536', kind: 'points', amount: -300, date: '2026-09-19T06:10:34Z' };
    const budget: LeagueAdjustment = { managerId: '3614536', kind: 'budget', amount: -10_000_000, date: '2026-09-19T06:11:07Z' };
    expect(rememberAdjustments('1909854', [])).toEqual([budget, points]);
    // Lieferte der Feed sie doch, stehen sie nicht doppelt da.
    expect(rememberAdjustments('1909854', [points, { ...NEW, managerId: '3659354' }])).toEqual([
      { ...NEW, managerId: '3659354' },
      budget,
      points,
    ]);
  });
});
