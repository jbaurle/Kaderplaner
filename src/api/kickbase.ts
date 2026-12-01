/**
 * Kickbase v4 API client — port of `KBClient.gs` to the browser `fetch` API.
 *
 * Surface stays minimal: only the endpoints the planning view needs
 * (login, budget, squad, Aufstellung setzen). Optimizer-only endpoints from
 * the original Apps Script are deliberately omitted.
 *
 * Alle Aufrufe gehen an `/api/` auf der eigenen Domain. Dort reicht sie der
 * Worker (`src/worker.ts`), im Dev-Server der Vite-Proxy, an
 * api.kickbase.com/v4 weiter. Direkt aus dem Browser geht es nicht mehr: seit
 * Ende Oktober 2026 erlaubt Kickbase CORS nur noch für die eigenen Domains.
 */

import type {
  BudgetResult,
  CompetitionMatch,
  CompetitionMatchdays,
  CompetitionTable,
  LeagueAdjustment,
  LeagueId,
  LeagueRanking,
  LoginResult,
  ManagerMatchday,
  ManagerPerformance,
  ManagerRank,
  ManagerSeason,
  MarketOffer,
  MarketPlayer,
  MarketResult,
  MatchSummary,
  PerformanceMatchday,
  PerformanceSeason,
  PlayerDetails,
  PlayerPerformance,
  PlayerId,
  PositionCode,
  SquadPlayer,
  SquadResult,
  TeamRow,
  UserInfo,
  WireActivitiesResponse,
  WireActivity,
  WireBudgetResponse,
  WireCompetitionMatchdays,
  WireCompetitionTable,
  WireLoginResponse,
  WireManagerPerformanceResponse,
  WireManagerSeason,
  WireMarketOffer,
  WireMarketPlayer,
  WireMarketResponse,
  WireMatchSummary,
  WirePerformanceMatch,
  WirePerformanceResponse,
  WirePerformanceSeason,
  WirePlayerDetails,
  WireRankingResponse,
  WireRankingUser,
  WireSquadPlayer,
  WireSquadResponse,
  WireTeamRow,
  WireUserMeResponse,
} from './types.js';

const BASE_URL = '/api/';

export class KickbaseError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /**
     * Fachlicher Fehlercode aus dem Body (`err`), 0 wenn keiner kam.
     * Kickbase schickt fachliche Fehler mit HTTP 500, der Grund steht nur
     * hier drin: 6 = InvalidData, 5080 = UnderpayNotAllowed.
     */
    public readonly code = 0,
  ) {
    super(message);
    this.name = 'KickbaseError';
  }

  get isUnauthorized(): boolean {
    // Kickbase antwortet bei fehlendem oder abgelaufenem Token mit 403; nur
    // user/login liefert 401 (falsche Zugangsdaten). Beides heißt: Session weg.
    return this.status === 401 || this.status === 403;
  }
}

/** Fehlercodes, die wir kennen und übersetzen können. */
export const ERROR_CODES = {
  invalidData: 6,
  underpayNotAllowed: 5080,
} as const;

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  authenticated?: boolean;
}

export class KickbaseClient {
  private token: string | null;

  constructor(token: string | null = null) {
    this.token = token;
  }

  setToken(token: string | null): void {
    this.token = token;
  }

  async login(email: string, password: string): Promise<LoginResult> {
    const wire = await this.request<WireLoginResponse>('user/login', {
      method: 'POST',
      body: { em: email, pass: password, loy: false, rep: {} },
      authenticated: false,
    });
    this.token = wire.tkn;
    return {
      token: wire.tkn,
      email,
      userName: wire.unm ?? null,
      leagues: wire.srvl.map((l) => ({ id: l.id, name: l.name })),
    };
  }

  async getBudget(leagueId: LeagueId): Promise<BudgetResult> {
    const wire = await this.request<WireBudgetResponse>(`leagues/${leagueId}/me/budget`);
    return { balance: wire.b };
  }

  async getSquad(leagueId: LeagueId): Promise<SquadResult> {
    const wire = await this.request<WireSquadResponse>(`leagues/${leagueId}/squad`);
    return { players: wire.it.map(toSquadPlayer) };
  }

