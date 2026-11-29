import {
  BOARD, CHANNEL, DRAW_TOOLS, EMPTY_BOARD, MEASUREMENT, PANEL_FILE, WORKSPACE,
  DEFAULT_VISIBILITY, isColor,
} from "./shared.js";

const panelUrl = chrome.runtime.getURL(PANEL_FILE);
const markLimit = 200;
const historyLimit = 60;
let pendingWrite = Promise.resolve();

function serializeWrite(operation) {
  const result = pendingWrite.then(operation);
  pendingWrite = result.catch(() => {});
  return result;
}

function sendToPage(tabId, type, payload = {}) {
  return chrome.tabs.sendMessage(tabId, { channel: CHANNEL, type, ...payload }, { frameId: 0 });
}

async function ensurePage(tabId) {
  try {
    await sendToPage(tabId, "context");
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
  }
}

async function workspace() {
  return (await chrome.storage.session.get(WORKSPACE))[WORKSPACE];
}

function belongsToWorkspace(state, tab) {
  return state?.tabId === tab?.id && state?.windowId === tab?.windowId && tab?.active;
}

async function setWorkspace(previous, next) {
  if (next) await chrome.storage.session.set({ [WORKSPACE]: next });
  else await chrome.storage.session.remove(WORKSPACE);

  if (previous && previous.tabId !== next?.tabId) {
    await sendToPage(previous.tabId, "workspace-visibility", { visibility: DEFAULT_VISIBILITY }).catch(() => {});
  }
  if (next) {
    await ensurePage(next.tabId).then(() => sendToPage(next.tabId, "workspace-visibility", {
      visibility: next.visibility,
    })).catch(() => {});
  }
}

chrome.action.onClicked.addListener((tab) => {
  if (tab.id == null || tab.url === panelUrl) return;
  serializeWrite(async () => {
    try {
      await ensurePage(tab.id);
    } catch {
      await chrome.tabs.create({ url: panelUrl, windowId: tab.windowId });
      return;
    }

    const previous = await workspace();
    const next = belongsToWorkspace(previous, tab) && previous.visibility === "open"
      ? null : { windowId: tab.windowId, tabId: tab.id, visibility: "open" };
    await setWorkspace(previous, next);
  }).catch(() => {});
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  serializeWrite(async () => {
    const previous = await workspace();
    if (previous?.windowId === windowId && previous.tabId !== tabId) {
      await setWorkspace(previous, { ...previous, tabId });
    }
  }).catch(() => {});
});

chrome.tabs.onDetached.addListener((tabId, { oldWindowId }) => {
  serializeWrite(async () => {
    const previous = await workspace();
    if (previous?.tabId !== tabId || previous.windowId !== oldWindowId) return;
    const [replacement] = await chrome.tabs.query({ windowId: oldWindowId, active: true });
    await setWorkspace(previous, replacement ? { ...previous, tabId: replacement.id } : null);
  }).catch(() => {});
});

chrome.windows.onRemoved.addListener((windowId) => {
  serializeWrite(async () => {
    const previous = await workspace();
    if (previous?.windowId === windowId) await setWorkspace(previous, null);
  }).catch(() => {});
});

function applyChanges(marks, changes, reverse = false) {
  const next = marks.slice();
  for (const { index, before, after, patch } of reverse ? changes.slice().reverse() : changes) {
    const value = reverse ? before : after;
    if (patch) next[index] = { ...next[index], ...value };
    else if (!value) next.splice(index, 1);
    else if (next[index]?.id === value.id) next[index] = value;
    else next.splice(index, 0, value);
  }
  return next;
}

function validPoint(point) {
  return Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
}

function validMark(mark) {
  if (!mark || typeof mark.id !== "string" || !DRAW_TOOLS.includes(mark.kind) || !isColor(mark.color)) return false;
  if (!validPoint(mark.origin)) return false;
  if (mark.kind === "pen") {
    return Array.isArray(mark.points) && mark.points.length > 0 && mark.points.length <= 300 && mark.points.every(validPoint);
  }
  if (mark.kind === "text") return typeof mark.text === "string" && mark.text.trim() !== "" && mark.text.length <= 160;
  return validPoint(mark.end) && (mark.kind !== "ruler" || (Number.isFinite(mark.scale) && mark.scale > 0));
}

