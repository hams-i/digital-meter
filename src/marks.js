import { lengthText } from "./shared.js";

const SVG = "http://www.w3.org/2000/svg";

export function shape(tag, attributes, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text != null) node.textContent = text;
  return node;
}

export function markNode(mark, calibration, { preview = false, selected = false } = {}) {
  const [x, y] = mark.origin;
  const [dx, dy] = mark.end ?? [0, 0];
  const group = shape("g", {
    transform: `translate(${x} ${y})`, "data-mark": mark.id, color: mark.color,
  });
  if (selected) group.setAttribute("data-selected", "");
  if (!preview) group.setAttribute("data-fixed", "");
  const simpleStroke = { fill: "none", stroke: "currentColor", "stroke-width": 2.5, "stroke-linecap": "round" };

  if (mark.kind === "pen") {
    const points = mark.points.map((point) => point.join(",")).join(" ");
    group.append(mark.points.length === 1
      ? shape("circle", { cx: 0, cy: 0, r: 1.5, fill: "currentColor" })
      : shape("polyline", { ...simpleStroke, points, "stroke-linejoin": "round" }));
  } else if (mark.kind === "rectangle") {
    group.append(shape("rect", {
      ...simpleStroke, x: Math.min(0, dx), y: Math.min(0, dy), width: Math.abs(dx), height: Math.abs(dy),
    }));
  } else if (mark.kind === "ellipse") {
    group.append(shape("ellipse", { ...simpleStroke, cx: dx / 2, cy: dy / 2, rx: Math.abs(dx / 2), ry: Math.abs(dy / 2) }));
  } else if (mark.kind === "text") {
    group.append(shape("text", { y: 0, class: "annotation-text", fill: "currentColor" }, mark.text));
  } else {
    const distance = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx) * 180 / Math.PI;
    group.append(shape("line", { ...simpleStroke, x2: dx, y2: dy }));
    if (mark.kind === "arrow" && distance > 0) {
      const size = Math.min(11, distance * 0.38);
      group.append(shape("path", {
        ...simpleStroke, transform: `translate(${dx} ${dy}) rotate(${angle})`,
        d: `M ${-size} ${-size / 2} L 0 0 L ${-size} ${size / 2}`,
      }));
    }
    if (mark.kind === "ruler") {
      const rotated = shape("g", { transform: `rotate(${angle})`, class: "ruler-ticks" });
      const step = distance > 900 ? 20 : 10;
      let ticks = `M 0 -8 V 8 M ${distance} -8 V 8`;
      for (let position = step; position < distance - 2; position += step) {
        const size = position % (step * 5) === 0 ? 8 : 4;
        ticks += ` M ${position} ${-size} V 0`;
      }
      rotated.append(shape("path", { ...simpleStroke, "stroke-width": 1.25, d: ticks }));
      group.append(rotated);
      const label = lengthText(distance, mark.scale, calibration);
      const width = label.length * 7.25 + 18;
      const labelGroup = shape("g", {
        class: "ruler-label",
        transform: `translate(${dx / 2} ${dy / 2})`,
      });
      const labelY = y + dy / 2 < 39 ? 13 : -37;
      labelGroup.append(
        shape("rect", { x: -width / 2, y: labelY, width, height: 25, rx: 5, fill: "#fff", stroke: "currentColor" }),
        shape("text", { x: 0, y: labelY + 16, "text-anchor": "middle", fill: "#171a21" }, label),
      );
      group.append(labelGroup);
    }
  }

  if (!preview) {
    const geometry = group.firstElementChild;
    const hit = geometry.cloneNode(true);
    hit.classList.add("mark-hit");
    group.prepend(hit);
  }
  return group;
}