  /**
   * Aufstellung setzen. Der Endpoint nimmt nur die Formation und die elf Ids,
   * keine Feldpositionen: wo einer auf dem Rasen steht, ist Sache der App.
   *
   * Quelle ist die Community-Doku `kevinskyba/kickbase-api-doc`, nicht die
   * offizielle App. Antwortet Kickbase anders als erwartet, landet das als
   * `KickbaseError` beim Aufrufer.
   */
  async setLineup(
    leagueId: LeagueId,
    formation: string,
    playerIds: readonly PlayerId[],
  ): Promise<void> {
    await this.request<void>(`leagues/${leagueId}/lineup`, {
      method: 'POST',
      body: { type: formation, players: [...playerIds] },
    });
  }

  /**
   * Transfermarkt der Liga. Nur v2 ruft das auf.
   *
   * Der Endpoint ist nicht verifiziert: Pfad und Feldnamen stammen aus der
   * Community-Doku, nicht aus der App. Antwortet Kickbase anders, fällt der
   * Mapper auf Nullwerte zurück statt zu werfen; ein echter Fehler (404, 403)
   * kommt weiter als {@link KickbaseError} beim Aufrufer an.
   */
  async getMarket(leagueId: LeagueId): Promise<MarketResult> {
    const wire = await this.request<WireMarketResponse>(`leagues/${leagueId}/market`);
    return { players: (wire?.it ?? []).map(toMarketPlayer) };
  }

  /**
   * Gebot abgeben. Pfad und Feldname sind gegen die echte API geprüft
   * (16.08.2026): der Body trägt genau `price`, alle anderen Namen antworten
   * mit `InvalidData`.
   *
   * Fachliche Absagen kommen als HTTP 500 mit Code im Body, etwa 5080
   * `UnderpayNotAllowed`, wenn das Gebot unter dem Mindestpreis liegt.
   */
  async placeOffer(leagueId: LeagueId, playerId: PlayerId, price: number): Promise<void> {
    await this.request<void>(`leagues/${leagueId}/market/${playerId}/offers`, {
      method: 'POST',
      body: { price: Math.round(price) },
    });
  }

  /**
   * Gebot zurückziehen. Gegen die echte API geprüft (16.08.2026): DELETE auf
   * diesen Pfad antwortet mit 200 und das Gebot ist weg.
   *
   * `offerId` ist das `uoid` aus der Marktantwort.
   */
  async withdrawOffer(
    leagueId: LeagueId,
    playerId: PlayerId,
    offerId: string,
  ): Promise<void> {
    await this.request<void>(`leagues/${leagueId}/market/${playerId}/offers/${offerId}`, {
      method: 'DELETE',
    });
  }

  async getCompetitionTable(competitionId: number): Promise<CompetitionTable> {
    const wire = await this.request<WireCompetitionTable>(
      `competitions/${competitionId}/table`,
    );
    return { teams: wire.it.map(toTeamRow) };
  }

  /**
   * Der Spielplan der Saison, flach: alle Begegnungen aller Spieltage in einer
   * Liste. Die Schachtelung nach Spieltag trägt keine Information, die nicht
   * schon in `day` der Begegnung steht.
   */
  async getCompetitionMatchdays(competitionId: number): Promise<CompetitionMatchdays> {
    const wire = await this.request<WireCompetitionMatchdays>(
      `competitions/${competitionId}/matchdays`,
    );
    const matches: CompetitionMatch[] = [];
    for (const matchday of wire.it ?? []) {
      for (const match of matchday.it ?? []) {
        if (!match.t1 || !match.t2) continue;
        matches.push({
          day: match.day ?? matchday.day ?? 0,
          kickoff: match.dt ?? '',
          team1Id: match.t1,
          team2Id: match.t2,
          state: match.st ?? 0,
        });
      }
    }
    return { currentDay: wire.day ?? 0, matches };
  }

  async getPlayerDetails(leagueId: LeagueId, playerId: PlayerId): Promise<PlayerDetails> {
    const wire = await this.request<WirePlayerDetails>(
      `leagues/${leagueId}/players/${playerId}`,
    );
    return toPlayerDetails(wire);
  }

  /**
   * Fetches all player ids in parallel. Rejects on the first failure — partial
   * results would yield an unsound optimizer run, so we prefer all-or-nothing.
   */
  async getPlayerDetailsBatch(
    leagueId: LeagueId,
    playerIds: readonly PlayerId[],
  ): Promise<PlayerDetails[]> {
    return Promise.all(playerIds.map((id) => this.getPlayerDetails(leagueId, id)));
  }

