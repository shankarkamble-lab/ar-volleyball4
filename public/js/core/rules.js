// Scoring and service rotation (rally-point scoring, FIVB style).
export const FORMATS = {
  quick: { bestOf: 1, points: 15, finalPoints: 15, label: 'Quick · 1 set to 15' },
  single: { bestOf: 1, points: 25, finalPoints: 25, label: '1 set to 25' },
  bo3: { bestOf: 3, points: 25, finalPoints: 15, label: 'Best of 3 (25/25/15)' },
  bo5: { bestOf: 5, points: 25, finalPoints: 15, label: 'Best of 5 (25×4, 15)' },
};

export class Match {
  constructor(format = FORMATS.single, teamSize = 1, firstServer = 0) {
    this.f = { ...format };
    this.teamSize = teamSize;
    this.score = [0, 0];
    this.sets = [0, 0];
    this.setNo = 1;
    this.serverTeam = firstServer;
    this.firstServerOfSet = firstServer;
    this.serveIdx = [0, 0];       // which player of each team serves next
    this.winner = -1;
    this.history = [];            // finished set scores
  }
  get setsToWin() { return Math.floor(this.f.bestOf / 2) + 1; }
  get isFinalSet() { return this.f.bestOf > 1 && this.setNo === this.f.bestOf; }
  get target() { return this.isFinalSet ? this.f.finalPoints : this.f.points; }

  // Award a rally to `team`. Returns {setWon, matchWon, sideOut}
  pointTo(team) {
    if (this.winner >= 0) return { setWon: false, matchWon: true, sideOut: false };
    const o = 1 - team;
    this.score[team]++;
    let sideOut = false;
    if (team !== this.serverTeam) {
      // side-out: receiving team wins the serve and rotates
      sideOut = true;
      this.serverTeam = team;
      this.serveIdx[team] = (this.serveIdx[team] + 1) % this.teamSize;
    }
    const res = { setWon: false, matchWon: false, sideOut };
    if (this.score[team] >= this.target && this.score[team] - this.score[o] >= 2) {
      res.setWon = true;
      this.sets[team]++;
      this.history.push(this.score.slice());
      if (this.sets[team] >= this.setsToWin) {
        this.winner = team;
        res.matchWon = true;
      } else {
        this.setNo++;
        this.score = [0, 0];
        // first serve alternates between sets
        this.firstServerOfSet = 1 - this.firstServerOfSet;
        this.serverTeam = this.firstServerOfSet;
      }
    }
    return res;
  }

  // set point / match point helper for the HUD
  pointState() {
    for (const t of [0, 1]) {
      const o = 1 - t;
      if (this.score[t] + 1 >= this.target && this.score[t] + 1 - this.score[o] >= 2) {
        return this.sets[t] + 1 >= this.setsToWin ? { team: t, kind: 'MATCH POINT' } : { team: t, kind: 'SET POINT' };
      }
    }
    return null;
  }

  toJSON() {
    return { f: this.f, ts: this.teamSize, sc: this.score, se: this.sets, n: this.setNo, sv: this.serverTeam, si: this.serveIdx, w: this.winner, h: this.history };
  }
  static fromJSON(j) {
    const m = new Match(j.f, j.ts);
    m.score = j.sc; m.sets = j.se; m.setNo = j.n; m.serverTeam = j.sv; m.serveIdx = j.si; m.winner = j.w; m.history = j.h;
    return m;
  }
}
