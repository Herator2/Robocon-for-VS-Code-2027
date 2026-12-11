// Renders the SidebarModel posted by the extension (src/ui/sidebar/model.ts) and sends back the user's requests.
/* global acquireVsCodeApi, document, window, setInterval */
(() => {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const saved = vscode.getState() ?? { closed: {} };
  let model;

  // Sections remember whether they are open between reloads of the view.
  for (const details of document.querySelectorAll("details.section")) {
    if (saved.closed[details.id]) details.removeAttribute("open");
    details.addEventListener("toggle", () => {
      saved.closed[details.id] = !(details.open);
      vscode.setState(saved);
    });
  }

  document.addEventListener("click", (event) => {
    const target = event.target.closest("button");
    if (!target || target.disabled) return;
    if (target.id === "refresh-projects") {
      event.preventDefault(); // It sits in the section header: don't toggle the section.
      vscode.postMessage({ type: "refreshProjects" });
    } else if (target.dataset.command) {
      vscode.postMessage({ type: "command", command: target.dataset.command });
    } else if (target.dataset.zone) {
      vscode.postMessage({ type: "zone", zone: target.dataset.zone });
    } else if (target.dataset.mode) {
      vscode.postMessage({ type: "mode", mode: target.dataset.mode });
    }
  });
  const returnAfterPush = $("return-after-push");
  returnAfterPush.addEventListener("change", () => vscode.postMessage({ type: "returnAfterPush", value: returnAfterPush.checked }));
  const saveBeforeRun = $("save-before-run");
  saveBeforeRun.addEventListener("change", () => vscode.postMessage({ type: "saveBeforeRun", value: saveBeforeRun.checked }));

  const clock = (ms) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const el = (tag, className, text = "") => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  /** The timer and the Run header badge tick here, so the extension only posts when something changes. */
  function tick() {
    if (!model) return;
    const { startedAt, limitMs, badge } = model.run;
    const progress = $("progress");
    if (startedAt === undefined) {
      $("timer").textContent = "";
      $("run-badge").textContent = badge;
      progress.hidden = true;
      return;
    }
    const elapsed = Date.now() - startedAt;
    $("timer").textContent = clock(limitMs ? limitMs - elapsed : elapsed);
    $("run-badge").textContent = limitMs ? `${clock(limitMs - elapsed)} left` : `Running ${clock(elapsed)}`;
    progress.hidden = !limitMs;
    if (limitMs) $("progress-bar").style.width = `${Math.min(100, (elapsed / limitMs) * 100)}%`;
  }
  setInterval(tick, 1000);

  function render() {
    const { robot, run, projects } = model;
    $("app").hidden = false;
    $("welcome").hidden = model.configured;
    $("robot-details").hidden = !model.configured;
    $("robot-sections").hidden = !model.configured;
    $("banner").hidden = !robot.banner;
    $("banner-text").textContent = robot.banner ?? "";

    $("robot-name").textContent = robot.name;
    $("robot-detail").textContent = robot.detail;
    $("robot-dot").dataset.tone = robot.tone;
    $("robot-status").textContent = robot.status;
    $("robot-status").dataset.tone = robot.tone;
    $("robot-status-detail").textContent = robot.statusDetail;
    $("chips").replaceChildren(
      ...robot.chips.map((chip) => {
        const node = el("span", "chip");
        const dot = el("span", "dot");
        dot.dataset.tone = chip.tone;
        node.append(dot, chip.label);
        return node;
      }),
    );
    $("disconnect").disabled = !robot.canDisconnect;
    const reattach = $("reattach");
    reattach.disabled = !robot.canReattach;
    reattach.classList.toggle("primary", robot.reattachPrimary);

    for (const button of document.querySelectorAll("[data-zone]")) button.setAttribute("aria-pressed", String(button.getAttribute("data-zone") === run.zone));
    for (const button of document.querySelectorAll("[data-mode]")) button.setAttribute("aria-pressed", String(button.getAttribute("data-mode") === run.mode));
    for (const step of $("steps").children) {
      const index = Number(step.getAttribute("data-step"));
      step.className = index === run.step ? (run.live ? "current" : "current stale") : index < run.step ? "done" : "";
    }
    $("caption").textContent = run.caption;
    $("run-label").textContent = run.runLabel;
    $("run-file").hidden = !run.runFileLabel;
    $("run-file-label").textContent = run.runFileLabel ?? "";
    $("stop").disabled = !run.canStop;
    $("return-row").hidden = !run.showReturnAfterPush;
    returnAfterPush.checked = run.returnAfterPush;
    saveBeforeRun.checked = run.saveBeforeRun;

    $("log").replaceChildren(
      ...(model.log.length ? model.log : ["No output yet."]).map((line) =>
        el("span", line.startsWith("@@plot") ? "plot" : /Traceback|Error\b/.test(line) ? "error" : model.log.length ? "" : "muted", line),
      ),
    );

    $("projects-summary").textContent = projects.summary;
    $("files-empty").textContent = projects.files.length ? "" : projects.empty;
    $("files").replaceChildren(
      ...projects.files.map((file) => {
        const row = el("div", "file");
        const icon = $("file-icon").content.cloneNode(true);
        const mark = el("span", "mark", file.mark);
        mark.dataset.tone = file.tone;
        row.append(icon, el("span", "label strong", file.name), el("span", "detail grow", file.note), mark);
        return row;
      }),
    );
    for (const note of document.querySelectorAll("[data-link-note]")) note.textContent = model.robotLinkNote;
    tick();
  }

  window.addEventListener("message", ({ data }) => {
    if (data?.type !== "model") return;
    model = data.model;
    render();
  });
  vscode.postMessage({ type: "ready" });
})();
