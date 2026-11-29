import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "@heroui/react/button";
import {
  ArrowUpRight, Check, Circle, Clipboard, Crosshair, Ellipsis, Eraser, GripVertical, Maximize,
  Minus, MousePointer2, Pencil, Redo2, Ruler, Scan, Slash, Square, Type, Undo2, X,
} from "lucide-react";
import {
  BOARD, CALIBRATION, CHANNEL, COLOR, DEFAULT_COLOR, EMPTY_BOARD, MEASUREMENT,
  REFERENCE_LENGTH, TOOL_SHORTCUTS, isEditing, measurementText, send, toolShortcut,
} from "./shared.js";
import "./panel.css";

const params = new URLSearchParams(location.search);
const embedded = params.has("embedded");
const visibility = params.get("embedded") === "minimized" ? "minimized" : "open";
const root = document.getElementById("root");
const keysByTool = new Map([...TOOL_SHORTCUTS].flatMap(([key, tools]) => tools.map((tool) => [tool, key.toUpperCase()])));
const palette = [
  ["#20242c", "Siyah"], ["#2563eb", "Mavi"], ["#dc2626", "Kırmızı"], ["#ea580c", "Turuncu"],
  ["#16a34a", "Yeşil"], ["#9333ea", "Mor"], ["#ffffff", "Beyaz"],
];
const drawingTools = [
  ["move", "Seç ve taşı", MousePointer2, "Sürükleyerek birden çok çizim seç · Shift ile seçime ekle"],
  ["pen", "Kalem", Pencil], ["line", "Çizgi", Slash, "Çizgi · Shift ile yatay/dikey"],
  ["arrow", "Ok", ArrowUpRight, "Ok · Shift ile yatay/dikey"],
  ["rectangle", "Dikdörtgen", Square, "Dikdörtgen · Shift ile kare"],
  ["ellipse", "Elips", Circle, "Elips · Shift ile daire"],
  ["text", "Metin", Type], ["eraser", "Silgi", Eraser],
];
const measureTools = [
  ["ruler", "Cetvel", Ruler, "Cetvel · Shift ile yatay/dikey"], ["element", "HTML öğesi ölç", Crosshair],
  ["area", "Alan ölç", Scan], ["viewport", "Görünür sayfayı ölç", Maximize],
];

