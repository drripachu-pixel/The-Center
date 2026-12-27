import type { BrowserInputAction } from '../shared/types';

type Point = { x: number; y: number };
type Button = 'left' | 'middle' | 'right';

// The canvas uses object-contain. Ignore the margins unless a drag is in progress.
function point(el: HTMLElement, e: MouseEvent, clamp: boolean): Point | null {
  const canvas = el.querySelector('canvas');
  if (!canvas?.width || !canvas.height) return null;
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
  if (!scale) return null;
  const x = 0.5 + (e.clientX - rect.left - rect.width / 2) / (canvas.width * scale);
  const y = 0.5 + (e.clientY - rect.top - rect.height / 2) / (canvas.height * scale);
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
}

export function bindRemotePointer(el: HTMLElement, send: (action: BrowserInputAction) => void) {
  let held: { id: number; button: Button; clickCount: number; pos: Point } | undefined;
  let previous: { time: number; x: number; y: number; button: Button } | undefined;
  let pending: Point | undefined;
  let frame = 0;
  const flush = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (pending) send({ kind: 'move', ...pending });
    pending = undefined;
  };
  function down(e: PointerEvent) {
    if (held || !e.isPrimary || e.button < 0 || e.button > 2) return;
    const pos = point(el, e, false);
    if (!pos) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    el.setPointerCapture(e.pointerId);
    flush();
    const button = (['left','middle','right'] as const)[e.button]!;
    const double = previous && previous.button === button && e.timeStamp - previous.time < 450 &&
      Math.hypot(previous.x - e.clientX, previous.y - e.clientY) < 5;
    previous = double ? undefined : { time: e.timeStamp, x: e.clientX, y: e.clientY, button };
    held = { id: e.pointerId, button, clickCount: double ? 2 : 1, pos };
    send({ kind: 'down', button, clickCount: held.clickCount, ...pos });
  }
  function move(e: PointerEvent) {
    if (!e.isPrimary || (held && held.id !== e.pointerId)) return;
    const pos = point(el, e, !!held);
    if (!pos) return;
    if (held) held.pos = pos;
    pending = pos;
    if (!frame) frame = requestAnimationFrame(flush);
  }
  function release(e?: PointerEvent) {
    if (!held || (e && held.id !== e.pointerId)) return;
    const { id, button, pos, clickCount } = held;
    held = undefined;
    flush();
    const end = e?.type === 'pointerup' ? point(el, e, true) : null;
    send({ kind: 'up', ...(end ?? pos), button, clickCount });
    if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
  }
  const cancel = () => release();
  const controller = new AbortController();
  const opts = { signal: controller.signal };
  el.addEventListener('pointerdown', down, opts);
  el.addEventListener('pointermove', move, opts);
  el.addEventListener('pointerup', release, opts);
  el.addEventListener('pointercancel', release, opts);
  el.addEventListener('lostpointercapture', release, opts);
  el.addEventListener('contextmenu', e => e.preventDefault(), opts);
  el.addEventListener('auxclick', e => e.preventDefault(), opts);
  window.addEventListener('blur', cancel, opts);
  return () => {
    controller.abort();
    release();
    cancelAnimationFrame(frame);
  };
}