function changesForSelection(marks, action) {
  const ids = new Set(Array.isArray(action.ids) ? action.ids : [action.id]);
  const selected = marks.map((mark, index) => ({ mark, index })).filter(({ mark }) => ids.has(mark.id));

  if (action.op === "erase") {
    return selected.reverse().map(({ mark, index }) => ({ index, before: mark, after: null }));
  }
  if (action.op === "move" && validPoint(action.delta)) {
    return selected.map(({ mark, index }) => ({
      index, patch: true, before: { origin: mark.origin },
      after: { origin: mark.origin.map((value, axis) => value + action.delta[axis]) },
    }));
  }
  if (action.op === "color" && isColor(action.color)) {
    return selected.filter(({ mark }) => mark.color !== action.color).map(({ mark, index }) => ({
      index, patch: true, before: { color: mark.color }, after: { color: action.color },
    }));
  }
  return null;
}

function editBoard(action, tab) {
  return serializeWrite(async () => {
    const { [BOARD]: board = EMPTY_BOARD } = await chrome.storage.local.get(BOARD);
    let { marks, undo, redo } = board;
    const data = {};

    if (action.op === "undo" || action.op === "redo") {
      const reversing = action.op === "undo";
      const entry = (reversing ? undo : redo).at(-1);
      if (!entry) return { ok: true };
      marks = applyChanges(marks, entry.changes ?? [entry], reversing);
      if (reversing) {
        undo = undo.slice(0, -1);
        redo = [...redo, entry];
      } else {
        redo = redo.slice(0, -1);
        undo = [...undo, entry];
      }
    } else {
      let changes;
      if (action.op === "add") {
        if (marks.length >= markLimit) return { ok: false, limit: true };
        const mark = action.mark;
        if (!validMark(mark) || mark.id !== action.id || marks.some(({ id }) => id === mark.id)) return { ok: false };
        changes = [{ index: marks.length, before: null, after: mark }];
        if (mark.kind === "ruler") {
          data[MEASUREMENT] = {
            kind: "ruler", length: Math.hypot(...mark.end), scale: mark.scale,
            label: "Cetvel", source: tab?.url ? new URL(tab.url).hostname || "Yerel dosya" : "",
          };
        }
      } else {
        changes = changesForSelection(marks, action);
        if (!changes) return { ok: false };
        if (!changes.length) return { ok: true };
      }
      marks = applyChanges(marks, changes);
      undo = [...undo, { changes }].slice(-historyLimit);
      redo = [];
    }

    data[BOARD] = { marks, undo, redo };
    await chrome.storage.local.set(data);
    return { ok: true };
  });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.channel !== CHANNEL || sender.id !== chrome.runtime.id) return false;
  const tabId = sender.tab?.id;
  const isEmbedded = tabId != null && (sender.url === `${panelUrl}?embedded`
    || sender.url === `${panelUrl}?embedded=minimized`);
  const isPage = !isEmbedded && sender.frameId === 0 && tabId != null
    && !sender.url?.startsWith(chrome.runtime.getURL(""));
  let result;

  if (message.type === "page-ready" && isPage) {
    result = workspace().then((state) => ({
      visibility: belongsToWorkspace(state, sender.tab) ? state.visibility : DEFAULT_VISIBILITY,
    }));
  } else if (message.type === "change-visibility" && isEmbedded
    && ["open", "minimized", DEFAULT_VISIBILITY].includes(message.visibility)) {
    result = serializeWrite(async () => {
      const previous = await workspace();
      if (!belongsToWorkspace(previous, sender.tab)) return { ok: false };
      const next = message.visibility === DEFAULT_VISIBILITY ? null : { ...previous, visibility: message.visibility };
      await setWorkspace(previous, next);
      return { ok: true };
    });
  } else if (isEmbedded && ["context", "set-mode", "tool-shortcut", "set-color", "delete-selection"].includes(message.type)) {
    result = sendToPage(tabId, message.type, { mode: message.mode, key: message.key, color: message.color })
      .then((context) => ({ ...context, tabId }));
  } else if (message.type === "page-status" && isPage) {
    chrome.runtime.sendMessage({
      channel: CHANNEL, type: "toolbar-status", tabId, status: message.status, mode: message.mode,
    }).catch(() => {});
    return false;
  } else if (message.type === "board-edit" && message.action && (isPage || isEmbedded)) {
    result = editBoard(message.action, sender.tab);
  } else {
    return false;
  }

  result.then(respond, () => respond({ ok: false }));
  return true;
});