  /**
   * Die Punkte je Spieltag über alle Saisons, in denen Kickbase den Spieler
   * führt. Eine Anfrage liefert alle Saisons auf einmal, deshalb gibt es hier
   * keinen Saisonparameter.
   */
  async getPlayerPerformance(leagueId: LeagueId, playerId: PlayerId): Promise<PlayerPerformance> {
    const wire = await this.request<WirePerformanceResponse>(
      `leagues/${leagueId}/players/${playerId}/performance`,
    );
    return { seasons: (wire.it ?? []).map(toPerformanceSeason) };
  }

  /**
   * Der angemeldete Nutzer. Gebraucht für die Id: die Rangliste trägt keine
   * "ich"-Markierung, und `user/login` nennt nur den Namen. Gegen die echte
   * API geprüft (03.09.2026): die Id steht unter `u.id`.
   */
  async getMe(): Promise<UserInfo> {
    const wire = await this.request<WireUserMeResponse>('user/me');
    return { id: wire.u?.id ?? '', name: wire.u?.name ?? '' };
  }

  /**
   * Die Manager der Liga mit Saisonpunkten und Platz. Gegen die echte API
   * geprüft (03.09.2026). Ohne `dayNumber` ist es der Stand jetzt; die Punkte
   * je Spieltag kommen aus {@link getManagerPerformance}.
   */
  async getLeagueRanking(leagueId: LeagueId): Promise<LeagueRanking> {
    const wire = await this.request<WireRankingResponse>(`leagues/${leagueId}/ranking`);
    return {
      leagueName: wire.ti ?? '',
      managers: (wire.us ?? []).filter((u) => !!u.i).map(toManagerRank),
    };
  }

  /**
   * Die Punkte je Spieltag eines Managers über alle Saisons der Liga. Gegen
   * die echte API geprüft (03.09.2026): eine Anfrage liefert alle Saisons,
   * die laufende zuletzt, jede mit allen 34 Spieltagen, auch den kommenden.
   */
  async getManagerPerformance(leagueId: LeagueId, managerId: string): Promise<ManagerPerformance> {
    const wire = await this.request<WireManagerPerformanceResponse>(
      `leagues/${leagueId}/managers/${managerId}/performance`,
    );
    return {
      managerId: wire.u ?? managerId,
      managerName: wire.unm ?? '',
      seasons: (wire.it ?? []).map(toManagerSeason),
    };
  }

  /**
   * Was ein Liga-Admin an Punkten und Budget abgezogen oder gutgeschrieben
   * hat, neueste zuerst. Gegen die echte API geprüft (19.09.2026):
   * `filter=29` liefert nur diese Einträge. Der Feed reicht nur rund zwei
   * Monate zurück, siehe `state/adjustments.ts`.
   */
  async getAdjustments(leagueId: LeagueId): Promise<LeagueAdjustment[]> {
    const wire = await this.request<WireActivitiesResponse>(
      `leagues/${leagueId}/activitiesFeed?max=${ADJUSTMENT_MAX}&filter=${ACTIVITY_ADJUSTMENT}`,
    );
    return (wire.af ?? []).flatMap(toAdjustment);
  }

  private async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { method = 'GET', body, authenticated = true } = options;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (authenticated && this.token) headers['Authorization'] = `Bearer ${this.token}`;

    const init: RequestInit = { method, headers };
    if (body !== undefined) init.body = JSON.stringify(body);

