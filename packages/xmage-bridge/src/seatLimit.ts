/** Counts the XMage seats our players hold at all tables, because each one costs a proxy session. */
export class SeatLimit {
  private readonly max: number;
  private held = 0;

  constructor(max: number) {
    this.max = max;
  }

  get full(): boolean {
    return this.held >= this.max;
  }

  /** Returns what gives the seat back, or null when none is left. */
  take(): (() => void) | null {
    if (this.full) return null;
    this.held += 1;
    let given = false;
    return () => {
      if (given) return;
      given = true;
      this.held -= 1;
    };
  }
}