function useMeterStorage() {
  const [data, setData] = useState(null);
  useEffect(() => {
    let mounted = true;
    const earlyChanges = {};
    let loaded = false;
    function onChange(changes, area) {
      if (area !== "local") return;
      const values = Object.fromEntries(Object.entries(changes).map(([key, change]) => [key, change.newValue]));
      if (loaded) setData((previous) => ({ ...previous, ...values }));
      else Object.assign(earlyChanges, values);
    }
    function initialize(initial) {
      if (!mounted) return;
      loaded = true;
      setData({ ...initial, ...earlyChanges });
    }
    chrome.storage.onChanged.addListener(onChange);
    chrome.storage.local.get([BOARD, CALIBRATION, COLOR, MEASUREMENT])
      .then(initialize, () => initialize({}));
    return () => {
      mounted = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);
  return data;
}

function Tool({ title, hint = title, shortcut, icon: Icon, onPress, pressed, disabled, children, className = "" }) {
  return (
    <Button variant="ghost" size="sm" isIconOnly aria-label={title} aria-pressed={pressed}
      render={(props) => <button {...props} aria-keyshortcuts={shortcut} title={shortcut ? `${hint} · ${shortcut}` : hint} />}
      isDisabled={disabled} className={`tool ${className}`} onPress={onPress}>
      {Icon ? <Icon size={17} strokeWidth={1.8} aria-hidden="true" /> : children}
    </Button>
  );
}

function Palette({ color, choose }) {
  const [custom, setCustom] = useState(color);
  return (
    <form className="palette" aria-label="Çizim rengi" onSubmit={(event) => {
      event.preventDefault();
      choose(custom);
    }}>
      {palette.map(([value, label]) => (
        <Tool key={value} title={label} pressed={color === value} onPress={() => choose(value)}>
          <span className="swatch" style={{ "--swatch": value }}>
            {color === value && <Check size={12} color={value === "#ffffff" ? "#20242c" : "#fff"} aria-hidden="true" />}
          </span>
        </Tool>
      ))}
      <label className="custom-color" title="Özel renk"><input aria-label="Özel renk" type="color" value={custom}
        onChange={(event) => setCustom(event.target.value)} /></label>
      <Button size="sm" variant="ghost" className="quiet-button" type="submit">Uygula</Button>
    </form>
  );
}

function Calibration({ current, onApply, onClose }) {
  const [length, setLength] = useState("");
  const value = Number(length.trim().replace(",", "."));
  return (
    <form className="calibration" onSubmit={(event) => {
      event.preventDefault();
      if (value > 0 && Number.isFinite(value)) onApply(value);
    }}>
      <div className="control-heading"><strong>Ekran kalibrasyonu</strong>
        <Tool title="Kalibrasyonu kapat" icon={X} onPress={onClose} />
      </div>
      <div className="reference" style={{ width: REFERENCE_LENGTH }} aria-hidden="true" />
      <label className="calibration-field">Çizginin fiziksel uzunluğu (cm)
        <input inputMode="decimal" value={length} onChange={(event) => setLength(event.target.value)} placeholder="4,24" maxLength={9} />
      </label>
      <div className="calibration-actions">
        {current && <Button size="sm" variant="ghost" className="quiet-button" onPress={() => onApply(null)}>CSS cm’ye dön</Button>}
        <Button size="sm" className="primary-button" type="submit" isDisabled={!(value > 0 && Number.isFinite(value))}>Kaydet</Button>
      </div>
    </form>
  );
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const input = document.createElement("textarea");
    input.value = text;
    input.style.cssText = "position:fixed;left:-1000px;top:0";
    const previous = document.activeElement;
    document.body.append(input);
    input.select();
    const copied = document.execCommand("copy");
    input.remove();
    previous?.focus();
    if (!copied) throw new Error("Clipboard unavailable");
  }
}

function Toolbar() {
  const data = useMeterStorage();
  const [mode, setMode] = useState(null);
  const [menu, setMenu] = useState(null);
  const [status, setStatus] = useState("");
  const timeout = useRef(null);
  const board = data?.[BOARD] ?? EMPTY_BOARD;
  const calibration = data?.[CALIBRATION];
  const color = data?.[COLOR] ?? DEFAULT_COLOR;
  const measurement = data?.[MEASUREMENT];

  function notify(message) {
    clearTimeout(timeout.current);
    setStatus(message);
    timeout.current = setTimeout(() => setStatus(""), 2700);
  }

  useEffect(() => {
    let active = true;
    let tabId;
    function onMessage(message, sender) {
      if (sender.id !== chrome.runtime.id || message?.channel !== CHANNEL
        || message.type !== "toolbar-status" || message.tabId !== tabId) return;
      setMode(message.mode);
      if (message.status) notify(message.status);
    }
    chrome.runtime.onMessage.addListener(onMessage);
    send("context").then((context) => {
      if (!active || !context?.ok) return;
      tabId = context.tabId;
      setMode(context.mode);
    }).catch(() => {});
    return () => {
      active = false;
      chrome.runtime.onMessage.removeListener(onMessage);
      clearTimeout(timeout.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (visibility !== "open") return;
    const reportSize = () => {
      const height = Math.ceil(root.getBoundingClientRect().height);
      if (height) window.parent.postMessage({ channel: CHANNEL, type: "resize", height }, "*");
    };
    const observer = new ResizeObserver(reportSize);
    observer.observe(root);
    reportSize();
    return () => observer.disconnect();
  }, []);

  async function chooseMode(next) {
    setMenu(null);
    const result = await send("set-mode", { mode: next === mode ? null : next }).catch(() => null);
    if (result?.ok) setMode(result.mode);
    else notify("Araç açılamadı.");
  }

  async function editHistory(op) {
    const result = await send("board-edit", { action: { op } }).catch(() => null);
    if (!result?.ok) notify("Çizim güncellenemedi.");
  }

  useEffect(() => {
    if (visibility !== "open") return;
    function onKey(event) {
      const editing = isEditing(event);
      const shortcut = editing ? null : toolShortcut(event);
      if (shortcut) {
        event.preventDefault();
        if (!event.repeat) {
          setMenu(null);
          send("tool-shortcut", { key: shortcut }).then((result) => {
            if (result?.ok) setMode(result.mode);
            else notify("Araç açılamadı.");
          }).catch(() => notify("Araç açılamadı."));
        }
      } else if (event.key === "Escape" && (menu || mode)) {
        event.preventDefault();
        if (menu) setMenu(null);
        else chooseMode(null);
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z"
        && !editing) {
        event.preventDefault();
        editHistory(event.shiftKey ? "redo" : "undo");
      } else if (mode === "move" && !editing && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        send("delete-selection").catch(() => notify("Seçim silinemedi."));
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menu, mode, visibility]);

  async function chooseColor(selected) {
    setMenu(null);
    try {
      const result = await send("set-color", { color: selected });
      if (!result?.ok) throw new Error("Missing page context");
      await chrome.storage.local.set({ [COLOR]: selected });
    } catch {
      notify("Renk kaydedilemedi.");
    }
  }

  async function applyCalibration(length) {
    try {
      if (length === null) await chrome.storage.local.remove(CALIBRATION);
      else {
        const context = await send("context");
        if (!context?.ok) throw new Error("Missing page context");
        await chrome.storage.local.set({ [CALIBRATION]: REFERENCE_LENGTH * context.scale / length });
      }
      setMenu(null);
    } catch {
      notify("Kalibrasyon kaydedilemedi.");
    }
  }

  function changeVisibility(next) {
    send("change-visibility", { visibility: next }).then((result) => {
      if (!result?.ok) notify("Araç çubuğu güncellenemedi.");
    }).catch(() => notify("Araç çubuğu güncellenemedi."));
  }

  function toggleMenu(next) {
    setMenu(menu === next ? null : next);
  }

  function renderTool([key, title, icon, hint]) {
    return <Tool key={key} title={title} hint={hint} shortcut={keysByTool.get(key)} icon={icon}
      pressed={key === "viewport" ? undefined : mode === key}
      onPress={() => chooseMode(key)} />;
  }

  if (!data) return null;
  if (visibility === "minimized") {
    return <div className="launcher"><Tool title="Digital Meter’ı aç" icon={Ruler} onPress={() => changeVisibility("open")} /></div>;
  }

  return (
    <main className="meter" aria-label="Digital Meter">
      <div className="toolbar" role="group" aria-label="Çizim ve ölçüm araçları">
        <div className="grip-icon"><GripVertical size={17} aria-hidden="true" /></div>
        <div className="tool-group drawing-tools">{drawingTools.map(renderTool)}</div>
        <div className="tool-group">
          <Tool title="Renk seç" pressed={menu === "color"} onPress={() => toggleMenu("color")}>
            <span className="swatch" style={{ "--swatch": color }} />
          </Tool>
          {measureTools.slice(0, 2).map(renderTool)}
        </div>
        <div className="tool-group">
          <Tool title="Geri al" icon={Undo2} disabled={!board.undo.length} onPress={() => editHistory("undo")} />
          <Tool title="Yinele" icon={Redo2} disabled={!board.redo.length} onPress={() => editHistory("redo")} />
          <Tool title="Diğer araçlar" icon={Ellipsis} pressed={menu === "more" || menu === "calibration"
            || mode === "area"} onPress={() => toggleMenu("more")} />
        </div>
        <div className="tool-group window-tools">
          <Tool title="Küçült" icon={Minus} onPress={() => changeVisibility("minimized")} />
          <Tool title="Kapat" icon={X} onPress={() => changeVisibility("hidden")} />
        </div>
      </div>
      {menu === "color" && <Palette color={color} choose={chooseColor} />}
      {menu === "more" && (
        <div className="more">
          {measureTools.slice(2).map(([key, title, Icon]) => (
            <Button key={key} size="sm" variant="ghost" className="quiet-button" aria-pressed={key === mode}
              onPress={() => chooseMode(key)}><Icon size={15} aria-hidden="true" />{title}</Button>
          ))}
          <Button size="sm" variant="ghost" className="quiet-button"
            onPress={() => setMenu("calibration")}>Ekranı kalibre et</Button>
        </div>
      )}
      {menu === "calibration" && <Calibration current={calibration} onApply={applyCalibration} onClose={() => setMenu(null)} />}
      {(measurement || status) && <div className="measurement">
        {status ? <span role="status">{status}</span> : <>
          <span className="measure-label" title={measurement.label}>{measurement.label}</span>
          <output aria-label="Son ölçüm">{measurementText(measurement, calibration)}</output>
          <Tool title="Ölçümü kopyala" icon={Clipboard} onPress={() => {
            copyText(measurementText(measurement, calibration)).then(
              () => notify("Ölçüm kopyalandı."), () => notify("Ölçüm kopyalanamadı."),
            );
          }} />
        </>}
      </div>}
    </main>
  );
}

document.documentElement.dataset.embedded = String(embedded);
createRoot(root).render(embedded ? <Toolbar /> : (
  <main className="unavailable">
    <Ruler size={22} aria-hidden="true" />
    <h1>Digital Meter</h1>
    <p>Çizim ve ölçüm için eklentiyi bir web sayfasında aç.</p>
  </main>
));