    let response: Response;
    try {
      response = await fetch(`${BASE_URL}${path}`, init);
    } catch (cause) {
      throw new KickbaseError(0, `Netzwerkfehler: ${(cause as Error)?.message ?? 'unbekannt'}`);
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      // Fachliche Fehler kommen als 500 mit `{err, errMsg}` im Body. Ohne das
      // auszupacken hieße jeder abgelehnte Gebotsversuch nur "Fehler 500".
      let code = 0;
      let message = text || `HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(text) as { err?: number; errMsg?: string };
        if (typeof parsed?.err === 'number') code = parsed.err;
        if (parsed?.errMsg) message = parsed.errMsg;
      } catch {
        // Kein JSON, dann bleibt der Rohtext stehen.
      }
      throw new KickbaseError(response.status, message, code);
    }

    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
}

function toSquadPlayer(wire: WireSquadPlayer): SquadPlayer {
  return {
    id: wire.i,
    name: wire.n,
    position: clampPosition(wire.pos),
    marketValue: wire.mv,
    mvgl: wire.mvgl,
    isInLineup: wire.lo != null,
    lineupOrder: wire.lo ?? null,
    averagePoints: wire.ap ?? 0,
    mvChange1d: wire.tfhmvt ?? 0,
    mvChange7d: wire.sdmvt ?? 0,
    status: wire.st ?? 0,
    probability: wire.prob ?? 0,
    teamId: wire.tid ?? '',
    imagePath: wire.pim ?? '',
  };
}

/** Test-only: der Mapper hängt an einer echten Antwort, das gehört geprüft. */
export const _marketInternal = { toMarketPlayer };

function toMarketPlayer(wire: WireMarketPlayer): MarketPlayer {
  const marketValue = wire.mv ?? 0;
  // `uop` ohne `uoid` wäre nutzlos: ohne Id kein Rückzug.
  const myOffer =
    wire.uop != null && wire.uoid
      ? { amount: wire.uop, offerId: wire.uoid }
      : null;
  const offers = (wire.ofs ?? []).map((offer) => toMarketOffer(offer, wire.uoid));

  return {
    id: wire.i,
    name: wire.n,
    firstName: wire.fn ?? '',
    position: clampPosition(wire.pos ?? 1),
    marketValue,
    price: wire.prc ?? marketValue,
    expiresInSeconds: wire.exs ?? 0,
    offerCount: wire.ofc ?? 0,
    myOffer,
    offers,
    status: wire.st ?? 0,
    probability: wire.prob ?? 0,
    averagePoints: wire.ap ?? 0,
    teamId: wire.tid ?? '',
    imagePath: wire.pim ?? '',
    trend: wire.mvt ?? 0,
  };
}

/**
 * Ein einzelnes Gebot. Kickbase führt keine eigene Gebots-Id: `u` und `uoid`
 * tragen dieselbe Nutzer-Id, und genau die steht am Spieler als `uoid`, wenn
 * das Gebot das eigene ist. Daran hängt `isMine`.
 */
function toMarketOffer(wire: WireMarketOffer, myOfferId: string | undefined): MarketOffer {
  const userId = wire.u ?? wire.uoid ?? '';
  return {
    userId,
    userName: wire.unm ?? '',
    amount: wire.uop ?? 0,
    imagePath: wire.uim ?? '',
    isMine: !!myOfferId && userId === myOfferId,
  };
}

function clampPosition(code: number): PositionCode {
  if (code === 1 || code === 2 || code === 3 || code === 4) return code;
  // Defensive: future Kickbase changes should not crash the app.
  return 1;
}

function toTeamRow(wire: WireTeamRow): TeamRow {
  return {
    id: wire.tid,
    name: wire.tn,
    position: wire.cpl,
    points: wire.cp,
    matchesPlayed: wire.mc,
    goalDifference: wire.gd,
  };
}

function toPlayerDetails(wire: WirePlayerDetails): PlayerDetails {
  const ph = wire.ph ?? [];
  const lastMatchdayPoints: number[] = [];
  const hasPlayedFlags: boolean[] = [];
  for (const entry of ph) {
    lastMatchdayPoints.push(entry.hp ? entry.p ?? 0 : 0);
    hasPlayedFlags.push(!!entry.hp);
  }
  return {
    firstName: wire.fn ?? '',
    lastName: wire.ln ?? '',
    averagePoints: wire.ap ?? 0,
    status: wire.st ?? 0,
    statusText: wire.stxt ?? '',
    teamId: wire.tid ?? '',
    teamName: wire.tn ?? '',
    probability: wire.prob ?? 0,
    lastMatchdayPoints,
    hasPlayedFlags,
    matchSummary: (wire.mdsum ?? []).map(toMatchSummary),
  };
}

/** Die Codes aus `k`, die gezählt werden. Die übrigen stehen bei `WirePerformanceMatch`. */
const EVENT_GOAL = 1;
const EVENT_OWN_GOAL = 2;
const EVENT_ASSIST = 3;

/**
 * Der Verein für Spieltage ohne `pt`. Kickbase führt `pt` nur an gespielten
 * Spieltagen, die kommenden tragen nur die Paarung (gegen die echte API
 * geprüft, 17.09.2026). Der eigene Verein ist der, der in allen diesen
 * Paarungen vorkommt. Bei einer einzigen Paarung bleiben zwei übrig, dann
 * entscheidet der zuletzt bekannte `pt`.
 */
function inferTeamId(matches: WirePerformanceMatch[]): string {
  const open = matches.filter((match) => !match.pt && match.t1 && match.t2);
  const first = open[0];
  if (!first) return '';
  const candidates = [first.t1 ?? '', first.t2 ?? ''].filter((id) =>
    open.every((match) => match.t1 === id || match.t2 === id),
  );
  if (candidates.length === 1) return candidates[0] ?? '';
  const lastKnown = [...matches].reverse().find((match) => match.pt)?.pt ?? '';
  return candidates.includes(lastKnown) ? lastKnown : '';
}

/**
 * Eine Saison der Spielerhistorie. Spieltage ohne Nummer oder ohne beide
 * Vereine fallen weg: ohne sie lässt sich weder einordnen noch anzeigen.
 *
 * Heim oder auswärts steht nirgends als Feld. Es ergibt sich daraus, ob der
 * eigene Verein (`pt`) als erster oder zweiter geführt wird, und daraus
 * wiederum der Gegner und die Reihenfolge der Tore.
 */
function toPerformanceSeason(wire: WirePerformanceSeason): PerformanceSeason {
  const matchdays: PerformanceMatchday[] = [];
  const upcomingTeamId = inferTeamId(wire.ph ?? []);
  for (const match of wire.ph ?? []) {
    const day = match.day ?? 0;
    const teamId = match.pt || upcomingTeamId;
    if (day <= 0 || !match.t1 || !match.t2) continue;
    const isHome = match.t1 === teamId;
    const events = match.k ?? [];
    const countOf = (code: number): number => events.filter((event) => event === code).length;
    matchdays.push({
      day,
      // `p` fehlt ganz, wenn der Spieler nicht im Kader stand. 0 waere falsch:
      // null Punkte gibt es auch mit Einsatz.
      points: typeof match.p === 'number' ? match.p : null,
      minutes: parseInt(match.mp ?? '', 10) || 0,
      teamId,
      opponentId: isHome ? match.t2 : match.t1,
      home: isHome,
      goalsFor: (isHome ? match.t1g : match.t2g) ?? 0,
      goalsAgainst: (isHome ? match.t2g : match.t1g) ?? 0,
      kickoff: match.md ?? '',
      goals: countOf(EVENT_GOAL),
      ownGoals: countOf(EVENT_OWN_GOAL),
      assists: countOf(EVENT_ASSIST),
    });
  }
  return {
    id: wire.sid ?? '',
    title: wire.ti ?? '',
    competition: wire.n ?? '',
    matchdays,
  };
}

function toMatchSummary(wire: WireMatchSummary): MatchSummary {
  return {
    day: wire.day,
    state: wire.mdst,
    team1Id: wire.t1,
    team2Id: wire.t2,
    team1Goals: wire.t1g,
    team2Goals: wire.t2g,
  };
}

function toManagerRank(wire: WireRankingUser): ManagerRank {
  return {
    id: wire.i,
    name: wire.n ?? '',
    imagePath: wire.uim ?? '',
    seasonPoints: wire.sp ?? 0,
    seasonPlace: wire.spl ?? 0,
    dayPoints: wire.mdp ?? 0,
    dayPlace: wire.mdpl ?? 0,
    teamValue: wire.tv ?? 0,
  };
}

/** Feed-Eintrag für eine Korrektur durch den Admin; `data.t` 2 heißt Punkte, 1 Budget. */
const ACTIVITY_ADJUSTMENT = 29;
const ADJUSTMENT_POINTS = 2;
const ADJUSTMENT_BUDGET = 1;
/** Mehr Korrekturen in einer Saison sind nicht zu erwarten. */
const ADJUSTMENT_MAX = 100;

function toAdjustment(wire: WireActivity): LeagueAdjustment[] {
  const data = wire.data;
  if (wire.t !== ACTIVITY_ADJUSTMENT || !data?.i || !data.amt) return [];
  const kind = data.t === ADJUSTMENT_POINTS ? 'points' : data.t === ADJUSTMENT_BUDGET ? 'budget' : null;
  if (!kind) return [];
  return [{ managerId: data.i, kind, amount: data.amt, date: wire.dt ?? '' }];
}

/** Spieltage ohne Nummer fallen weg, ohne sie lässt sich nichts einordnen. */
function toManagerSeason(wire: WireManagerSeason): ManagerSeason {
  const matchdays: ManagerMatchday[] = [];
  for (const entry of wire.it ?? []) {
    const day = entry.day ?? 0;
    if (day <= 0) continue;
    matchdays.push({
      day,
      points: entry.mdp ?? 0,
      kickoff: entry.md ?? '',
      won: entry.tw === true,
    });
  }
  return {
    id: wire.sid ?? '',
    title: wire.sn ?? '',
    place: wire.pl ?? 0,
    averagePoints: wire.ap ?? 0,
    totalPoints: wire.tp ?? 0,
    wins: wire.mdw ?? 0,
    matchdays,
  };
}
