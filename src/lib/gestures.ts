export interface GestureOptions {
  element: HTMLElement | SVGElement;
  /**
   * Fired when the view should be panned.
   * @param dx The delta X in screen pixels
   * @param dy The delta Y in screen pixels
   * @returns false to prevent default handling by caller wrapper
   */
  onPan?: (dx: number, dy: number) => boolean | void;
  
  /**
   * Fired when the view should be zoomed.
   * @param zoomDelta The multiplier to apply to the current zoom (e.g. 1.1 for zoom in)
   * @param pointerX The X coordinate of the zoom center relative to the element
   * @param pointerY The Y coordinate of the zoom center relative to the element
   * @returns false to prevent default handling by caller wrapper
   */
  onZoom?: (zoomDelta: number, pointerX: number, pointerY: number) => boolean | void;

  /**
   * Fired when a pointer goes down. Return false to prevent gesture handling for this pointer.
   */
  onPointerDown?: (e: PointerEvent) => boolean | void;
  
  /**
   * Fired when pointers are released.
   */
  onPointerUp?: (e: PointerEvent, clickDistance: number) => void;
  
  /**
   * Fired during a drag operation (single pointer). Return false to prevent default pan behavior.
   */
  onDrag?: (e: PointerEvent, dx: number, dy: number) => boolean | void;

  /**
   * Fired on wheel events (trackpad two-finger scroll or mouse wheel). Return false to prevent default zoom.
   */
  onWheel?: (e: WheelEvent) => boolean | void;
}

export function setupGestures(options: GestureOptions) {
  const activePointers = new Map<number, { x: number; y: number }>();
  let pointerDownPos = { x: 0, y: 0 };
  let lastPinchDist = 0;
  let lastPinchMidX = 0;
  let lastPinchMidY = 0;

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (options.onWheel) {
      if (options.onWheel(e) === false) return;
    }
    const rect = options.element.getBoundingClientRect();
    const zoomDelta = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    options.onZoom?.(zoomDelta, e.clientX - rect.left, e.clientY - rect.top);
  };

  const onPointerDown = (e: PointerEvent) => {
    // Only allow left click (0) or middle click (1) for mouse panning/gestures.
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
    
    if (options.onPointerDown) {
      if (options.onPointerDown(e) === false) return;
    }
    
    pointerDownPos = { x: e.clientX, y: e.clientY };
    try {
      options.element.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone (e.g. a touch that ended): nothing to capture.
    }
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    
    if (activePointers.size === 2) {
      const [a, b] = [...activePointers.values()];
      const rect = options.element.getBoundingClientRect();
      lastPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
      lastPinchMidX = (a.x + b.x) / 2 - rect.left;
      lastPinchMidY = (a.y + b.y) / 2 - rect.top;
    }
  };

  /**
   * Ends a drag that has left the pattern area: over a menu or toolbar, off the edge, or out of
   * the window. Without this, letting go over a menu was never seen here, the pointer stayed
   * "down", and moving back over the pattern kept dragging it.
   */
  const endPointer = (e: PointerEvent) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.delete(e.pointerId);
    try {
      if (options.element.hasPointerCapture?.(e.pointerId)) options.element.releasePointerCapture(e.pointerId);
    } catch {
      // already released
    }
    // Infinity: not a tap.
    options.onPointerUp?.(e, Infinity);
  };

  const hasLeftElement = (e: PointerEvent): boolean => {
    const rect = options.element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false; // not laid out: nothing to compare against
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) return true;
    // Inside the area but under something else (a menu, toolbar or panel drawn over it).
    const under = typeof document.elementFromPoint === "function" ? document.elementFromPoint(e.clientX, e.clientY) : null;
    return !!under && !options.element.contains(under);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!activePointers.has(e.pointerId)) return;
    // The mouse button was let go somewhere we didn't hear about (e.g. outside the window).
    if (e.pointerType === "mouse" && e.buttons === 0) {
      endPointer(e);
      return;
    }
    // A finger can't hover and its pointerup always comes back to us, so passing under a
    // toolbar mid-drag shouldn't end it.
    if (activePointers.size === 1 && e.pointerType !== "touch" && hasLeftElement(e)) {
      endPointer(e);
      return;
    }
    
    const lastPos = activePointers.get(e.pointerId)!;
    const dx = e.clientX - lastPos.x;
    const dy = e.clientY - lastPos.y;
    
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1) {
      let allowPan = true;
      if (options.onDrag) {
        if (options.onDrag(e, dx, dy) === false) allowPan = false;
      }
      if (allowPan) {
        options.onPan?.(dx, dy);
      }
    } else if (activePointers.size === 2) {
      const [a, b] = [...activePointers.values()];
      const rect = options.element.getBoundingClientRect();
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const midX = (a.x + b.x) / 2 - rect.left;
      const midY = (a.y + b.y) / 2 - rect.top;
      
      if (lastPinchDist > 0) {
        const zoomDelta = dist / lastPinchDist;
        options.onZoom?.(zoomDelta, midX, midY);
      }
      
      const panX = midX - lastPinchMidX;
      const panY = midY - lastPinchMidY;
      options.onPan?.(panX, panY);
      
      lastPinchDist = dist;
      lastPinchMidX = midX;
      lastPinchMidY = midY;
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!activePointers.has(e.pointerId)) return;
    
    activePointers.delete(e.pointerId);
    
    const clickDistance = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    options.onPointerUp?.(e, clickDistance);
  };

  options.element.addEventListener("wheel", onWheel as EventListener, { passive: false });
  options.element.addEventListener("pointerdown", onPointerDown as EventListener);
  options.element.addEventListener("pointermove", onPointerMove as EventListener);
  options.element.addEventListener("pointerup", onPointerUp as EventListener);
  options.element.addEventListener("pointercancel", onPointerUp as EventListener);
  options.element.addEventListener("lostpointercapture", endPointer as EventListener);
  
  return () => {
    options.element.removeEventListener("lostpointercapture", endPointer as EventListener);
    options.element.removeEventListener("wheel", onWheel as EventListener);
    options.element.removeEventListener("pointerdown", onPointerDown as EventListener);
    options.element.removeEventListener("pointermove", onPointerMove as EventListener);
    options.element.removeEventListener("pointerup", onPointerUp as EventListener);
    options.element.removeEventListener("pointercancel", onPointerUp as EventListener);
  };
}

/**
 * Stops the menu a press and hold opens on a touch screen: it takes the touch away before the
 * finger or stylus lifts, so what was being placed is lost. Text fields and links keep theirs.
 */
export function blockPressAndHoldMenu(element: HTMLElement) {
  element.addEventListener("contextmenu", (e) => {
    if (!(e.target as Element | null)?.closest?.("input, textarea, [contenteditable='true'], a[href]")) e.preventDefault();
  });
}

/**
 * For a text box that opens under a finger: the tap or hold that opened it carries on into the box,
 * and would open its menu. Once the box itself has been pressed, it has its menu as usual.
 */
export function blockOpeningMenu(input: HTMLInputElement) {
  let pressed = false;
  input.addEventListener("pointerdown", () => (pressed = true));
  input.addEventListener("contextmenu", (e) => {
    if (!pressed) e.preventDefault();
  });
}
