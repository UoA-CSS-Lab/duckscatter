import { DEFAULT_TARGET_RENDER_TIME_MS } from '../constants.js';

/** 連続値を追いかけず、同じ段階では同じ点を残す。低い保持率でも段階幅を保つ。 */
const KEEP_RATIOS = [
  0.0001, 0.00015, 0.0002, 0.0003, 0.0004, 0.0006, 0.0008, 0.001, 0.0015, 0.002, 0.003, 0.004,
  0.006, 0.008, 0.01, 0.015, 0.02, 0.03, 0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.3, 0.4, 0.6, 0.8, 1,
] as const;
// 計測前から点を落とさず、実際に時間超過が確認できた場合だけ間引く。
const INITIAL_LEVEL = KEEP_RATIOS.length - 1;
const UPDATE_INTERVAL_MS = 500;
/** これ未満の改善では、固定負荷や計測の揺れに対して点を減らし続けない。 */
const MIN_MEANINGFUL_GAIN = 0.05;

interface LodProbe {
  readonly level: number;
  readonly durationMs: number;
}

/** 移動のたびに停止期限を延ばし、パン・ズーム中の点集合の切り替えを抑える。 */
export class LodViewMotion {
  private settleAt = -Infinity;

  moved(nowMs: number): void {
    this.settleAt = nowMs + 200;
  }

  delay(nowMs: number): number {
    return Math.max(0, this.settleAt - nowMs);
  }

  reset(): void {
    this.settleAt = -Infinity;
  }
}

export interface LodAdjustment {
  readonly changed: boolean;
  readonly needsMoreSamples: boolean;
  /** 保持率を短時間に何度も切り替えないため、次の計測まで待つ時間。 */
  readonly retryAfterMs?: number;
}

/**
 * 点数の上限ではなく、計測時間から LOD の保持率を決める。
 * 同じ保持率で描いた結果だけを受け取り、遅れて届いた古い保持率の計測は使わない。
 */
export class AdaptiveLodController {
  private level = INITIAL_LEVEL;
  private targetMs: number;
  private readonly recentDurations: number[] = [];
  private smoothedDuration: number | undefined;
  private nextUpdateAt = -Infinity;
  private minimumLevel = 0;
  private maximumLevel = KEEP_RATIOS.length - 1;
  /** 保持率変更前の実測値。変更後も計測し、予測だけで間引きを確定しない。 */
  private probe: LodProbe | undefined;
  /** 間引いても速くならなかった場合に、密度を戻してよい処理時間の基準。 */
  private fixedCostBaselineMs: number | undefined;

  constructor(targetRenderTimeMs = DEFAULT_TARGET_RENDER_TIME_MS) {
    this.validateTarget(targetRenderTimeMs);
    this.targetMs = targetRenderTimeMs;
  }

  get keepRatio(): number {
    return KEEP_RATIOS[this.level];
  }

  get targetRenderTimeMs(): number {
    return this.targetMs;
  }

  setTargetRenderTimeMs(value: number): void {
    this.validateTarget(value);
    if (value === this.targetMs) return;
    this.targetMs = value;
    this.invalidateMeasurements();
  }

  /** データ・表示範囲・解像度・目標時間が変わったら、以前の試行と上下限を持ち越さない。 */
  invalidateMeasurements(preserveUpdateInterval = false): void {
    this.clearSamples();
    this.minimumLevel = 0;
    this.maximumLevel = KEEP_RATIOS.length - 1;
    this.probe = undefined;
    this.fixedCostBaselineMs = undefined;
    if (!preserveUpdateInterval) this.nextUpdateAt = -Infinity;
  }

  /** 別のデータを初期表示するときも、全点を保持して計測を始める。 */
  reset(): void {
    this.level = INITIAL_LEVEL;
    this.invalidateMeasurements();
  }

