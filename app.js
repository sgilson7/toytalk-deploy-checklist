// The deploy checklist: one step at a time, Yes or No, notes, progress kept in this
// browser (localStorage). Reads window.SERVERS, STEPS, LATER from steps.js.
"use strict";
(function () {
  const KEY = "toytalk-deploy-checklist-v1";
  const TOOLS_URL = new URL("tools", location.href).href.replace(/\/$/, "");
  const FIELDS = ["TAG", "UNITY", "REPO", "HEAD", "JOB", "NODE"];
  const DEFAULTS = { TAG: "", UNITY: "", REPO: "~/Documents/ToyTalk/toytalk", HEAD: "", JOB: "", NODE: "" };
  const WHERE = { mac: "Mac", server: "Server" };

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; }
  }
  let st = load() || { srv: "dev", fields: { ...DEFAULTS }, runs: { dev: {}, prod: {} }, cur: { dev: 0, prod: 0 }, started: new Date().toISOString() };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* private mode */ } };
  const run = () => st.runs[st.srv];
  const rec = (id) => (run()[id] = run()[id] || { status: "", notes: "", at: "" });

  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v);
    }
    kids.flat().forEach((c) => c != null && n.append(c));
    return n;
  };

  // {{NAME}} with NAME in capitals is ours; Docker's own {{.Names}} templates are left alone.
  function values() {
    const s = window.SERVERS[st.srv];
    return { ...s, ...Object.fromEntries(FIELDS.map((f) => [f, st.fields[f]])), TOOLS_URL };
  }
  function fill(text) {
    const v = values();
    return text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (v[k] ? v[k] : `<${k.toLowerCase()}?>`));
  }
  function missing(text) {
    const v = values();
    return [...new Set([...text.matchAll(/\{\{([A-Z_]+)\}\}/g)].map((m) => m[1]).filter((k) => !v[k]))];
  }

  function codeBlock(b) {
    const text = fill(b.cmd);
    const btn = el("button", { type: "button", class: "copy", text: "Copy" });
    btn.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(text); btn.textContent = "Copied"; }
      catch (e) { const r = document.createRange(); r.selectNodeContents(pre); getSelection().removeAllRanges(); getSelection().addRange(r); btn.textContent = "Selected: Cmd-C"; }
      setTimeout(() => (btn.textContent = "Copy"), 1600);
    });
    const pre = el("pre", {}, el("code", { text }));
    const gaps = missing(b.cmd);
    return el("div", { class: `block ${b.where}` },
      el("div", { class: "block-head" }, el("span", { class: `where ${b.where}`, text: WHERE[b.where] }), b.label ? el("span", { class: "label", text: fill(b.label) }) : null, btn),
      pre,
      gaps.length ? el("p", { class: "gap", text: `Fill in ${gaps.map((g) => g.toLowerCase()).join(", ")} at the top first.` }) : null);
  }

  function renderList() {
    const ol = document.getElementById("steplist");
    ol.replaceChildren(...window.STEPS.map((s, k) => {
      const r = run()[s.id] || {};
      const a = el("button", { type: "button", class: `li ${r.status || ""} ${k === st.cur[st.srv] ? "cur" : ""}` },
        el("span", { class: "n", text: String(k) }), el("span", { class: "t", text: s.title }),
        el("span", { class: "mark", "aria-hidden": "true", text: r.status === "done" ? "✓" : r.status === "failed" ? "✗" : "" }));
      a.setAttribute("aria-label", `Step ${k}, ${s.title}${r.status ? ", " + r.status : ""}`);
      a.addEventListener("click", () => go(k));
      return el("li", {}, a);
    }));
    const done = window.STEPS.filter((s) => (run()[s.id] || {}).status === "done").length;
    document.getElementById("bar-fill").style.width = `${(100 * done) / window.STEPS.length}%`;
    document.getElementById("progress-text").textContent = `${window.SERVERS[st.srv].SITE}: ${done} of ${window.STEPS.length} steps done`;
  }

  function renderStep() {
    const k = st.cur[st.srv];
    const s = window.STEPS[k];
    const r = rec(s.id);
    const main = document.getElementById("step");
    const notes = el("textarea", { id: "notes", rows: "4", placeholder: "Notes: what you saw, times, job numbers, anything odd" });
    notes.value = r.notes;
    notes.addEventListener("input", () => { r.notes = notes.value; save(); });

    const yes = el("button", { type: "button", class: "big yes", text: "Yes, done" });
    const no = el("button", { type: "button", class: "big no", text: "No, it failed" });
    yes.addEventListener("click", () => { r.status = "done"; r.at = new Date().toISOString(); save(); go(Math.min(k + 1, window.STEPS.length - 1), true); });
    no.addEventListener("click", () => { r.status = "failed"; r.at = new Date().toISOString(); save(); renderAll(); document.getElementById("ifnot").focus(); });

    main.replaceChildren(...[
      el("p", { class: "kicker", text: `Step ${k} of ${window.STEPS.length - 1} · ${window.SERVERS[st.srv].SITE}` }),
      el("h2", { text: s.title }),
      el("p", { class: "why", text: fill(s.why) }),
      s.list ? el("ol", { class: "todo" }, s.list.map((t) => el("li", { text: fill(t) }))) : null,
      ...(s.blocks || []).map(codeBlock),
      el("div", { class: "expect" }, el("h3", { text: "What you should see" }), el("ul", {}, s.expect.map((t) => el("li", { text: fill(t) })))),
      el("div", { class: `ifnot ${r.status === "failed" ? "open" : ""}`, id: "ifnot", tabindex: "-1" },
        el("h3", { text: r.status === "failed" ? "It failed: what to do" : "If it doesn't" }), el("p", { text: fill(s.ifnot) })),
      el("div", { class: "answer" }, yes, no),
      r.status ? el("p", { class: `status ${r.status}`, text: r.status === "done" ? `Marked done at ${new Date(r.at).toLocaleTimeString()}.` : `Marked failed at ${new Date(r.at).toLocaleTimeString()}. Fix it, then press Yes, done.` }) : null,
      el("label", { class: "notes-label", for: "notes", text: "Your notes for this step" }), notes,
      el("div", { class: "nav" },
        k > 0 ? el("button", { type: "button", class: "small", id: "prev", text: "‹ Previous step" }) : el("span"),
        k < window.STEPS.length - 1 ? el("button", { type: "button", class: "small", id: "next", text: "Skip to next ›" }) : el("span")),
    ].filter((x) => x != null));
    const p = document.getElementById("prev"); if (p) p.addEventListener("click", () => go(k - 1, true));
    const n = document.getElementById("next"); if (n) n.addEventListener("click", () => go(k + 1, true));
  }

  function renderLater() {
    const box = document.getElementById("later");
    box.replaceChildren(...window.LATER.map((l) => el("details", {},
      el("summary", { text: l.title }), el("p", { text: fill(l.text) }), ...l.blocks.map(codeBlock), el("p", { class: "note", text: fill(l.note) }))));
  }

  function renderAll() {
    document.querySelectorAll(".srv").forEach((b) => { const on = b.dataset.srv === st.srv; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
    FIELDS.forEach((f) => { const i = document.getElementById("f-" + f); if (document.activeElement !== i) i.value = st.fields[f] || ""; });
    renderList(); renderStep(); renderLater();
  }

  function go(k, focus) {
    st.cur[st.srv] = Math.max(0, Math.min(window.STEPS.length - 1, k)); save(); renderAll();
    if (focus) { window.scrollTo({ top: document.querySelector(".layout").offsetTop - 8 }); document.getElementById("step").focus({ preventScroll: true }); }
  }

  document.querySelectorAll(".srv").forEach((b) => b.addEventListener("click", () => { st.srv = b.dataset.srv; save(); renderAll(); }));
  FIELDS.forEach((f) => document.getElementById("f-" + f).addEventListener("input", (e) => { st.fields[f] = e.target.value.trim(); save(); renderList(); renderStep(); renderLater(); }));

  document.getElementById("copy-notes").addEventListener("click", async (e) => {
    const lines = [`ToyTalk deploy notes, ${st.fields.TAG || "release ?"}`, ""];
    for (const srv of ["dev", "prod"]) {
      const r = st.runs[srv];
      if (!Object.keys(r).length) continue;
      lines.push(`== ${window.SERVERS[srv].SITE}`);
      window.STEPS.forEach((s, k) => {
        const x = r[s.id]; if (!x || (!x.status && !x.notes)) return;
        lines.push(`${k}. ${s.title}: ${x.status || "not marked"}${x.at ? " at " + new Date(x.at).toLocaleString() : ""}`);
        if (x.notes) lines.push("   " + x.notes.replace(/\n/g, "\n   "));
      });
      lines.push("");
    }
    try { await navigator.clipboard.writeText(lines.join("\n")); e.target.textContent = "Copied"; } catch (err) { e.target.textContent = "Couldn't copy"; }
    setTimeout(() => (e.target.textContent = "Copy my notes"), 1600);
  });
  document.getElementById("reset").addEventListener("click", () => {
    if (!confirm("Start a new run? This clears every step's Yes or No and notes, on both servers. Copy your notes first if you need them.")) return;
    st = { srv: "dev", fields: { ...DEFAULTS, UNITY: st.fields.UNITY, REPO: st.fields.REPO }, runs: { dev: {}, prod: {} }, cur: { dev: 0, prod: 0 }, started: new Date().toISOString() };
    save(); renderAll();
  });

  renderAll();
})();
