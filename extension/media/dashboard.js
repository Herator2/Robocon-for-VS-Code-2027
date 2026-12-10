// Renders the dashboard messages posted by src/ui/dashboardPanel.ts.
/* global acquireVsCodeApi, document, window, setInterval, getComputedStyle, ResizeObserver */
(() => {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const el = (tag, className, text = "") => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = text;
    return node;
  };
  const fmt = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 4 });
  const STATE = { init: "Starting", ready: "Ready", running: "Running", post_run: "Finished", patch: "Patching" };
  const MAX_SERIES = 8;

  let series = {};
  /** Series name → palette slot. A series keeps its colour until the log clears. */
  let slots = new Map();
  let lastFrameAt = 0;
  let hover;

  document.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-command]");
    if (button && !button.disabled) vscode.postMessage({ command: button.dataset.command });
  });

  // Status
  function showStatus({ connected, state, offline, recording }) {
    const chips = [];
    const chip = (label, tone, extra = "") => {
      const node = el("span", `chip ${extra}`);
      const dot = el("span", "dot");
      dot.dataset.tone = tone;
      node.append(dot, label);
      chips.push(node);
    };
    chip(connected ? "Connected" : "Not connected", connected ? "ok" : "muted");
    if (state) chip(connected ? STATE[state] ?? state : `Last seen ${(STATE[state] ?? state).toLowerCase()}`, state === "running" ? "info" : "muted");
    if (offline?.length) chip(`${offline.join(", ")} offline`, "warn");
    if (recording !== null && recording !== undefined) chip(`Recording · ${recording} frames`, "error", "rec");
    $("status").replaceChildren(...chips);
    showRecording(recording);
  }
  function showRecording(recording) {
    const on = recording !== null && recording !== undefined;
    $("record").setAttribute("aria-pressed", String(on));
    $("record-label").textContent = on ? `Stop · ${recording}` : "Record";
  }

  // Camera
  function showFrame({ data, mime, recording }) {
    const img = $("camera");
    img.src = `data:image/${mime};base64,${data}`;
    img.hidden = false;
    $("camera-empty").hidden = true;
    $("snapshot").disabled = false;
    lastFrameAt = Date.now();
    showLive();
    showRecording(recording);
  }
  function showLive() {
    const live = lastFrameAt && Date.now() - lastFrameAt < 2000;
    $("live").dataset.tone = live ? "ok" : "muted";
    $("live-text").textContent = live ? "Live" : lastFrameAt ? "No new frames" : "Waiting";
  }
  setInterval(showLive, 1000);

  // Hardware
  function showHardware(report) {
    $("hardware-empty").hidden = !!report;
    $("hardware").hidden = !report;
    if (!report) return;
    $("battery").textContent = report.batteryVolts === undefined ? "–" : `${report.batteryVolts.toFixed(1)} V`;
    $("warnings").hidden = !report.warnings.length;
    $("warnings-text").textContent = report.warnings.join(", ");
    $("no-warnings").hidden = report.warnings.length > 0;
    const rows = Object.entries(report.fields)
      .filter(([key]) => key !== "Battery" && key !== "Warnings")
      .map(([key, value]) => {
        const row = el("tr");
        const th = el("th", "", key);
        th.scope = "row";
        row.append(th, el("td", "", value));
        return row;
      });
    $("fields").replaceChildren(...rows);
  }

  // Plots
  const canvas = $("plot");
  const ctx = canvas.getContext("2d");
  const css = (name) => getComputedStyle($("chart")).getPropertyValue(name).trim();
  const PAD = { left: 48, right: 12, top: 10, bottom: 10 };

  function niceTicks(lo, hi) {
    if (lo === hi) [lo, hi] = [lo - 1, hi + 1];
    const raw = (hi - lo) / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    const ticks = [];
    for (let v = Math.floor(lo / step) * step; v <= hi + step * 1e-9; v += step) ticks.push(Number(v.toPrecision(12)));
    if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + step);
    return ticks;
  }

  /** Geometry shared by drawing and hover: the drawn series, the y range and the sample count. */
  function layout() {
    const names = [...slots.keys()].filter((n) => series[n]?.length);
    const all = names.flatMap((n) => series[n]);
    if (!all.length) return undefined;
    const ticks = niceTicks(Math.min(...all), Math.max(...all));
    const longest = Math.max(...names.map((n) => series[n].length));
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const lo = ticks[0], hi = ticks[ticks.length - 1];
    const x = (i) => PAD.left + (longest > 1 ? (i / (longest - 1)) * (w - PAD.left - PAD.right) : 0);
    const y = (v) => PAD.top + (1 - (v - lo) / (hi - lo)) * (h - PAD.top - PAD.bottom);
    return { names, ticks, longest, w, h, x, y };
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const g = layout();
    if (!g) return;
    const muted = getComputedStyle(document.body).getPropertyValue("--muted").trim();
    const grid = getComputedStyle(document.body).getPropertyValue("--line").trim();
    // Recessive grid and y labels.
    ctx.font = `11px ${getComputedStyle(document.body).fontFamily}`;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 1;
    for (const t of g.ticks) {
      const ty = Math.round(g.y(t)) + 0.5;
      ctx.strokeStyle = grid;
      ctx.beginPath();
      ctx.moveTo(PAD.left, ty);
      ctx.lineTo(w - PAD.right, ty);
      ctx.stroke();
      ctx.fillStyle = muted;
      ctx.fillText(fmt.format(t), PAD.left - 8, ty);
    }
    // 2 px lines, one per series, in palette order.
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const name of g.names) {
      ctx.strokeStyle = css(`--series-${slots.get(name) + 1}`);
      ctx.beginPath();
      series[name].forEach((v, i) => (i ? ctx.lineTo(g.x(i), g.y(v)) : ctx.moveTo(g.x(i), g.y(v))));
      ctx.stroke();
    }
    if (hover !== undefined) drawHover(g);
  }

  /** Crosshair snapped to the nearest sample, with a marker on each series and one tooltip for all of them. */
  function drawHover(g) {
    const i = Math.max(0, Math.min(g.longest - 1, hover));
    const hx = Math.round(g.x(i)) + 0.5;
    ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue("--muted").trim();
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hx, PAD.top);
    ctx.lineTo(hx, g.h - PAD.bottom);
    ctx.stroke();
    const surface = getComputedStyle($("chart")).backgroundColor;
    const rows = [el("span", "sample", `Sample ${i + 1}`)];
    for (const name of g.names) {
      const v = series[name][i];
      if (v === undefined) continue;
      const color = css(`--series-${slots.get(name) + 1}`);
      ctx.beginPath();
      ctx.arc(g.x(i), g.y(v), 4, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = surface && surface !== "rgba(0, 0, 0, 0)" ? surface : getComputedStyle(document.body).backgroundColor;
      ctx.stroke();
      const row = el("div", "tip-row");
      const key = el("span", "key");
      key.style.background = color;
      row.append(key, el("b", "", fmt.format(v)), el("span", "", name));
      rows.push(row);
    }
    const tip = $("tooltip");
    tip.replaceChildren(...rows);
    tip.hidden = false;
    const left = hx + 12 + tip.offsetWidth > g.w ? hx - 12 - tip.offsetWidth : hx + 12;
    tip.style.left = `${left}px`;
  }

  canvas.addEventListener("pointermove", (event) => {
    const g = layout();
    if (!g) return;
    const rect = canvas.getBoundingClientRect();
    const frac = (event.clientX - rect.left - PAD.left) / (g.w - PAD.left - PAD.right);
    hover = Math.round(frac * (g.longest - 1));
    draw();
  });
  canvas.addEventListener("pointerleave", () => {
    hover = undefined;
    $("tooltip").hidden = true;
    draw();
  });
  new ResizeObserver(() => draw()).observe($("chart"));

  function showSeries(next) {
    series = next ?? {};
    const names = Object.keys(series);
    if (!names.length) slots = new Map(); // The log cleared: a new run starts from the first colour.
    for (const name of names) if (!slots.has(name) && slots.size < MAX_SERIES) slots.set(name, slots.size);
    $("plots-empty").hidden = names.length > 0;
    $("plots").hidden = names.length === 0;
    const rows = names.map((name) => {
      const values = series[name];
      const row = el("tr");
      const first = el("td");
      const key = el("span", "key");
      if (slots.has(name)) key.style.background = css(`--series-${slots.get(name) + 1}`);
      first.append(key, el("span", "", name));
      row.append(
        first,
        el("td", "", values.length ? fmt.format(values[values.length - 1]) : "–"),
        el("td", "", values.length ? fmt.format(Math.min(...values)) : "–"),
        el("td", "", values.length ? fmt.format(Math.max(...values)) : "–"),
        el("td", "", String(values.length)),
      );
      return row;
    });
    $("series").replaceChildren(...rows);
    const hidden = names.filter((n) => !slots.has(n));
    $("series-more").hidden = !hidden.length;
    $("series-more").textContent = `Only ${MAX_SERIES} series are drawn; ${hidden.join(", ")} ${hidden.length === 1 ? "is" : "are"} in the table only.`;
    draw();
  }

  window.addEventListener("message", ({ data }) => {
    if (data?.type === "status") showStatus(data);
    else if (data?.type === "telemetry") {
      showHardware(data.hardware);
      showSeries(data.series);
    } else if (data?.type === "frame") showFrame(data);
  });
  vscode.postMessage({ type: "ready" });
})();