  observe(durationMs: number, sampledKeepRatio: number, nowMs: number): LodAdjustment {
    if (
      !Number.isFinite(durationMs) ||
      durationMs < 0 ||
      !Number.isFinite(nowMs) ||
      sampledKeepRatio !== this.keepRatio
    ) {
      return { changed: false, needsMoreSamples: false };
    }
    // 全点走査やキュー待ちは保持率に比例しないため、時間を保持率で割らない。
    // 同じ保持率の直近 3 件の中央値と平滑化で、一時的な負荷の影響を抑える。
    this.recentDurations.push(durationMs);
    if (this.recentDurations.length > 3) this.recentDurations.shift();
    if (this.recentDurations.length < 3 || nowMs < this.nextUpdateAt) {
      const retryAfterMs = Math.max(0, this.nextUpdateAt - nowMs);
      return { changed: false, needsMoreSamples: true, retryAfterMs };
    }
    const median = [...this.recentDurations].sort((a, b) => a - b)[1];
    this.smoothedDuration =
      this.smoothedDuration === undefined ? median : this.smoothedDuration * 0.5 + median * 0.5;
    const estimatedMs = this.smoothedDuration;

    if (this.probe) {
      const previous = this.probe;
      this.probe = undefined;
      if (
        this.level < previous.level &&
        estimatedMs > this.targetMs &&
        estimatedMs > previous.durationMs * (1 - MIN_MEANINGFUL_GAIN)
      ) {
        // 点を減らしても 5% の改善がなければ、元へ戻してそれ以上は間引かない。
        // ズーム後に疎な保持率が残っている場合は、同程度の時間で密度を戻せるかも調べる。
        this.minimumLevel = previous.level;
        this.fixedCostBaselineMs = Math.min(previous.durationMs, estimatedMs);
        return this.changeLevel(previous.level, nowMs);
      }
      if (this.level > previous.level) {
        const acceptableMs = Math.max(
          this.targetMs,
          (this.fixedCostBaselineMs ?? 0) * (1 + MIN_MEANINGFUL_GAIN)
        );
        if (estimatedMs > acceptableMs) {
          // 増やした結果が目標を超えたら直前へ戻し、同じ条件では再試行しない。
          this.maximumLevel = previous.level;
          return this.changeLevel(previous.level, nowMs);
        }
      }
    }

    const ratio = this.keepRatio;
    let nextLevel = this.level;
    if (this.fixedCostBaselineMs !== undefined) {
      // 固定負荷で目標を達成できないときも、処理時間をほぼ増やさず戻せる点を残す。
      if (this.level < this.maximumLevel) nextLevel = this.level + 1;
    } else if (estimatedMs > this.targetMs * 1.2 && this.level > this.minimumLevel) {
      // 20% の超過が続く場合だけ下げる。小さな時間差で点集合を切り替えない。
      const desiredRatio = ratio * ((this.targetMs * 0.9) / estimatedMs);
      nextLevel = this.level - 1;
      while (nextLevel > this.minimumLevel && KEEP_RATIOS[nextLevel] > desiredRatio) nextLevel--;
    } else if (estimatedMs > this.targetMs && this.level < this.maximumLevel) {
      // 保持率の下限や時間の許容帯でも、固定負荷だけなら密度を戻せるか実測する。
      this.fixedCostBaselineMs = estimatedMs;
      nextLevel = this.level + 1;
    } else if (estimatedMs <= this.targetMs && this.level < this.maximumLevel) {
      // 比例予測に余裕がなくても一段上を実測する。固定負荷のせいで疎な表示に留めない。
      nextLevel = this.level + 1;
      for (let level = this.maximumLevel; level > nextLevel; level--) {
        if (estimatedMs * (KEEP_RATIOS[level] / ratio) <= this.targetMs * 0.8) {
          nextLevel = level;
          break;
        }
      }
    }

    if (nextLevel === this.level) {
      return { changed: false, needsMoreSamples: false };
    }

    this.probe = { level: this.level, durationMs: estimatedMs };
    return this.changeLevel(nextLevel, nowMs);
  }

  private clearSamples(): void {
    this.recentDurations.length = 0;
    this.smoothedDuration = undefined;
  }

  private changeLevel(level: number, nowMs: number): LodAdjustment {
    this.level = level;
    this.clearSamples();
    this.nextUpdateAt = nowMs + UPDATE_INTERVAL_MS;
    return { changed: true, needsMoreSamples: false };
  }

  private validateTarget(value: number): void {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError('targetRenderTimeMs must be a finite positive number');
    }
  }
}
