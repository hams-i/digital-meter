export const CHANNEL = "digital-meter";
export const PANEL_FILE = "panel.html";
export const WORKSPACE = "toolbarWorkspace";
export const MEASUREMENT = "lastMeasurement";
export const CALIBRATION = "calibration";
export const BOARD = "drawingBoard";
export const COLOR = "drawingColor";
export const DEFAULT_COLOR = "#2563eb";
export const DEFAULT_VISIBILITY = "hidden";
export const REFERENCE_LENGTH = 160;
export const DRAW_TOOLS = ["pen", "line", "arrow", "rectangle", "ellipse", "text", "ruler"];
export const MODES = new Set([...DRAW_TOOLS, "move", "eraser", "element", "area", "viewport", null]);
export const TOOL_SHORTCUTS = new Map([
  ["v", ["move"]], ["u", ["rectangle", "ellipse"]], ["m", ["ruler"]],
  ["l", ["pen", "line", "arrow"]], ["t", ["text"]], ["f", ["element"]],
]);
export const EMPTY_BOARD = { marks: [], undo: [], redo: [] };
export const isColor = (value) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

const pxFormat = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });
const cmFormat = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function send(type, payload = {}) {
  return chrome.runtime.sendMessage({ channel: CHANNEL, type, ...payload });
}

export function isEditing(event) {
  return event.composedPath().some((node) => node instanceof Element
    && (node.isContentEditable || node.matches("input, textarea, select, [role='textbox']")));
}

export function toolShortcut(event) {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  const key = event.key.toLowerCase();
  return TOOL_SHORTCUTS.has(key) ? key : null;
}

export function pixels(value) {
  return pxFormat.format(value);
}

export function centimeters(value, scale, pixelsPerCm) {
  return cmFormat.format(pixelsPerCm ? value * scale / pixelsPerCm : value * 2.54 / 96);
}

export function lengthText(length, scale, calibration) {
  return `${pixels(length)} px · ${centimeters(length, scale, calibration)} cm`;
}

export function measurementText(value, calibration) {
  if (value.kind === "ruler") return lengthText(value.length, value.scale, calibration);
  const px = `${pixels(value.width)} × ${pixels(value.height)} px`;
  const cm = [value.width, value.height].map((size) => centimeters(size, value.scale, calibration));
  return `${px} · ${cm.join(" × ")} cm`;
}
