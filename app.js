/* Tote-Kit Dispatch Trace — V1 kit overview, V2 kit progress + station context, V3 tote journeys (d3 v7). Data: window.DATA from data.js.
   The interface shows where each kit's time went; it does not label causes. */
(() => {
  const D = window.DATA;
  const theme = new URLSearchParams(location.search).get("theme"); // ?theme=light | dark (default: follow the OS)
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;

  const KINDS = ["first", "refetch", "transfer"];
  const KIND_NAME = { first: "First fetch", refetch: "Re-fetch", transfer: "Transfer" };
  const KIND_DESC = { first: "out of storage for the first time", refetch: "out of storage again", transfer: "straight from another station" };
  // picker time parts, in the order they are stacked
  const PARTS = ["own", "other", "idle"];
  const PART_NAME = {
    own: "Picking this kit", other: "Picking other kits",
    idle: "Picker idle (no picking at the station)",
  };
  const PART_COLOR = { own: "var(--own)", other: "var(--otherk)", idle: "var(--idle)" };
  // picking is drawn in the colour of the station it happened at: full = this kit (or busy), tint = other kits, none = idle
  const pickFill = (part, s) => (part === "own" ? `var(--s${s + 1})`
    : part === "other" ? `color-mix(in srgb, var(--s${s + 1}) 40%, var(--surface))` : "none");
  const color = (k) => `var(--${k})`;
  const POLICY_EN = { "조절 운반": "paced dispatching rule", "즉시 운반": "immediate dispatching rule", "납기순": "earliest-due rule" };

  // ---------- helpers ----------
  // clock time of day: production starts at 08:00, kitting starts `lead` minutes before (simulation t = 0)
  const PROD_START = 8 * 3600;
  const hm = (s) => {
    const m = Math.round((s + PROD_START - D.run.lead * 60) / 60), a = ((m % 1440) + 1440) % 1440;
    return `${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
  };
  const mins = (s) => `${(s / 60).toFixed(1)} min`;
  const st = (i) => `S${i + 1}`;
  const kitName = (id) => `K${id}`;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  // ---------- derived data ----------
  const staysByTote = d3.group(D.stays, (s) => s.tote);
  // return trips: (tote, pick-up time at the station) → drop time at storage
  const returnDrop = new Map((D.amr || []).filter((r) => r[7] === "return").map((r) => [`${r[4]}|${r[2]}`, r[3]]));
  for (const arr of staysByTote.values()) arr.sort((a, b) => a.t_req - b.t_req);
  const staysByKit = new Map();
  for (const s of D.stays) {
    for (const k of new Set(s.picks.map((p) => p[0]))) {
      if (!staysByKit.has(k)) staysByKit.set(k, []);
      staysByKit.get(k).push(s);
    }
  }
  // one picker per station: its pick operations in time order (one operation can serve several kits)
  const opsByStation = new Map();
  for (const s of D.stays) {
    const byTime = new Map();
    for (const p of s.picks) {
      const key = `${p[1]}|${p[2]}`;
      if (!byTime.has(key)) byTime.set(key, { t0: p[1], t1: p[2], kits: new Set(), stay: s });
      byTime.get(key).kits.add(p[0]);
    }
    for (const op of byTime.values()) {
      if (!opsByStation.has(s.st)) opsByStation.set(s.st, []);
      opsByStation.get(s.st).push(op);
    }
  }
  for (const ops of opsByStation.values()) ops.sort((a, b) => a.t0 - b.t0);

  // Picker time at station `stn` in [from, to], seen from kit `kitId`:
  // picking this kit / picking other kits / idle until a tote arrived (typed by how that tote reached the station).
  function pickerSegments(stn, kitId, from, to) {
    const out = [];
    let cur = from;
    for (const op of opsByStation.get(stn) || []) {
      if (op.t1 <= from) continue;
      if (op.t0 >= to) break;
      if (op.t0 > cur) out.push({ t0: cur, t1: op.t0, part: "idle", stay: op.stay });
      out.push({ t0: Math.max(from, op.t0), t1: Math.min(to, op.t1), part: op.kits.has(kitId) ? "own" : "other", kits: op.kits, stay: op.stay });
      cur = Math.max(cur, op.t1);
    }
    return out;
  }

  const kits = D.kits.map((k, i) => {
    const used = staysByKit.get(k.id) || [];
    const comp = { first: 0, refetch: 0, transfer: 0 };
    for (const s of used) comp[s.how] += 1;
    const total = used.length || 1;
    const parts = Object.fromEntries(PARTS.map((p) => [p, 0]));
    for (const seg of pickerSegments(k.st, k.id, k.t_open, k.t_done)) parts[seg.part] += seg.t1 - seg.t0;
    return {
      ...k, plan: i, build: k.t_done - k.t_open, window: k.due - k.t_open, comp, total: used.length, parts,
      wait: parts.idle,
      share: { first: comp.first / total, refetch: comp.refetch / total, transfer: comp.transfer / total },
    };
  });
  const kitById = new Map(kits.map((k) => [k.id, k]));
  // production period of a kit's slot on the same clock: production starts `lead` after kitting starts
  const slotStarts = [...new Set(kits.map((k) => k.slot))].sort((a, b) => a - b);
  const slotLen = d3.min(d3.pairs(slotStarts), ([a, b]) => b - a) || 3600;
  const prodStart = (slot) => D.run.lead * 60 + slot;
  // time axis on the clock, so ticks land on whole minutes (09:00, 09:10, ...)
  const clockAxis = (x) => {
    const off = PROD_START - D.run.lead * 60;
    const xt = d3.scaleUtc().domain(x.domain().map((v) => new Date((v + off) * 1000))).range(x.range());
    return d3.axisBottom(xt).ticks(6).tickFormat(d3.utcFormat("%H:%M"));
  };
  const prodText = (slot) => `${hm(prodStart(slot))}–${hm(prodStart(slot) + slotLen)}`;

  // kit slot lanes per station (a kit holds a slot from assignment to completion)
  const laneOf = new Map();
  for (let s = 0; s < D.n_stations; s++) {
    const lanes = Array(D.slots).fill(-Infinity);
    for (const k of kits.filter((x) => x.st === s).sort((a, b) => a.t_assign - b.t_assign)) {
      let i = lanes.findIndex((end) => end <= k.t_assign + 1e-6);
      if (i < 0) i = lanes.indexOf(Math.min(...lanes));
      lanes[i] = k.t_done;
      laneOf.set(k.id, i);
    }
  }

  // ---------- state ----------
  const firstDue = d3.min(kits, (k) => k.due);
  const lateKits = kits.filter((k) => k.late > 0);
  const midLate = lateKits.filter((k) => k.due > firstDue);
  const state = {
    lateOnly: false,
    selected: (d3.greatest(midLate, (k) => k.late) || d3.greatest(lateKits, (k) => k.late) || kits[0]).id,
    v1zoom: null,   // [t0, t1] shown in V1's station/AMR rows, null = whole shift (set by brushing the strip below)
  };

  // ---------- tooltip ----------
  const tip = document.getElementById("tooltip");
  function showTip(event, head, rows) {
    tip.replaceChildren();
    if (head) tip.append(el("div", "t-head", head));
    for (const r of rows) {
      if (r.section) { tip.append(el("div", "t-sec", r.section)); continue; }
      if (r.note) { tip.append(el("div", `t-note ${r.cls || ""}`, r.note)); continue; }
      const row = el("div", "t-row");
      const left = el("span");
      if (r.key) {
        const key = el("i", "t-key");
        key.style.background = r.key;
        left.append(key);
      }
      left.append(document.createTextNode(r.label));
      row.append(left, el("b", null, r.value));
      tip.append(row);
    }
    tip.hidden = false;
    moveTip(event);
  }
  function moveTip(event) {
    const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
    let x = event.clientX + pad, y = event.clientY + pad;
    if (x + w > window.innerWidth - 8) x = event.clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = event.clientY - h - pad;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
  }
  const hideTip = () => { tip.hidden = true; };

  // ---------- header ----------
  function renderHeader() {
    const r = D.run, m = D.metrics;
    document.getElementById("run-desc").textContent =
      `One simulated shift · ${POLICY_EN[r.policy] || r.policy} · condition "${r.cond}", seed ${r.seed}, kitting lead ${r.lead} min · ${D.n_stations} stations × ${D.slots} kit slots, one picker each, ${D.n_amrs} AMRs`;
    const counts = d3.rollup(D.stays, (v) => v.length, (s) => s.how);
    const tiles = [
      { v: kits.length, k: "kits" },
      { v: `${m.late_kits}`, k: `late kits (${m.total_tardiness_min.toFixed(1)} min total)`, late: m.late_kits > 0 },
      { v: D.stays.length.toLocaleString(), k: `tote visits: ${counts.get("first") || 0} first · ${counts.get("refetch") || 0} re-fetch · ${counts.get("transfer") || 0} transfer` },
      { v: hm(D.end), k: "last kit done" },
    ];
    const box = document.getElementById("tiles");
    box.replaceChildren();
    for (const t of tiles) {
      const d = el("div", "tile");
      d.append(el("div", `v${t.late ? " late" : ""}`, String(t.v)), el("div", "k", t.k));
      box.append(d);
    }
  }

  // V1 kit bar: one time axis shared by all kits, measured from each kit's own due (0 = due).
  // Left end = kit opened, right end = kit done. Kits opened earlier than DUE_LO are cut at the left edge.
  const DUE_LO = -120 * 60, DUE_HI = 15 * 60;
  function drawDueBar(node, k, W, H) {
    const x = d3.scaleLinear([DUE_LO, DUE_HI], [2, W - 2]).clamp(true);
    const a = k.t_open - k.due, b = k.t_done - k.due, bh = Math.min(10, H - 8), by = (H - bh) / 2;
    for (let m = -1800; m > DUE_LO; m -= 1800) {
      node.append("line").attr("class", "gridline").attr("x1", x(m)).attr("x2", x(m)).attr("y1", 2).attr("y2", H - 2);
    }
    if (b <= DUE_LO) {
      // the whole bar lies left of the axis (done more than 2 h before due): a double chevron, no bar
      const x0 = x(DUE_LO) + 1, y0 = by + bh / 2, d = bh / 2 - 1;
      node.append("path").attr("class", "tout")
        .attr("d", `M${x0 + 4},${y0 - d}L${x0},${y0}L${x0 + 4},${y0 + d}M${x0 + 9},${y0 - d}L${x0 + 5},${y0}L${x0 + 9},${y0 + d}`);
      node.append("line").attr("class", "tdue").attr("x1", x(0)).attr("x2", x(0)).attr("y1", 2).attr("y2", H - 2);
      return;
    }
    if (Math.min(b, 0) > a) {
      node.append("rect").attr("class", "tbar").attr("x", x(a)).attr("y", by)
        .attr("width", Math.max(1, x(Math.min(b, 0)) - x(a))).attr("height", bh);
    }
    if (a < DUE_LO) {
      node.append("path").attr("class", "tcut").attr("d", `M${x(a) + 5},${by + 1}L${x(a) + 2},${by + bh / 2}L${x(a) + 5},${by + bh - 1}`);
    }
    if (b > 0) {
      node.append("rect").attr("class", "tbar-over").attr("x", x(0)).attr("y", by)
        .attr("width", Math.max(1.5, x(b) - x(0))).attr("height", bh);
    }
    node.append("line").attr("class", "tdue").attr("x1", x(0)).attr("x2", x(0)).attr("y1", 2).attr("y2", H - 2);
  }
  // station chip: filled with the station's colour, station name inside (x, y = top-left corner)
  const CHIP_W = 20, CHIP_H = 13;
  function stChip(parent, x, y, s, strong) {
    const c = parent.append("g").attr("class", `st-chip${strong ? " this" : ""}`).attr("transform", `translate(${x},${y})`);
    c.append("rect").attr("width", CHIP_W).attr("height", CHIP_H).attr("rx", 3).attr("fill", `var(--s${s + 1})`);
    c.append("text").attr("x", CHIP_W / 2).attr("y", CHIP_H - 3).attr("text-anchor", "middle").text(st(s));
    return c;
  }
  // legend icon: a small kit cell with one example bar (spare or late)
  const ICON_KIT = {
    early: { t_open: -80 * 60, t_done: -25 * 60 }, late: { t_open: -45 * 60, t_done: 8 * 60 },
    cut: { t_open: -150 * 60, t_done: -20 * 60 }, out: { t_open: -200 * 60, t_done: -130 * 60 },
  };
  function dueIcon(kind) {
    const ns = "http://www.w3.org/2000/svg", W = 40, H = 14, svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", W); svg.setAttribute("height", H); svg.setAttribute("class", "due-icon");
    const fake = { ...ICON_KIT[kind], due: 0 };
    drawDueBar(d3.select(svg), fake, W, H);
    return svg;
  }

  function legend(id, items) {
    const box = document.getElementById(id);
    box.replaceChildren();
    for (const it of items) {
      if (it.grp) { box.append(el("span", "grp", it.grp)); continue; }
      const s = el("span");
      if (it.icon) { s.append(it.icon(), document.createTextNode(it.label)); box.append(s); continue; }
      const i = el("i", it.cls || "");
      i.style.background = it.color;
      s.append(i, document.createTextNode(it.label));
      box.append(s);
    }
  }

  // ---------- V1: kit squares ----------
  // rows = production lines, columns = production slots (the plan grid)
  const lineNo = (l) => +(String(l).match(/\d+/) || [0])[0];
  const peersOf = (k) => kits.filter((x) => x.id !== k.id && x.st === k.st && x.t_open < k.t_done && k.t_open < x.t_done);

  function layoutKits() {
    const lines = [...new Set(kits.map((k) => k.line))].sort((a, b) => lineNo(a) - lineNo(b));
    const slots = [...new Set(kits.map((k) => k.slot))].sort((a, b) => a - b);
    const rows = lines.map((l) => ({ label: `Line ${lineNo(l)}`, kits: kits.filter((k) => k.line === l).sort((a, b) => a.slot - b.slot) }));
    const headers = slots.map((t, i) => ({ n: i + 1, prod: prodText(t) }));
    return { rows, cols: slots.length, headers, colOf: (k) => slots.indexOf(k.slot) };
  }

  function renderOverview() {
    const host = document.getElementById("overview");
    host.replaceChildren();
    const W = host.clientWidth;
    const L = layoutKits();
    const labelW = 52, colGap = 10;
    const cell = Math.min(150, Math.floor((W - labelW) / L.cols));
    const S = Math.max(40, Math.min(cell - colGap, 140));   // cell width
    const H = 24;                                          // cell height (one bar)
    const topH = 18;
    const headH = 6, textH = 22;
    const rowH = headH + H + textH;
    const svg = d3.select(host).append("svg").attr("width", W).attr("height", topH + rowH * L.rows.length)
      .attr("role", "img").attr("aria-label", "Kits on the production plan: lines by slots");

    // column head = the production period of that slot on the line
    svg.append("g").selectAll("text").data(L.headers).join("text").attr("class", "col-head")
      .attr("x", (h, i) => labelW + i * cell).attr("y", 12).text((h) => (cell < 80 ? h.prod.split("–")[0] : h.prod));
    const rows = svg.selectAll("g.strow").data(L.rows).join("g").attr("class", "strow")
      .attr("transform", (r, i) => `translate(0,${topH + i * rowH})`);
    rows.append("text").attr("class", "st-label").attr("x", 0).attr("y", headH + H / 2 + 4).text((r) => r.label);

    const sel = kitById.get(state.selected);
    const peers = new Set(peersOf(sel).map((x) => x.id));
    const g = rows.selectAll("g.kit").data((r) => r.kits).join("g")
      .attr("class", (k) => `kit${k.id === state.selected ? " sel" : ""}${peers.has(k.id) ? " peer" : ""}${k.late > 0 ? " late-b" : ""}${state.lateOnly && !(k.late > 0) ? " dim" : ""}`)
      .attr("transform", (k, i) => `translate(${labelW + L.colOf(k, i) * cell},${headH})`)
      .attr("tabindex", 0)
      .on("click", (e, k) => select(k.id))
      .on("keydown", (e, k) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(k.id); } })
      .on("pointerenter", (e, k) => kitTip(e, k))
      .on("pointermove", moveTip)
      .on("pointerleave", hideTip);

    g.append("rect").attr("class", "ring").attr("x", -4).attr("y", -4).attr("width", S + 8).attr("height", H + 8).attr("rx", 5);
    g.append("rect").attr("class", "frame").attr("width", S).attr("height", H).attr("rx", 3);

    g.each(function (k) {
      const node = d3.select(this);
      drawDueBar(node, k, S, H);
    });

    const ty = H + 17;   // clear of the selection ring (ring bottom = H + 4)
    g.append("text").attr("class", "kit-label").attr("x", 0).attr("y", ty).text((k) => kitName(k.id))
      .each(function (k) {
        // the station the kit was built at, as a coloured chip next to the kit name
        stChip(d3.select(this.parentNode), this.getComputedTextLength() + 5, ty - 10, k.st);
      });
  }

  function kitTip(e, k) {
    const diff = Math.abs(k.due - k.t_done) / 60, d = diff < 1 ? "<1" : Math.round(diff);
    const rows = [
      { label: "Production", value: `${modelName.get(k.product)} × ${k.units}` },
      { label: "Kit", value: kitName(k.id) },
      { label: "Due", value: hm(k.due) },
      { label: "Opened → done", value: `${hm(k.t_open)} → ${hm(k.t_done)} (${Math.round(k.build / 60)} min)` },
      { note: k.t_done > k.due ? `${d} min late` : `${d} min early`, cls: k.t_done > k.due ? "late" : "" },
    ];
    showTip(e, null, rows);
  }
  // product codes from the generator mean nothing to a reader: name the models A, B, C … in production order
  const modelName = new Map();
  for (const k of [...kits].sort((a, b) => a.slot - b.slot || lineNo(a.line) - lineNo(b.line))) {
    if (!modelName.has(k.product)) modelName.set(k.product, `Model ${String.fromCharCode(65 + modelName.size)}`);
  }

  // ---------- V2 + V3: selected kit ----------
  const M = { l: 52, r: 14 };

  // taken spots of a station over the whole run: [time, taken, on the way] from that time on
  function spotSteps(s) {
    const ev = [];
    for (const r of D.stays) if (r.st === s) ev.push([r.t_req, 1, 1], [r.t_arr, 0, -1], [r.t_leave, -1, 0]);
    ev.sort((a, b) => a[0] - b[0]);
    const out = [[0, 0, 0]];
    let n = 0, w = 0;
    for (const [t, dn, dw] of ev) {
      n += dn; w += dw;
      if (out[out.length - 1][0] === t) out[out.length - 1] = [t, n, w]; else out.push([t, n, w]);
    }
    return out;
  }

  function renderDetail() {
    const k = kitById.get(state.selected);
    const used = (staysByKit.get(k.id) || []).slice().sort((a, b) => a.t_arr - b.t_arr);
    document.getElementById("v2-title").textContent =
      `${kitName(k.id)} at ${st(k.st)} — ${k.late > 0 ? `${mins(k.late)} late` : `on time (${mins(k.due - k.t_done)} spare)`}`;

    const stationKits = kits.filter((x) => x.st === k.st);
    const t0 = Math.min(k.t_assign, k.t_open, d3.min(used, (s) => s.t_req) ?? k.t_open) - 600;
    const t1 = Math.max(k.t_done, k.due) + 300;
    const pHost = document.getElementById("progress"), jHost = document.getElementById("journeys"), sHost = document.getElementById("spots");
    pHost.replaceChildren(); jHost.replaceChildren(); sHost.replaceChildren();
    const W = pHost.clientWidth;
    const x0 = d3.scaleLinear().domain([t0, t1]).range([M.l, W - M.r]);
    const redraws = [];

    legend("legend-v2", [
      { label: "Picked", color: "var(--ink)", cls: "line" },
      { label: "Even pace", color: "var(--muted)", cls: "line" },
      { label: "Kit in slot (open → done)", color: "var(--other)" },
      { label: "Picking this kit", color: pickFill("own", k.st) },
      { label: "Picking other kits", color: pickFill("other", k.st) },
      { label: "Picker idle", color: "var(--surface)", cls: "hollow" },
      { label: "One pick for this kit and the other slot's kit", color: "var(--ink)", cls: "both" },
    ]);
    const sCol = `var(--s${k.st + 1})`, sLight = `color-mix(in srgb, var(--s${k.st + 1}) 30%, var(--surface))`;
    legend("legend-spots", [
      { grp: `${st(k.st)} tote spots` },
      { label: "Spots taken (tote there or on its way)", color: sLight },
      { label: `All ${D.spots} taken`, color: sCol },
    ]);
    // ----- V2: progress (top) + station slots + picker lane -----
    // V2 is sized so its card is as tall as V3's (V3 = one row per tote, scrolls past 62% of the window)
    const nTotes = new Set(used.map((s) => s.tote)).size;
    // under V3: how many tote spots of this kit's station were taken (step chart)
    const nSp = D.spots, spT = 8, spPlot = 40, spB = 22;
    const SPH = spT + spPlot + spB;
    const v3Visible = Math.min(4 + nTotes * 15 + 24, 0.62 * window.innerHeight) + SPH + document.getElementById("legend-spots").offsetHeight + 10;
    const headDiff = document.querySelector("#v3 .card-head").offsetHeight - document.querySelector("#v2 .card-head").offsetHeight;
    const pt = 18, LANE = 16, laneGap = 10, v2Fixed = 118;
    const plotH = Math.max(130, Math.round(v3Visible + headDiff - v2Fixed));
    // slot lanes are split in two halves: kit name on the outer half, its picks on the inner half,
    // so the picks of the two slots sit next to each other in the middle
    const SL = 22, HALF = SL / 2;
    const pickHalfY = (lane) => (lane === 0 ? HALF : 1);          // y of the pick half inside a lane
    const slotY = pt + plotH + laneGap, pickY = slotY + D.slots * SL + 6;
    const PH = pickY + LANE + 24;
    const svgP = d3.select(pHost).append("svg").attr("width", W).attr("height", PH)
      .attr("role", "img").attr("aria-label", `Progress of kit ${k.id} with its station's slots and picker`);
    const y = d3.scaleLinear().domain([0, 1]).range([pt + plotH, pt]);
    svgP.append("clipPath").attr("id", "clip-p").append("rect").attr("x", M.l).attr("y", 0).attr("width", W - M.l - M.r).attr("height", PH);
    svgP.append("g").attr("class", "axis").attr("transform", `translate(${M.l},0)`)
      .call(d3.axisLeft(y).ticks(4).tickFormat(d3.format(".0%")).tickSize(-(W - M.l - M.r)))
      .call((a) => a.select(".domain").remove())
      .call((a) => a.selectAll(".tick line").attr("class", "gridline"));
    const xAxisP = svgP.append("g").attr("class", "axis").attr("transform", `translate(0,${PH - 22})`);
    const plot = svgP.append("g").attr("clip-path", "url(#clip-p)");

    // lane labels
    for (let i = 0; i < D.slots; i++) {
      svgP.append("text").attr("x", M.l - 6).attr("y", slotY + i * SL + HALF + 4).attr("text-anchor", "end").text(`${st(k.st)} slot ${i + 1}`);
    }
    svgP.append("text").attr("x", M.l - 6).attr("y", pickY + LANE - 4).attr("text-anchor", "end").text("Picker");

    const final = k.progress.length ? k.progress[k.progress.length - 1][1] : 1;
    const pts = [[k.t_open, 0], ...k.progress.map(([t, c]) => [t, c / final])];
    const band = k.late > 0 ? plot.append("rect").attr("class", "late-band").attr("y", pt).attr("height", pickY + LANE - pt) : null;
    const pace = plot.append("line").attr("class", "pace");
    const stepPath = plot.append("path").attr("class", "step");
    const dueLine = plot.append("line").attr("class", "due-line").attr("y1", pt - 4).attr("y2", pickY + LANE);
    const openLine = plot.append("line").attr("class", "open-line").attr("y1", pt).attr("y2", pickY + LANE);
    const dueText = svgP.append("text").attr("class", "anno").attr("y", pt - 6).attr("text-anchor", "middle").text(`due ${hm(k.due)}`);
    const openText = svgP.append("text").attr("class", "anno").attr("y", pt + plotH - 6).text(`opened ${hm(k.t_open)}`);
    const lateText = k.late > 0 ? svgP.append("text").attr("class", "anno late").attr("y", pt + 12).text(`+${mins(k.late)}`) : null;
    const line = d3.line().curve(d3.curveStepAfter);

    // slot lanes: kits of this station (thin = assigned, waiting to open; block = open → done)
    const slotKits = stationKits.filter((x) => x.t_done >= t0 - 3600 && x.t_assign <= t1 + 3600);
    const slotG = plot.selectAll("g.slot").data(slotKits).join("g").attr("class", "slot")
      .attr("transform", (x) => `translate(0,${slotY + laneOf.get(x.id) * SL})`)
      .on("pointerenter", (e, x) => kitTip(e, x)).on("pointermove", moveTip).on("pointerleave", hideTip)
      .on("click", (e, x) => select(x.id));
    const slotWait = slotG.append("line").attr("class", "slot-wait").attr("y1", HALF).attr("y2", HALF);
    const slotBar = slotG.append("rect").attr("y", 1).attr("height", SL - 2).attr("rx", 2)
      .attr("class", (x) => (x.id === k.id ? "slot-bar this" : "slot-bar"));
    // when each kit was actually picked: one block per pick on that kit's lane (dark = selected kit);
    // a pick that served both slot kits at once is joined across the two lanes
    const slotIds = new Set(slotKits.map((x) => x.id));
    const ops = (opsByStation.get(k.st) || []).filter((op) => op.t1 >= t0 - 3600 && op.t0 <= t1 + 3600);
    const pickSegs = ops.flatMap((op) => [...op.kits].filter((id) => slotIds.has(id)).map((id) => ({ ...op, kit: id })));
    const bothOps = ops.filter((op) => op.kits.has(k.id) && [...op.kits].filter((id) => slotIds.has(id)).length > 1);
    const slotPicks = slotG.selectAll("rect.slot-pick").data((x) => pickSegs.filter((s) => s.kit === x.id)).join("rect")
      .attr("class", "slot-pick").style("fill", (s) => pickFill(s.kit === k.id ? "own" : "other", k.st))
      .attr("y", (s) => pickHalfY(laneOf.get(s.kit))).attr("height", HALF - 1);
    const bothLinks = plot.append("g").selectAll("rect").data(bothOps).join("rect").attr("class", "slot-both this")
      .attr("y", slotY + HALF - 0.5).attr("height", SL);
    const slotLabel = slotG.append("text").attr("class", (x) => (x.id === k.id ? "slot-label this" : "slot-label"))
      .attr("y", (x) => (laneOf.get(x.id) === 0 ? HALF - 2 : SL - 3))
      .text((x) => `${kitName(x.id)} · due ${hm(x.due)}`);

    // picker lane
    const segs = pickerSegments(k.st, k.id, t0, t1);
    const pickTrack = plot.append("rect").attr("class", "amr-track").attr("y", pickY + 2).attr("height", LANE - 4);
    const pickRects = plot.selectAll("rect.pk").data(segs.filter((s) => s.part !== "idle")).join("rect").attr("class", "pk")
      .attr("y", pickY + 2).attr("height", LANE - 4).style("fill", (s) => pickFill(s.part, k.st));

    redraws.push((x) => {
      xAxisP.call(clockAxis(x)).call((a) => a.select(".domain").attr("stroke", "var(--axis)"));
      stepPath.attr("d", line(pts.map(([t, v]) => [x(t), y(v)])));
      pace.attr("x1", x(k.t_open)).attr("y1", y(0)).attr("x2", x(k.due)).attr("y2", y(1));
      dueLine.attr("x1", x(k.due)).attr("x2", x(k.due));
      openLine.attr("x1", x(k.t_open)).attr("x2", x(k.t_open));
      dueText.attr("x", x(k.due));
      openText.attr("x", x(k.t_open) + 4);
      if (band) band.attr("x", x(k.due)).attr("width", Math.max(0, x(k.t_done) - x(k.due)));
      if (lateText) lateText.attr("x", x(k.t_done) + 4);
      slotWait.attr("x1", (s) => x(s.t_assign)).attr("x2", (s) => x(s.t_open));
      slotBar.attr("x", (s) => x(s.t_open)).attr("width", (s) => Math.max(1, x(s.t_done) - x(s.t_open)));
      slotPicks.attr("x", (s) => x(s.t0)).attr("width", (s) => Math.max(1, x(s.t1) - x(s.t0)));
      bothLinks.attr("x", (s) => x(s.t0)).attr("width", (s) => Math.max(1, x(s.t1) - x(s.t0)));
      slotLabel.attr("x", (s) => Math.max(M.l, x(s.t_open)) + 4)
        .attr("visibility", function (s) { return x(s.t_done) - Math.max(M.l, x(s.t_open)) > this.getComputedTextLength() + 8 ? "visible" : "hidden"; });
      pickTrack.attr("x", x(t0)).attr("width", Math.max(0, x(t1) - x(t0)));
      pickRects.attr("x", (s) => x(s.t0)).attr("width", (s) => Math.max(0.5, x(s.t1) - x(s.t0)));
    });

    // crosshair: everything at the pointer time, as plain readings
    const cross = svgP.append("line").attr("class", "cross").attr("y1", pt).attr("y2", pickY + LANE).attr("visibility", "hidden");
    let linkV3 = () => {};   // set once V3 is drawn: (time, tote) → crosshair + highlighted tote row in V3
    svgP.on("pointermove", (e) => {
      const [px, py] = d3.pointer(e);
      if (px < M.l || px > W - M.r || (py > slotY - 2 && py < slotY + D.slots * SL + 2)) { cross.attr("visibility", "hidden"); linkV3(null); if (!(py > slotY - 2 && py < slotY + D.slots * SL + 2)) hideTip(); return; }
      const x = x0;
      const t = x.invert(px);
      let v = 0;
      for (const [tt, pv] of pts) if (tt <= t) v = pv;
      const p = t <= k.t_open ? 0 : Math.min(1, (t - k.t_open) / (k.due - k.t_open));
      const seg = segs.find((s) => s.t0 <= t && t < s.t1);
      let picker = "—";
      if (seg) {
        if (seg.part === "own" || seg.part === "other") picker = `picking ${[...seg.kits].map(kitName).join(" + ")} from T${seg.stay.tote}`;
        else picker = `idle until T${seg.stay.tote} arrived`;
      }
      cross.attr("x1", px).attr("x2", px).attr("visibility", "visible");
      linkV3(t, seg ? seg.stay.tote : null);
      showTip(e, hm(t), [
        { label: "Lines picked", value: `${Math.round(v * 100)}%` },
        { label: "Even pace to due", value: `${Math.round(p * 100)}%` },
        { label: "Picker", value: picker },
      ]);
    }).on("pointerleave", () => { cross.attr("visibility", "hidden"); linkV3(null); hideTip(); });

    // ----- V3 tote journeys -----
    const order = [];
    for (const s of used) if (!order.includes(s.tote)) order.push(s.tote);
    order.reverse();   // first tote at the bottom, later ones above: the rows climb to the right like V2's step line
    const JR = 15, jt = 4, jb = 24, JH = jt + order.length * JR + jb;
    const svgJ = d3.select(jHost).append("svg").attr("width", W).attr("height", JH)
      .attr("role", "img").attr("aria-label", `Journeys of the totes that fed kit ${k.id}`);
    svgJ.append("clipPath").attr("id", "clip-j").append("rect").attr("x", M.l).attr("y", 0).attr("width", W - M.l - M.r).attr("height", JH);
    const xAxisJ = svgJ.append("g").attr("class", "axis").attr("transform", `translate(0,${JH - jb})`);
    const refLines = svgJ.append("g").attr("clip-path", "url(#clip-j)");
    const dueJ = refLines.append("line").attr("class", "due-line").attr("y1", 0).attr("y2", JH - jb).style("opacity", 0.5);
    const openJ = refLines.append("line").attr("class", "open-line").attr("y1", 0).attr("y2", JH - jb);

    const usedIds = new Set(used.map((s) => s.id));
    const rowsJ = svgJ.append("g").selectAll("g").data(order).join("g")
      .attr("transform", (tote, i) => `translate(0,${jt + i * JR})`);
    rowsJ.append("rect").attr("class", "row-bg").attr("x", 0).attr("width", W).attr("height", JR);
    rowsJ.append("text").attr("x", M.l - 6).attr("y", JR - 4).attr("text-anchor", "end").attr("class", "row-label")
      .text((tote) => `T${tote}`);
    const inner = rowsJ.append("g").attr("clip-path", "url(#clip-j)");
    const mid = JR / 2;
    const stayData = (tote) => staysByTote.get(tote).filter((s) => s.t_leave >= t0 - 3600 && s.t_req <= t1 + 3600);
    // every visit is coloured by the station the tote was at; visits that did not serve this kit are faded
    const stColor = (s) => `var(--s${s.st + 1})`;
    const travel = inner.selectAll("line.travel").data((tote) => stayData(tote)).join("line").attr("class", "travel")
      .attr("y1", mid).attr("y2", mid)
      .attr("stroke", stColor).attr("stroke-opacity", (s) => (usedIds.has(s.id) ? 1 : 0.3));
    const blocks = inner.selectAll("rect.stay").data((tote) => stayData(tote)).join("rect").attr("class", "stay")
      .attr("y", 3).attr("height", JR - 6).attr("rx", 2)
      .attr("fill", stColor).attr("fill-opacity", (s) => (usedIds.has(s.id) ? 1 : 0.3))
      .on("pointerenter", (e, s) => stayTip(e, s, k))
      .on("pointermove", moveTip)
      .on("pointerleave", hideTip);
    // storage legs: a circle = storage. Fetched from storage: circle at the start of the incoming trip.
    // Returned to storage: a grey line from pick-up at the station to the drop at storage, ending in a circle.
    const fromStore = inner.selectAll("circle.store-in").data((tote) => stayData(tote).filter((s) => s.from_st == null)).join("circle")
      .attr("class", "store").attr("cy", mid).attr("r", 3);
    const backData = (tote) => stayData(tote).filter((s) => s.leave === "return" && returnDrop.has(`${s.tote}|${s.t_leave}`))
      .map((s) => ({ ...s, t_drop: returnDrop.get(`${s.tote}|${s.t_leave}`) }));
    const backLine = inner.selectAll("line.back").data(backData).join("line").attr("class", "back").attr("y1", mid).attr("y2", mid);
    const backDot = inner.selectAll("circle.store-out").data(backData).join("circle").attr("class", "store").attr("cy", mid).attr("r", 3);
    const pickData = (tote) => stayData(tote).flatMap((s) => s.picks.filter((p) => p[0] === k.id));
    const ticks = inner.selectAll("line.pick").data((tote) => pickData(tote)).join("line").attr("class", "pick")
      .attr("y1", 1).attr("y2", JR - 1);

    redraws.push((x) => {
      xAxisJ.call(clockAxis(x)).call((a) => a.select(".domain").attr("stroke", "var(--axis)"));
      dueJ.attr("x1", x(k.due)).attr("x2", x(k.due));
      openJ.attr("x1", x(k.t_open)).attr("x2", x(k.t_open));
      travel.attr("x1", (s) => x(s.t_req)).attr("x2", (s) => x(s.t_arr));
      blocks.attr("x", (s) => x(s.t_arr)).attr("width", (s) => Math.max(1.5, x(s.t_leave) - x(s.t_arr)));
      ticks.attr("x1", (p) => x(p[1])).attr("x2", (p) => x(p[1]));
      fromStore.attr("cx", (s) => x(s.t_req));
      backLine.attr("x1", (s) => x(s.t_leave)).attr("x2", (s) => x(s.t_drop));
      backDot.attr("cx", (s) => x(s.t_drop));
    });

    // ----- V3 bottom: tote spots at this kit's station -----
    // a spot is taken from the moment an AMR is sent with a tote for it until an AMR picks the tote up again
    const svgS = d3.select(sHost).append("svg").attr("width", W).attr("height", SPH)
      .attr("role", "img").attr("aria-label", `Tote spots at ${st(k.st)}`);
    svgS.append("clipPath").attr("id", "clip-s").append("rect").attr("x", M.l).attr("y", 0).attr("width", W - M.l - M.r).attr("height", SPH);
    const xAxisS = svgS.append("g").attr("class", "axis").attr("transform", `translate(0,${SPH - spB})`);
    const crossS = svgS.append("line").attr("class", "cross").attr("y1", spT - 4).attr("y2", SPH - spB).attr("visibility", "hidden");
    const steps = spotSteps(k.st);   // [time, taken, on the way] from that time on
    const stepAt = (t) => { let r = steps[0]; for (const q of steps) { if (q[0] > t) break; r = q; } return r; };
    const ys = d3.scaleLinear().domain([0, nSp]).range([spT + spPlot, spT]);
    svgS.insert("g", "line.cross").attr("class", "axis").attr("transform", `translate(${M.l},0)`)
      .call(d3.axisLeft(ys).tickValues(d3.range(0, nSp + 1, 2)).tickFormat(d3.format("d")).tickSize(-(W - M.l - M.r)))
      .call((a) => a.select(".domain").remove())
      .call((a) => a.selectAll(".tick line").attr("class", "gridline"));
    const gS = svgS.insert("g", "line.cross").attr("clip-path", "url(#clip-s)");
    const area = d3.area().curve(d3.curveStepAfter).y0(ys(0));
    const areaP = gS.append("path").attr("class", "spot-area").style("fill", sLight);
    const full = [];
    for (let i = 0; i < steps.length - 1; i++) if (steps[i][1] >= nSp) full.push([steps[i][0], steps[i + 1][0]]);
    const fullR = gS.selectAll("rect.spot-full").data(full).join("rect").attr("class", "spot-full")
      .attr("y", ys(nSp)).attr("height", ys(0) - ys(nSp)).style("fill", sCol);
    redraws.push((x) => {
      areaP.attr("d", area.x((q) => x(q[0])).y1((q) => ys(q[1]))([...steps, [D.end, 0, 0]]));
      fullR.attr("x", (r) => x(r[0])).attr("width", (r) => Math.max(0.5, x(r[1]) - x(r[0])));
    });
    svgS.on("pointermove", (e) => {
      const [px] = d3.pointer(e);
      if (px < M.l || px > W - M.r) { crossS.attr("visibility", "hidden"); hideTip(); return; }
      const t = x0.invert(px), [, n, w] = stepAt(t);
      crossS.attr("x1", px).attr("x2", px).attr("visibility", "visible");
      showTip(e, `${hm(t)} · ${st(k.st)} tote spots`, [
        { label: "Taken", value: `${n} of ${nSp}` },
        { label: "Totes at station", value: `${n - w}` },
        { label: "Totes on the way", value: `${w}` },
      ]);
    }).on("pointerleave", () => { crossS.attr("visibility", "hidden"); hideTip(); });
    redraws.push((x) => xAxisS.call(clockAxis(x)).call((a) => a.select(".domain").attr("stroke", "var(--axis)")));

    // linked from V2: the same time as a crosshair here, and the tote the picker was using (or waiting for) highlighted
    const crossJ = svgJ.append("line").attr("class", "cross").attr("y1", 0).attr("y2", JH - jb).attr("visibility", "hidden");
    linkV3 = (t, tote) => {
      if (t == null) {
        crossJ.attr("visibility", "hidden"); crossS.attr("visibility", "hidden"); rowsJ.classed("hl", false);
        return;
      }
      crossJ.attr("x1", x0(t)).attr("x2", x0(t)).attr("visibility", "visible");
      crossS.attr("x1", x0(t)).attr("x2", x0(t)).attr("visibility", "visible");
      rowsJ.classed("hl", (r) => r === tote);
    };

    // V2 and V3 share one time axis (no zoom: the kit's window is short enough to read as is)
    for (const f of redraws) f(x0);
  }

  function stayTip(e, s, k) {
    const arrived = s.how === "transfer" ? `Transfer from ${st(s.from_st)}` : s.how === "refetch" ? `Re-fetch (out of storage ×${s.n})` : "First fetch from storage";
    const left = s.leave === "transfer" ? `→ ${st(s.to_st)} at ${hm(s.t_leave)}` : s.leave === "return" ? `→ storage at ${hm(s.t_leave)}` : "still there at end";
    const rows = [
      { label: "Arrived", value: arrived },
      { label: "Dispatched → at station", value: `${hm(s.t_req)} → ${hm(s.t_arr)}` },
      { label: "Left", value: left },
    ];
    const byKit = d3.rollup(s.picks, (v) => [d3.sum(v, (p) => p[3]), d3.sum(v, (p) => p[4])], (p) => p[0]);
    for (const [kid, [n, q]] of byKit) rows.push({ label: `Picked for ${kitName(kid)}${kid === k.id ? " (this kit)" : ""}`, value: `${n} lines · ${q} pcs` });
    if (!byKit.size) rows.push({ label: "Picks", value: "none" });
    showTip(e, `T${s.tote} at ${st(s.st)}`, rows);
  }

  // ---------- V1 (lower part): every station over the whole shift ----------
  // per station: its kit slots (block = open → done, tick = that kit's due, red = past due) and its picker (busy / idle),
  // then the AMRs. A strip under the axis shows the whole shift: brush it to zoom the rows, double-click to reset.
  const ZOOM_TRIPS = 3 * 3600;   // at most this much time shown → AMR trips drawn one by one in the colour of the station they serve
  function renderStations() {
    const host = document.getElementById("stations");
    host.replaceChildren();
    const W = host.clientWidth;
    const labelW = 52, r = 14;
    const LANE = 16, PICK = 7, stGap = 10, top = 4;
    const stH = D.slots * LANE + 2 + PICK + stGap;
    const laneY = (s, lane) => top + s * stH + lane * LANE;
    const pickY = (s) => top + s * stH + D.slots * LANE + 2;
    const AMRH = 11, amrGap = 3, amrTop = top + D.n_stations * stH + 4;
    const amrY = (a) => amrTop + a * (AMRH + amrGap);
    const bottom = amrY(D.n_amrs) - amrGap;
    const ctxY = bottom + 26, CTXH = 14;   // overview strip (whole shift) for brushing
    const H = ctxY + CTXH + 20;
    const tEnd = Math.max(D.end, d3.max(kits, (k) => k.due));
    const dom = state.v1zoom || [0, tEnd];
    const zoomed = state.v1zoom != null;
    const x = d3.scaleLinear().domain(dom).range([labelW, W - r]);
    const xAll = d3.scaleLinear().domain([0, tEnd]).range([labelW, W - r]);
    const svg = d3.select(host).append("svg").attr("width", W).attr("height", H)
      .attr("role", "img").attr("aria-label", "Every station over the shift: kits in its slots, its picker, and the AMRs");
    const clipId = "clip-st";
    svg.append("clipPath").attr("id", clipId).append("rect").attr("x", labelW).attr("y", 0).attr("width", W - r - labelW).attr("height", bottom + 2);
    const plot = svg.append("g").attr("clip-path", `url(#${clipId})`);

    // clock grid: hours over the whole shift, finer when zoomed
    const off = PROD_START - D.run.lead * 60;
    const toClock = (sc) => d3.scaleUtc().domain(sc.domain().map((v) => new Date((v + off) * 1000))).range(sc.range());
    const xt = toClock(x), xtAll = toClock(xAll);
    const span = dom[1] - dom[0];
    const every = span > 4 * 3600 ? d3.utcHour.every(1) : span > 90 * 60 ? d3.utcMinute.every(30) : span > 40 * 60 ? d3.utcMinute.every(10) : d3.utcMinute.every(5);
    plot.append("g").selectAll("line").data(xt.ticks(every)).join("line").attr("class", "gridline")
      .attr("x1", (d) => xt(d)).attr("x2", (d) => xt(d)).attr("y1", top).attr("y2", bottom);
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${bottom + 4})`)
      .call(d3.axisBottom(xt).ticks(every).tickFormat(d3.utcFormat("%H:%M")))
      .call((a) => a.select(".domain").attr("stroke", "var(--axis)"));

    const sel = kitById.get(state.selected);
    // the selected kit's open → done, across all stations
    plot.append("rect").attr("class", "sel-span").attr("x", x(sel.t_open)).attr("width", Math.max(1, x(sel.t_done) - x(sel.t_open)))
      .attr("y", top - 2).attr("height", bottom - top + 4);

    for (let s2 = 0; s2 < D.n_stations; s2++) {
      stChip(svg, labelW - 8 - CHIP_W, laneY(s2, 0) + LANE - 6, s2, s2 === sel.st);
      svg.append("text").attr("x", labelW - 8).attr("y", pickY(s2) + PICK).attr("text-anchor", "end").attr("class", "lane-note").text("picker");
    }

    const peers = new Set(peersOf(sel).map((p) => p.id));
    const g = plot.append("g").selectAll("g.skit").data(kits.filter((k) => k.t_done >= dom[0] && k.t_open <= dom[1])).join("g")
      .attr("class", (k) => `skit${k.id === sel.id ? " this" : ""}${peers.has(k.id) ? " peer" : ""}${state.lateOnly && !(k.late > 0) ? " dim" : ""}`)
      .attr("transform", (k) => `translate(0,${laneY(k.st, laneOf.get(k.id))})`)
      .on("click", (e, k) => select(k.id))
      .on("pointerenter", (e, k) => kitTip(e, k)).on("pointermove", moveTip).on("pointerleave", hideTip);
    g.append("rect").attr("class", "sk-bar").attr("x", (k) => x(k.t_open)).attr("width", (k) => Math.max(1, x(k.t_done) - x(k.t_open)))
      .attr("y", 1.5).attr("height", LANE - 3).attr("rx", 2);
    g.filter((k) => k.late > 0).append("rect").attr("class", "slot-over").attr("x", (k) => x(k.due))
      .attr("width", (k) => Math.max(1.5, x(k.t_done) - x(k.due))).attr("y", 1.5).attr("height", LANE - 3);
    g.append("line").attr("class", "slot-due").attr("x1", (k) => x(k.due)).attr("x2", (k) => x(k.due)).attr("y1", 0).attr("y2", LANE);
    g.append("text").attr("class", "sk-label").attr("x", (k) => Math.max(labelW, x(k.t_open)) + 3).attr("y", LANE - 4.5).text((k) => kitName(k.id))
      .attr("visibility", function (k) { return Math.min(W - r, x(k.t_done)) - Math.max(labelW, x(k.t_open)) > this.getComputedTextLength() + 5 ? "visible" : "hidden"; });

    // picker: busy / idle
    const segs = d3.range(D.n_stations).flatMap((s2) => pickerSegments(s2, -1, 0, D.end).map((q) => ({ ...q, stn: s2 })))
      .filter((q) => q.t1 >= dom[0] && q.t0 <= dom[1]);
    plot.append("g").selectAll("rect").data(d3.range(D.n_stations)).join("rect").attr("class", "amr-track")
      .attr("x", x(0)).attr("width", x(D.end) - x(0)).attr("y", (s2) => pickY(s2)).attr("height", PICK);
    plot.append("g").selectAll("rect").data(segs).join("rect")
      .attr("x", (q) => x(q.t0)).attr("width", (q) => Math.max(0.4, x(q.t1) - x(q.t0)))
      .attr("y", (q) => pickY(q.stn)).attr("height", PICK).style("fill", (q) => (q.part === "idle" ? "none" : pickFill("own", q.stn)));

    // AMRs. Whole shift: busy (on a trip) / idle, back-to-back trips drawn as one block so idle gaps stand out.
    // Zoomed to ≤ 3 h: one block per trip in the colour of the station it serves (grey = back to storage),
    // light part = driving empty to pick the tote up, full part = carrying it.
    const amrTrips = (D.amr || []).filter((q) => q[3] >= dom[0] && q[1] <= dom[1]);
    const showTrips = span <= ZOOM_TRIPS;
    const served = (q) => (q[6] != null ? q[6] : null);   // destination station; null = going back to storage
    const tripCol = (q) => (served(q) == null ? "var(--otherk)" : `var(--s${served(q) + 1})`);
    for (let a = 0; a < D.n_amrs; a++) {
      svg.append("text").attr("x", labelW - 8).attr("y", amrY(a) + AMRH - 2).attr("text-anchor", "end").attr("class", "lane-note amr-note").text(`AMR ${a + 1}`);
      plot.append("rect").attr("class", "amr-track").attr("x", x(0)).attr("width", x(D.end) - x(0)).attr("y", amrY(a)).attr("height", AMRH);
      const mine = amrTrips.filter((q) => q[0] === a).sort((p, q) => p[1] - q[1]);
      if (showTrips) {
        const gt = plot.append("g").selectAll("g").data(mine).join("g");
        gt.append("rect").attr("class", "amr-empty").attr("x", (q) => x(q[1]) + 0.5).attr("width", (q) => Math.max(0, x(q[2]) - x(q[1]) - 0.5))
          .attr("y", amrY(a)).attr("height", AMRH).style("fill", (q) => `color-mix(in srgb, ${tripCol(q)} 35%, var(--surface))`);
        gt.append("rect").attr("class", "amr-full").attr("x", (q) => x(q[2])).attr("width", (q) => Math.max(0.5, x(q[3]) - x(q[2]) - 0.5))
          .attr("y", amrY(a)).attr("height", AMRH).style("fill", tripCol);
      } else {
        const busy = [];
        for (const q of mine) {
          const last = busy[busy.length - 1];
          if (last && q[1] - last[1] < 1) last[1] = Math.max(last[1], q[3]);
          else busy.push([q[1], q[3]]);
        }
        plot.append("g").selectAll("rect").data(busy).join("rect").attr("class", "amr-busy")
          .attr("x", (b) => x(b[0])).attr("width", (b) => Math.max(0.5, x(b[1]) - x(b[0]))).attr("y", amrY(a)).attr("height", AMRH);
      }
    }
    plot.append("g").selectAll("rect").data(amrTrips).join("rect").attr("class", "amr-hit")
      .attr("x", (q) => x(q[1])).attr("width", (q) => Math.max(1, x(q[3]) - x(q[1]))).attr("y", (q) => amrY(q[0])).attr("height", AMRH)
      .on("pointerenter", amrTip).on("pointermove", moveTip).on("pointerleave", hideTip);

    // overview strip: the whole shift with late kits' dues (red ticks) and the selected kit; brush = zoom window
    const ctx = svg.append("g").attr("class", "ctx");
    svg.append("text").attr("x", labelW - 8).attr("y", ctxY + CTXH - 3).attr("text-anchor", "end").attr("class", "lane-note").text("zoom");
    ctx.append("rect").attr("class", "amr-track").attr("x", xAll(0)).attr("width", xAll(tEnd) - xAll(0)).attr("y", ctxY).attr("height", CTXH);
    ctx.append("rect").attr("class", "ctx-sel").attr("x", xAll(sel.t_open)).attr("width", Math.max(1, xAll(sel.t_done) - xAll(sel.t_open)))
      .attr("y", ctxY).attr("height", CTXH);
    ctx.append("g").selectAll("line").data(lateKits).join("line").attr("class", "ctx-late")
      .attr("x1", (k) => xAll(k.due)).attr("x2", (k) => xAll(k.due)).attr("y1", ctxY + 2).attr("y2", ctxY + CTXH - 2);
    svg.append("g").attr("class", "axis ctx-axis").attr("transform", `translate(0,${ctxY + CTXH})`)
      .call(d3.axisBottom(xtAll).ticks(d3.utcHour.every(1)).tickFormat(d3.utcFormat("%H:%M")).tickSize(3))
      .call((a) => a.select(".domain").remove());
    const brush = d3.brushX().extent([[xAll(0), ctxY], [xAll(tEnd), ctxY + CTXH]])
      .on("end", (e) => {
        if (!e.sourceEvent) return;   // moved by code
        if (!e.selection) { if (state.v1zoom) { state.v1zoom = null; renderStations(); } return; }
        const [a0, a1] = e.selection.map(xAll.invert);
        state.v1zoom = a1 - a0 < 5 * 60 ? [Math.max(0, (a0 + a1) / 2 - 150), Math.min(tEnd, (a0 + a1) / 2 + 150)] : [a0, a1];
        renderStations();
      });
    const bg = svg.append("g").attr("class", "brush").call(brush);
    if (zoomed) bg.call(brush.move, dom.map(xAll));
    bg.on("dblclick", () => { state.v1zoom = null; renderStations(); });
    renderStationsLegend(showTrips);
  }
  const place = (s) => (s == null ? "storage" : st(s));
  function amrTip(e, r) {
    const [a, t0, tl, t1, tote, from, to] = r;
    showTip(e, `AMR ${a + 1} · T${tote}`, [
      { label: "Route", value: `${place(from)} → ${place(to)}` },
      { label: "Dispatched → dropped", value: `${hm(t0)} → ${hm(t1)}` },
    ]);
  }

  // ---------- wiring ----------
  function select(id) {
    state.selected = id;
    const peers = new Set(peersOf(kitById.get(id)).map((x) => x.id));
    d3.selectAll("#overview .kit").classed("sel", (k) => k.id === id).classed("peer", (k) => peers.has(k.id));
    renderStations();
    renderDetail();
  }
  function renderAll() {
    renderOverview();
    renderStations();
    renderDetail();
  }

  document.getElementById("late-only").addEventListener("change", (e) => { state.lateOnly = e.target.checked; renderOverview(); renderStations(); });
  let rt;
  window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(renderAll, 150); });

  renderHeader();
  const PART_SHORT = { own: "Picking this kit", other: "Picking other kits", idle: "Picker idle" };
  function renderV1Legend() {
    legend("legend-v1", [
      { grp: "Kit opened → done, every kit lined up on its own due (│), grid 30 min" },
      { label: "Done early", icon: () => dueIcon("early") },
      { label: "Late", icon: () => dueIcon("late") },
      { label: "Opened > 2 h before due", icon: () => dueIcon("cut") },
      { label: "Done > 2 h before due", icon: () => dueIcon("out") },
    ]);
  }
  renderV1Legend();
  function renderStationsLegend(showTrips) {
    const stGrad = `linear-gradient(90deg, ${d3.range(D.n_stations).map((s, i, a) => `var(--s${s + 1}) ${(i / a.length) * 100}% ${((i + 1) / a.length) * 100}%`).join(", ")})`;
    legend("legend-stations", [
      { label: "Kit open → done", color: "var(--other)" },
      { label: "Selected kit", color: "var(--own)" },
      { label: "Its due", color: "var(--ink)", cls: "tick" },
      { label: "Past due", color: "var(--late)" },
      { label: "Picker busy (station colour)", color: stGrad },
      { label: "Picker idle", color: "var(--surface)", cls: "hollow" },
      ...(showTrips ? [
        { label: "AMR trip to a station (its colour)", color: stGrad },
        { label: "Back to storage", color: "var(--otherk)" },
        { label: "Light = driving empty", color: "color-mix(in srgb, var(--otherk) 35%, var(--surface))" },
      ] : [
        { label: "AMR busy", color: "var(--otherk)" },
      ]),
      { label: "AMR idle", color: "var(--surface)", cls: "hollow" },
      ...(state.v1zoom ? [] : [{ grp: "drag the zoom strip to zoom in (≤ 3 h shows each AMR trip)" }]),
    ]);
    // zoomed in: a button to go back to the whole shift (double-clicking the strip does the same)
    if (state.v1zoom) {
      const b = el("button", "reset-zoom", "Reset zoom");
      b.type = "button";
      b.addEventListener("click", () => { state.v1zoom = null; renderStations(); });
      document.getElementById("legend-stations").append(b);
    }
  }
  legend("legend-v3", [
    ...d3.range(D.n_stations).map((s) => ({ label: `At ${st(s)}`, color: `var(--s${s + 1})` })),
    { grp: "faded = visit did not serve this kit" },
    { label: "AMR trip", color: "var(--axis)", cls: "line" },
    { label: "Storage", color: "var(--surface)", cls: "dot" },
    { label: "Pick", color: "var(--ink)", cls: "tick" },
  ]);
  renderAll();
})();
