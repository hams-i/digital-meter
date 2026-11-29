import {
  BOARD, CALIBRATION, CHANNEL, COLOR, DEFAULT_COLOR, DEFAULT_VISIBILITY, DRAW_TOOLS, EMPTY_BOARD,
  MEASUREMENT, MODES, PANEL_FILE, TOOL_SHORTCUTS, isColor, isEditing, measurementText, send, toolShortcut,
} from "./shared.js";
import { markNode, shape } from "./marks.js";
import styles from "./overlay.css";

const POSITION = "toolbarPosition";
const proportionalTools = new Set(["rectangle", "ellipse"]);
const straightTools = new Set(["line", "arrow", "ruler"]);
const leafFullscreenElements = "video, iframe, canvas, img, object, embed";

if (!globalThis.digitalMeterDrawingMounted) {
  globalThis.digitalMeterDrawingMounted = true;
  initialize();
}

function browserScale() {
  return window.devicePixelRatio * (window.visualViewport?.scale ?? 1);
}

function rectangle(x, y, width, height) {
  return { x, y, width, height };
}

function dragRectangle(start, end) {
  return rectangle(
    Math.min(start.x, end.x), Math.min(start.y, end.y),
    Math.abs(start.x - end.x), Math.abs(start.y - end.y),
  );
}

function point(event) {
  return { x: event.clientX, y: event.clientY };
}

function markId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function labelFor(element) {
  const id = element.getAttribute("id");
  const className = element.classList.item(0);
  const tag = element.localName;
  return (tag + (id ? "#" + id : className ? "." + className : "")).slice(0, 100);
}

function hitTest(root, x, y) {
  let element = root.elementFromPoint(x, y);
  while (element?.shadowRoot) {
    const inner = element.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === element) break;
    element = inner;
  }
  if (!element) return null;

  const bounds = element.getBoundingClientRect();
  if (element.localName === "iframe" && element.contentDocument && element.offsetWidth && element.offsetHeight) {
    const scaleX = bounds.width / element.offsetWidth;
    const scaleY = bounds.height / element.offsetHeight;
    const left = bounds.x + element.clientLeft * scaleX;
    const top = bounds.y + element.clientTop * scaleY;
    const frameX = (x - left) / scaleX;
    const frameY = (y - top) / scaleY;
    if (frameX >= 0 && frameY >= 0 && frameX < element.clientWidth && frameY < element.clientHeight) {
      const inner = hitTest(element.contentDocument, frameX, frameY);
      if (inner) {
        const b = inner.bounds;
        return {
          label: inner.label,
          bounds: rectangle(left + b.x * scaleX, top + b.y * scaleY, b.width * scaleX, b.height * scaleY),
        };
      }
    }
  }
  return { label: labelFor(element), bounds };
}

