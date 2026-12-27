/** Seconds between two pictures from which on a scene runs slower, so that it stays smooth. */
const smooth = 1 / 30,
  /** No slower than this share of its speed. */
  least = 0.25,
  /** Seconds at the least share after which it must have helped. */
  patience = 1;

/**
 * How much of its speed a playing scene keeps. What a picture costs grows with the time it covers, so where pictures come too
 * slowly each covers less.
 */
export class SlowMotion {
  share = 1;
  private mean = 0;
  private last = 0;
  /** The slowest it was since it began to slow down. */
  private worst = 0;
  private waited = 0;
  /** Slower time brought no more pictures: something else holds them up, such as a browser that saves power. */
  private useless = false;

  /** The most a picture may cover of the `seconds` it could: once it is slow, no more than a smooth one, or a slow picture makes the next one slow. */
  covers(seconds: number) {
    return this.share < 1 ? Math.min(seconds, smooth) * this.share : seconds;
  }
  /** `seconds` between the last two pictures. */
  picture(seconds: number) {
    // A single slow one is a stall, not a slow scene.
    const taken = Math.min(seconds, this.last);
    this.last = seconds;
    if (this.useless) {
      return;
    }
    this.mean += (taken - this.mean) * 0.3;
    if (this.share === 1) {
      this.worst = this.waited = 0;
    }
    this.worst = Math.max(this.worst, this.mean);
    this.share = Math.max(
      least,
      Math.min(1, this.share * (this.mean > smooth ? Math.max(0.75, smooth / this.mean) : 1.02)),
    );
    this.waited = this.share === least ? this.waited + seconds : 0;
    if (this.waited > patience && this.mean > 0.8 * this.worst) {
      this.useless = true;
      this.share = 1;
    }
  }
  /** Another scene, or the same from its start. */
  reset() {
    this.share = 1;
    this.mean = this.last = 0;
    this.useless = false;
  }
}
