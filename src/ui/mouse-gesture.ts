/** クリックとパンで同じ距離を使う。高 DPI でも手の移動量は CSS px で判定する。 */
const DRAG_DISTANCE = 4;

/** 主ボタンを押してから離すまでを追跡し、パンとクリックを排他的に扱う。 */
export class MouseGesture {
  private press: MouseEvent | null = null;
  private skipClick = false;
  private tracking: AbortController | null = null;
  private brushActive = false;
  private dragPan = false;
  private savedCursor = '';

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onPan: (dx: number, dy: number, start?: MouseEvent) => void
  ) {}

  setDragPan(enabled: boolean): void {
    if (enabled === this.dragPan) return;
    this.cancel();
    if (enabled) this.savedCursor = this.canvas.style.cursor;
    this.dragPan = enabled;
    this.canvas.style.cursor = enabled ? 'grab' : this.savedCursor;
  }

  setBrushActive(active: boolean): void {
    this.brushActive = active;
    if (active) this.cancel();
  }

  private moved(event: MouseEvent): boolean {
    if (!this.press) return false;
    const dx = event.clientX - this.press.clientX;
    const dy = event.clientY - this.press.clientY;
    return Math.hypot(dx, dy) >= DRAG_DISTANCE;
  }

  begin(down: MouseEvent): void {
    if (down.button !== 0) return;
    this.stopTracking();
    this.press = down;
    this.skipClick = this.brushActive;
    const win = this.canvas.ownerDocument.defaultView;
    if (!win || !this.dragPan || this.brushActive) return;

    // 押している間だけ領域外の移動とボタン解放も受け取る。
    this.tracking = new AbortController();
    const { signal } = this.tracking;
    let last = down;
    let dragging = false;
    const move = (event: MouseEvent) => {
      if (down.defaultPrevented || event.defaultPrevented) {
        this.cancel();
        return;
      }
      if (!dragging && !this.moved(event)) return;
      // 最初の移動には閾値未満の分も含める。ラベルから同じ位置の入力が転送されても二重に動かさない。
      const dx = event.clientX - last.clientX;
      const dy = event.clientY - last.clientY;
      if (!dx && !dy) return;
      const { width, height } = this.canvas.getBoundingClientRect();
      if (!width || !height) return;
      const start = !dragging;
      dragging = true;
      this.skipClick = true;
      last = event;
      if (start) this.canvas.style.cursor = 'grabbing';
      this.onPan((2 * dx) / width, (-2 * dy) / height, start ? event : undefined);
    };
    win.addEventListener(
      'mousemove',
      (event) => {
        if ((event.buttons & 1) === 0) this.cancel();
        else move(event);
      },
      { signal }
    );
    win.addEventListener(
      'mouseup',
      (event) => {
        if (event.button !== 0) return;
        move(event);
        this.stopTracking();
      },
      { signal }
    );
    win.addEventListener('blur', () => this.cancel(), { signal });
  }

  /** パン無効時の往復ドラッグや、領域を離れた後のクリックも除外する。 */
  suppressClick(event?: MouseEvent): void {
    if (this.press && (!event || this.moved(event))) this.skipClick = true;
  }

  acceptClick(event: MouseEvent): boolean {
    if (event.button !== 0) return false;
    const cancelled = this.skipClick || this.brushActive || this.moved(event);
    this.press = null;
    this.skipClick = false;
    this.stopTracking();
    return !cancelled && !event.defaultPrevented;
  }

  cancel(): void {
    this.suppressClick();
    this.stopTracking();
  }

  private stopTracking(): void {
    if (!this.tracking) return;
    this.tracking.abort();
    this.tracking = null;
    this.canvas.style.cursor = 'grab';
  }
}