function initialize() {
  const panelUrl = chrome.runtime.getURL(PANEL_FILE);
  const extensionOrigin = new URL(panelUrl).origin;
  const listeners = new AbortController();
  const events = { signal: listeners.signal };
  const captureEvents = { ...events, capture: true };
  document.querySelector("digital-meter-layer[popover=manual]")?.remove();
  const host = document.createElement("digital-meter-layer");
  host.setAttribute("popover", "manual");
  const shadow = host.attachShadow({ mode: "closed" });
  const stylesheet = new CSSStyleSheet();
  stylesheet.replaceSync(styles);
  shadow.adoptedStyleSheets = [stylesheet];

  const marksLayer = shape("g", {});
  const previewLayer = shape("g", {});
  const canvas = shape("svg", { class: "canvas", "aria-hidden": "true" });
  canvas.append(marksLayer, previewLayer);

  const capture = document.createElement("div");
  capture.className = "capture";
  capture.tabIndex = -1;
  capture.hidden = true;
  const box = document.createElement("div");
  box.className = "box";
  box.hidden = true;
  const readout = document.createElement("div");
  readout.className = "readout";
  readout.hidden = true;
  const frame = document.createElement("iframe");
  frame.title = "Digital Meter araç çubuğu";
  frame.setAttribute("allow", "clipboard-write");
  const grip = document.createElement("div");
  grip.className = "grip";
  grip.title = "Araç çubuğunu sürükle";
  shadow.append(canvas, capture, box, readout, frame, grip);

  let visibility = DEFAULT_VISIBILITY;
  let calibration = null;
  let color = DEFAULT_COLOR;
  let board = EMPTY_BOARD;
  let selectedIds = new Set();
  let visibilityRequest = 0;
  let savedPosition = null;
  let panelHeight = 58;
  let panelPosition = { x: 0, y: 0 };
  let toolbarDrag = null;
  let mode = null;
  let gesture = null;
  let lastPoint = null;
  let animation = 0;
  let editor = null;
  let editorPosition = null;
  let fullscreenLayer = null;
  let contextTimer;

  function checkContext() {
    if (listeners.signal.aborted) return false;
    if (chrome.runtime?.id) return true;

    listeners.abort();
    if (animation) cancelAnimationFrame(animation);
    renderVisibility(DEFAULT_VISIBILITY);
    return false;
  }

  async function persist(values) {
    try {
      await chrome.storage.local.set(values);
    } catch (error) {
      if (checkContext()) throw error;
    }
  }

  function positionFrame() {
    const width = Math.min(600, Math.max(0, innerWidth - 24));
    const height = Math.min(panelHeight, Math.max(0, innerHeight - 24));
    const maxX = Math.max(0, innerWidth - width - 8);
    const maxY = Math.max(0, innerHeight - height - 8);

    if (visibility === "minimized") {
      grip.hidden = true;
      Object.assign(frame.style, {
        width: "56px", height: "56px", left: `${Math.max(0, innerWidth - 72)}px`,
        top: `${Math.max(0, innerHeight - 72)}px`,
      });
      return;
    }

    const preferred = toolbarDrag?.current ?? savedPosition ?? { x: (innerWidth - width) / 2, y: 12 };
    panelPosition = {
      x: Math.max(0, Math.min(maxX, preferred.x)),
      y: Math.max(0, Math.min(maxY, preferred.y)),
    };
    Object.assign(frame.style, {
      width: `${width}px`, height: `${height}px`,
      left: `${panelPosition.x}px`, top: `${panelPosition.y}px`,
    });
    grip.hidden = false;
    Object.assign(grip.style, {
      left: `${panelPosition.x + 7}px`, top: `${panelPosition.y + 8}px`,
    });
  }

  function renderVisibility(next) {
    if (document.hidden) next = DEFAULT_VISIBILITY;
    if (visibility === next) return;
    visibility = next;
    if (next !== "open") {
      toolbarDrag = null;
      setMode(null);
    }
    if (next === "hidden") {
      clearInterval(contextTimer);
      contextTimer = undefined;
      host.remove();
      frame.removeAttribute("src");
      restoreFullscreenLayer();
      return;
    }

    positionFrame();
    const query = next === "minimized" ? "embedded=minimized" : "embedded";
    frame.src = `${panelUrl}?${query}`;
    if (!host.isConnected) {
      placeOverlay();
    }
    // Reloading an extension leaves its existing content script in the document.
    contextTimer ??= setInterval(checkContext, 1000);
  }

  function refreshVisibility() {
    if (!checkContext()) return;
    const request = ++visibilityRequest;
    if (document.hidden) {
      renderVisibility(DEFAULT_VISIBILITY);
      return;
    }
    send("page-ready").then((result) => {
      if (request === visibilityRequest) renderVisibility(result?.visibility ?? DEFAULT_VISIBILITY);
    }).catch(checkContext);
  }

  document.addEventListener("visibilitychange", refreshVisibility, events);
  window.addEventListener("pageshow", (event) => { if (event.persisted) refreshVisibility(); }, events);

  function restoreFullscreenLayer() {
    if (!fullscreenLayer) return;
    const { dialog, target, stylesheet } = fullscreenLayer;
    fullscreenLayer = null;
    if (dialog.isConnected && target.parentNode === dialog) dialog.parentNode.moveBefore(target, dialog);
    dialog.close();
    dialog.remove();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== stylesheet);
  }

  function mountFullscreenLayer(target) {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("data-digital-meter-fullscreen", "");
    dialog.setAttribute("aria-label", "Tam ekran çizim ve ölçüm");
    const stylesheet = new CSSStyleSheet();
    stylesheet.replaceSync(`
      dialog[data-digital-meter-fullscreen] {
        position: fixed !important; inset: 0 !important; margin: 0 !important;
        width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important;
        border: 0 !important; padding: 0 !important; background: transparent !important;
        overflow: visible !important; pointer-events: none !important;
      }
      dialog[data-digital-meter-fullscreen]::backdrop { background: transparent !important; pointer-events: none !important; }
      dialog[data-digital-meter-fullscreen] > :fullscreen { pointer-events: auto !important; }
    `);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet];
    target.before(dialog);
    // The atomic move keeps the native player fullscreen and playable inside the dialog.
    dialog.moveBefore(target, null);
    dialog.showModal();
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      document.exitFullscreen().catch(() => {});
    }, events);
    fullscreenLayer = { dialog, target, stylesheet };
  }

  function placeOverlay() {
    const target = document.fullscreenElement;
    const needsLayer = target?.matches(leafFullscreenElements) && typeof target.moveBefore === "function";
    if (fullscreenLayer && fullscreenLayer.target !== target) {
      if (host.isConnected) document.documentElement.moveBefore(host, null);
      restoreFullscreenLayer();
    }
    if (!fullscreenLayer && needsLayer) mountFullscreenLayer(target);
    const parent = fullscreenLayer?.dialog ?? target ?? document.documentElement;
    if (host.matches(":popover-open")) host.hidePopover();
    if (host.parentNode !== parent) {
      if (host.isConnected && typeof parent.moveBefore === "function") parent.moveBefore(host, null);
      else parent.append(host);
    }
    host.showPopover();
    positionFrame();
  }

  document.addEventListener("fullscreenchange", () => {
    if (checkContext() && host.isConnected) placeOverlay();
  }, captureEvents);

  window.addEventListener("message", (event) => {
    if (!host.isConnected || event.source !== frame.contentWindow || event.origin !== extensionOrigin) return;
    if (event.data?.channel !== CHANNEL || visibility !== "open") return;
    const { type, height } = event.data;
    if (type === "resize" && Number.isFinite(height) && height > 0) {
      panelHeight = height;
      positionFrame();
    }
  }, events);

  grip.addEventListener("pointerdown", (event) => {
    if (!checkContext() || event.button !== 0 || toolbarDrag) return;
    event.preventDefault();
    event.stopPropagation();
    toolbarDrag = { pointer: event.pointerId, origin: point(event), initial: panelPosition };
    grip.setPointerCapture(event.pointerId);
  }, events);

  grip.addEventListener("pointermove", (event) => {
    if (toolbarDrag?.pointer !== event.pointerId) return;
    event.stopPropagation();
    toolbarDrag.current = {
      x: toolbarDrag.initial.x + event.clientX - toolbarDrag.origin.x,
      y: toolbarDrag.initial.y + event.clientY - toolbarDrag.origin.y,
    };
    positionFrame();
  }, events);

  grip.addEventListener("lostpointercapture", (event) => {
    if (toolbarDrag?.pointer !== event.pointerId) return;
    const moved = toolbarDrag.current;
    toolbarDrag = null;
    if (!moved) return;
    savedPosition = panelPosition;
    persist({ [POSITION]: savedPosition }).catch(() => {});
  }, events);

  function browserStatus(status = "") {
    if (checkContext()) send("page-status", { status, mode }).catch(checkContext);
  }

  async function editBoard(action) {
    if (!checkContext()) return false;
    const result = await send("board-edit", { action }).catch(() => null);
    if (!result?.ok) browserStatus(result?.limit ? "Çizim sınırı doldu." : "Çizim güncellenemedi.");
    return result?.ok;
  }

  function eraseSelection() {
    const ids = [...selectedIds];
    finishGesture();
    return editBoard({ op: "erase", ids });
  }

  function measure(bounds, kind, label) {
    const value = {
      width: bounds.width, height: bounds.height, kind, label,
      source: location.hostname || "Yerel dosya", scale: browserScale(), createdAt: Date.now(),
    };
    return persist({ [MEASUREMENT]: value });
  }

  function noCapture(callback) {
    capture.style.pointerEvents = "none";
    try {
      return callback();
    } finally {
      capture.style.removeProperty("pointer-events");
    }
  }

  function targetAt(position) {
    return noCapture(() => hitTest(document, position.x, position.y));
  }

  function markAt(position) {
    return noCapture(() => shadow.elementFromPoint(position.x, position.y)?.closest("[data-mark]")?.dataset.mark);
  }

  function renderMarks() {
    marksLayer.replaceChildren(...board.marks.map((mark) => markNode(mark, calibration, {
      selected: selectedIds.has(mark.id) && mode === "move",
    })));
    if (gesture?.targets && gesture.changed) hideDraggedMarks();
  }

  function hideDraggedMarks() {
    for (const node of marksLayer.children) {
      if (gesture.targets.has(node.dataset.mark)) node.setAttribute("display", "none");
    }
  }

  function updateSelection(ids) {
    selectedIds = ids;
    for (const node of marksLayer.children) node.toggleAttribute("data-selected", ids.has(node.dataset.mark));
  }

  function showBounds(bounds, kind) {
    box.hidden = false;
    box.dataset.kind = kind;
    Object.assign(box.style, {
      left: `${bounds.x}px`, top: `${bounds.y}px`,
      width: `${bounds.width}px`, height: `${bounds.height}px`,
    });
    readout.hidden = kind === "marquee";
    if (readout.hidden) return;
    readout.textContent = measurementText({
      width: bounds.width, height: bounds.height, scale: browserScale(),
    }, calibration);
    const y = bounds.y + bounds.height + 8;
    readout.style.left = `${Math.max(6, Math.min(bounds.x, innerWidth - readout.offsetWidth - 6))}px`;
    readout.style.top = `${y + 30 < innerHeight ? Math.max(6, y) : Math.max(6, bounds.y - 34)}px`;
  }

  function delta(from, to) {
    return [Math.round((to.x - from.x) * 10) / 10, Math.round((to.y - from.y) * 10) / 10];
  }

  function currentMark() {
    const { mark, start, shift } = gesture;
    const [dx, dy] = delta(start, lastPoint);
    let end = [dx, dy];
    if (shift && proportionalTools.has(mark.kind)) {
      const size = Math.max(Math.abs(dx), Math.abs(dy));
      end = [dx < 0 ? -size : size, dy < 0 ? -size : size];
    } else if (shift && straightTools.has(mark.kind)) {
      end = Math.abs(dx) >= Math.abs(dy) ? [dx, 0] : [0, dy];
    }
    return { ...mark, end };
  }

  function marqueeSelection(bounds) {
    const right = bounds.x + bounds.width;
    const bottom = bounds.y + bounds.height;
    const ids = new Set(gesture.base);
    for (const [id, rect] of gesture.bounds) {
      if (rect.right >= bounds.x && rect.left <= right && rect.bottom >= bounds.y && rect.top <= bottom) ids.add(id);
    }
    return ids;
  }

  function paint() {
    animation = 0;
    if (!mode || !lastPoint) return;
    if (gesture?.mark) {
      previewLayer.replaceChildren(markNode(currentMark(), calibration, { preview: true }));
    } else if (gesture?.targets && gesture.changed) {
      const [dx, dy] = delta(gesture.start, lastPoint);
      previewLayer.replaceChildren(...board.marks.filter((mark) => gesture.targets.has(mark.id)).map((mark) => {
        const [x, y] = mark.origin;
        return markNode({ ...mark, origin: [x + dx, y + dy] }, calibration, { preview: true, selected: true });
      }));
    } else if (gesture?.bounds && gesture.changed) {
      const bounds = dragRectangle(gesture.start, lastPoint);
      showBounds(bounds, "marquee");
      updateSelection(marqueeSelection(bounds));
    } else if (mode === "area" || mode === "element") {
      const bounds = mode === "area" ? gesture && dragRectangle(gesture.start, lastPoint) : targetAt(lastPoint)?.bounds;
      if (bounds) showBounds(bounds, mode);
      else box.hidden = readout.hidden = true;
    } else if (mode === "move" || mode === "eraser") {
      capture.toggleAttribute("data-hit", Boolean(markAt(lastPoint)));
    }
  }

  function schedulePaint() {
    if (mode && !animation) animation = requestAnimationFrame(paint);
  }

  function finishGesture(canceled = true) {
    const pointer = gesture?.pointer;
    if (canceled && gesture?.bounds) selectedIds = gesture.previous;
    gesture = null;
    if (pointer != null && capture.hasPointerCapture(pointer)) capture.releasePointerCapture(pointer);
    box.hidden = readout.hidden = true;
    previewLayer.replaceChildren();
    capture.removeAttribute("data-dragging");
    renderMarks();
  }

  function removeEditor() {
    editor?.remove();
    editor = editorPosition = null;
  }

  function setMode(next) {
    finishGesture();
    removeEditor();
    lastPoint = null;
    updateSelection(new Set());
    mode = next;
    capture.hidden = !next;
    capture.dataset.mode = next ?? "";
    canvas.toggleAttribute("data-hittable", next === "move" || next === "eraser");
    capture.removeAttribute("data-hit");
  }

  function chooseShortcut(key) {
    const tools = TOOL_SHORTCUTS.get(key);
    const next = tools[(tools.indexOf(mode) + 1) % tools.length];
    if (next !== mode) setMode(next);
  }

  function openEditor(position) {
    editor = document.createElement("form");
    editor.className = "text-editor";
    editorPosition = position;
    const input = document.createElement("input");
    input.placeholder = "Metin yaz…";
    input.setAttribute("aria-label", "Çizim metni");
    input.maxLength = 160;
    input.style.color = color;
    const submit = document.createElement("button");
    submit.textContent = "Ekle";
    editor.append(input, submit);
    Object.assign(editor.style, {
      left: `${Math.max(4, Math.min(position.x, innerWidth - 240))}px`,
      top: `${Math.max(4, Math.min(position.y, innerHeight - 48))}px`,
    });
    editor.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      const id = markId();
      const mark = { id, kind: "text", text, color, origin: [editorPosition.x, editorPosition.y + 13] };
      removeEditor();
      editBoard({ op: "add", id, mark });
    }, events);
    shadow.append(editor);
    input.focus({ preventScroll: true });
  }

  function keyboard(event) {
    if (!checkContext() || visibility !== "open") return;
    if (event.key === "Escape" && mode) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (editor) removeEditor();
      else {
        setMode(null);
        browserStatus();
      }
      return;
    }
    if (editor || isEditing(event) || event.altKey) return;
    const shortcut = toolShortcut(event);
    if (shortcut) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) {
        chooseShortcut(shortcut);
        browserStatus();
      }
      return;
    }
    if (!mode) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      event.stopImmediatePropagation();
      finishGesture();
      editBoard({ op: event.shiftKey ? "redo" : "undo" });
    } else if ((event.key === "Delete" || event.key === "Backspace") && mode === "move" && selectedIds.size) {
      event.preventDefault();
      event.stopImmediatePropagation();
      eraseSelection();
    }
  }

  window.addEventListener("keydown", keyboard, captureEvents);

  function updateShapeModifier(event) {
    if (!gesture?.mark || gesture.shift === event.shiftKey) return;
    gesture.shift = event.shiftKey;
    schedulePaint();
  }

  function shapeKey(event) {
    if (event.key === "Shift") updateShapeModifier(event);
  }

  window.addEventListener("keydown", shapeKey, captureEvents);
  window.addEventListener("keyup", shapeKey, captureEvents);

  capture.addEventListener("pointerdown", (event) => {
    if (!checkContext() || event.button !== 0 || gesture) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.composedPath()[0] !== capture) return;
    const focused = document.activeElement;
    if (focused && focused !== host) focused.blur();
    if (mode === "move" || proportionalTools.has(mode) || straightTools.has(mode)) {
      capture.focus({ preventScroll: true });
    }
    lastPoint = point(event);
    if (mode === "text") {
      removeEditor();
      openEditor(lastPoint);
      return;
    }
    if (mode === "move" || mode === "eraser") {
      const id = markAt(lastPoint);
      if (mode === "eraser") {
        if (id) editBoard({ op: "erase", id });
        return;
      }
      gesture = { start: lastPoint, pointer: event.pointerId };
      if (id) {
        if (event.shiftKey) {
          const next = new Set(selectedIds);
          if (!next.delete(id)) next.add(id);
          updateSelection(next);
        } else if (!selectedIds.has(id)) {
          updateSelection(new Set([id]));
        }
        if (!selectedIds.has(id)) {
          gesture = null;
          return;
        }
        gesture.targets = selectedIds;
        capture.setAttribute("data-dragging", "");
      } else {
        gesture.previous = selectedIds;
        gesture.base = event.shiftKey ? selectedIds : new Set();
        gesture.bounds = Array.from(marksLayer.children, (node) => [node.dataset.mark, node.getBoundingClientRect()]);
        updateSelection(gesture.base);
      }
    } else {
      gesture = { start: lastPoint, pointer: event.pointerId };
      if (DRAW_TOOLS.includes(mode)) {
        gesture.mark = {
          id: markId(), kind: mode, origin: [lastPoint.x, lastPoint.y], end: [0, 0],
          points: mode === "pen" ? [[0, 0]] : undefined, color, scale: browserScale(),
        };
        updateShapeModifier(event);
      }
    }
    capture.setPointerCapture(event.pointerId);
    schedulePaint();
  }, events);

  function track(event) {
    const position = point(event);
    lastPoint = position;
    updateShapeModifier(event);
    if (gesture?.mark?.kind === "pen") {
      const points = gesture.mark.points;
      const next = delta(gesture.start, position);
      const previous = points.at(-1);
      if (Math.hypot(next[0] - previous[0], next[1] - previous[1]) >= 1.5) {
        if (points.length >= 300) {
          // Thin long strokes without interrupting the gesture.
          gesture.mark.points = points.filter((_, index) => index % 2 === 0);
        }
        gesture.mark.points.push(next);
      }
    } else if (gesture?.targets || gesture?.bounds) {
      const distance = Math.hypot(...delta(gesture.start, position));
      if (!gesture.changed && distance >= (gesture.targets ? 1 : 3)) {
        gesture.changed = true;
        if (gesture.targets) hideDraggedMarks();
      }
    }
    schedulePaint();
  }

  capture.addEventListener("pointermove", (event) => {
    if (gesture && event.pointerId !== gesture.pointer) return;
    track(event);
  }, events);

  capture.addEventListener("pointerleave", () => {
    if (gesture) return;
    lastPoint = null;
    box.hidden = readout.hidden = true;
  }, events);

  capture.addEventListener("pointerup", async (event) => {
    if (!checkContext() || gesture?.pointer !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    track(event);
    const { mark, start, targets, bounds, changed } = gesture;
    if (bounds) {
      if (changed) updateSelection(marqueeSelection(dragRectangle(start, lastPoint)));
      finishGesture(false);
      return;
    }
    if (targets) {
      const movement = delta(start, lastPoint);
      finishGesture();
      if (changed && movement.some(Boolean)) await editBoard({ op: "move", ids: [...targets], delta: movement });
      return;
    }
    if (mark) {
      const updated = currentMark();
      finishGesture();
      const [dx, dy] = updated.end;
      const valid = mark.kind === "pen" || (proportionalTools.has(mark.kind)
        ? Math.abs(dx) >= 2 && Math.abs(dy) >= 2 : Math.hypot(dx, dy) >= 3);
      if (valid) await editBoard({ op: "add", id: mark.id, mark: updated });
      return;
    }

    const targetElement = mode === "element" && targetAt(lastPoint);
    const area = mode === "area" && dragRectangle(start, lastPoint);
    finishGesture();
    if (!targetElement && !(area && area.width >= 2 && area.height >= 2)) return;
    const kind = mode;
    setMode(null);
    try {
      await measure(targetElement?.bounds ?? area, kind, targetElement?.label ?? "Serbest alan");
      browserStatus();
    } catch {
      browserStatus("Ölçüm kaydedilemedi.");
    }
  }, events);

  capture.addEventListener("pointercancel", () => finishGesture(), events);
  capture.addEventListener("lostpointercapture", () => { if (gesture) finishGesture(); }, events);
  capture.addEventListener("contextmenu", (event) => event.preventDefault(), events);
  capture.addEventListener("wheel", (event) => {
    if (gesture) event.preventDefault();
  }, { ...events, passive: false });
  window.addEventListener("scroll", schedulePaint, captureEvents);
  window.addEventListener("resize", () => {
    if (!checkContext()) return;
    if (visibility !== "hidden") positionFrame();
    schedulePaint();
  }, events);

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.channel !== CHANNEL) return false;
    if (message.type === "workspace-visibility") {
      visibilityRequest++;
      renderVisibility(message.visibility);
      respond({ ok: true });
    } else if (message.type === "context") {
      respond({ ok: true, mode, scale: browserScale() });
    } else if (message.type === "tool-shortcut" && visibility === "open" && TOOL_SHORTCUTS.has(message.key)) {
      chooseShortcut(message.key);
      respond({ ok: true, mode });
    } else if (message.type === "delete-selection") {
      if (mode === "move" && selectedIds.size) {
        eraseSelection().then((ok) => respond({ ok }));
        return true;
      }
      respond({ ok: true });
    } else if (message.type === "set-color" && isColor(message.color)) {
      color = message.color;
      if (mode === "move" && selectedIds.size) {
        editBoard({ op: "color", ids: [...selectedIds], color: message.color })
          .then((ok) => respond({ ok }));
        return true;
      }
      respond({ ok: true });
    } else if (message.type === "set-mode" && MODES.has(message.mode)) {
      const requested = message.mode;
      if (requested === "eraser" && mode === "move" && selectedIds.size) {
        eraseSelection().then((ok) => respond({ ok, mode }));
        return true;
      }
      if (requested === "viewport") {
        setMode(null);
        const viewport = window.visualViewport ?? document.documentElement;
        const width = viewport.width ?? viewport.clientWidth;
        const height = viewport.height ?? viewport.clientHeight;
        measure(rectangle(0, 0, width, height), "viewport", "Görünür sayfa")
          .then(() => respond({ ok: true, mode }), () => respond({ ok: false }));
        return true;
      }
      setMode(visibility === "open" ? requested : null);
      respond({ ok: true, mode });
    }
    return false;
  });

  const changesBeforeRead = new Set();

  function updateValues(values) {
    for (const key of Object.keys(values)) changesBeforeRead.add(key);
    if (CALIBRATION in values) calibration = values[CALIBRATION] ?? null;
    if (COLOR in values && isColor(values[COLOR] ?? DEFAULT_COLOR)) color = values[COLOR] ?? DEFAULT_COLOR;
    if (BOARD in values) {
      board = values[BOARD] ?? EMPTY_BOARD;
      selectedIds = new Set(board.marks.filter((mark) => selectedIds.has(mark.id)).map((mark) => mark.id));
    }
    if (BOARD in values || CALIBRATION in values) {
      renderMarks();
      schedulePaint();
    }
    if (POSITION in values) {
      savedPosition = values[POSITION] ?? null;
      if (visibility === "open") positionFrame();
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    updateValues(Object.fromEntries(Object.entries(changes).map(([key, { newValue }]) => [key, newValue])));
  });

  chrome.storage.local.get([CALIBRATION, POSITION, COLOR, BOARD]).then((values) => {
    if (!checkContext()) return;
    for (const key of changesBeforeRead) delete values[key];
    updateValues(values);
  }).catch(checkContext);
  refreshVisibility();
}
