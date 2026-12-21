/* AgriPV India — State Land-Tenure Barriers Atlas
   Plain JS + D3 v7. Data lives in /data; edit the JSON to update the atlas. */
(async function () {
  "use strict";

  /* ---------- data ---------- */
  async function load() {
    if (window.__DATA__) return window.__DATA__;
    const get = (f) => fetch("data/" + f).then((r) => { if (!r.ok) throw new Error(f); return r.json(); });
    const [states, laws, geo, pilots, agreements] = await Promise.all([
      get("states.json"), get("laws.json"), get("india_states.geojson"), get("pilots.json"), get("agreements.json").catch(() => null),
    ]);
    return { states, laws, geo, pilots, agreements };
  }
  let DATA;
  try { DATA = await load(); }
  catch (e) {
    document.querySelector("main").innerHTML =
      '<div class="page"><h1>Could not load data</h1><p>Open this site through a web server (GitHub Pages, or <code>python -m http.server</code>), not by double-clicking index.html.</p></div>';
    return;
  }
  const { states, laws, geo, pilots } = DATA;
  const AGREE = DATA.agreements;

  const PATH = {
    A: { label: "Stays agricultural", short: "Stays agri", color: "var(--pA)", hex: "#1f5f5b", pts: 100,
         desc: "Land keeps its agricultural classification; no conversion order. Usually scheme- or policy-bound." },
    B: { label: "Exempt from permission", short: "Exempt", color: "var(--pB)", hex: "#5f9e8f", pts: 75,
         desc: "Statute or policy removes the need for conversion/CLU permission for solar, but the land's recorded status afterwards is not settled." },
    C: { label: "Deemed non-agricultural", short: "Deemed NA", color: "var(--pC)", hex: "#d9a13b", pts: 55,
         desc: "No separate conversion process, but land is deemed NA, so it leaves agricultural classification." },
    D: { label: "Conversion required", short: "Convert", color: "var(--pD)", hex: "#c0603d", pts: 25,
         desc: "Prior conversion/diversion permission (and usually a fee) is needed before solar use." },
    E: { label: "Effectively closed", short: "Closed", color: "var(--pE)", hex: "#5a1a2b", pts: 0,
         desc: "Statutory bars or land scarcity make field-scale AgriPV impractical." },
  };
  const LEVEL = ["None", "Limited", "Significant", "Pervasive"];
  const POLICY = ["None", "General RE only", "Mentions AgriPV", "Dedicated AgriPV route"];
  const DEFAULT_W = { pathway: 50, tribal: 20, transfer: 20, policy: 10 };

  const byName = new Map(states.map((s) => [s.name, s]));
  const geoToState = new Map();
  states.forEach((s) => s.geo.forEach((g) => geoToState.set(g, s)));
  const lawsBy = d3.group(laws, (d) => d.state);
  states.forEach((s) => (s.nLaws = (lawsBy.get(s.name) || []).length));

  /* ---------- app state ---------- */
  const S = {
    view: "dashboard", metric: "score", region: "All", model: "lease", path: "all",
    min: 0, w: { ...DEFAULT_W }, sel: null, overlay: "pilots",
  };
  readHash();

  const transferOf = (s) => (S.model === "sale" ? s.sale : s.lease);
  function score(s) {
    const w = S.w, tot = w.pathway + w.tribal + w.transfer + w.policy || 1;
    const v = w.pathway * PATH[s.pathway].pts +
      w.tribal * ((3 - s.tribal) / 3) * 100 +
      w.transfer * ((3 - transferOf(s)) / 3) * 100 +
      w.policy * (s.policy / 3) * 100;
    return Math.round(v / tot);
  }
  const visible = (s) =>
    (S.region === "All" || s.region === S.region) &&
    (S.path === "all" || s.pathway === S.path) &&
    score(s) >= S.min;

  /* ---------- colour ---------- */
  const seq = d3.scaleSequential([0, 100], d3.interpolateRgbBasis(["#f8eeee", "#e2b6bd", "#a2475a", "#4a1622"]));
  const lvl = d3.scaleOrdinal([0, 1, 2, 3], ["#f3efee", "#f2d49a", "#d98a5b", "#7a2a3a"]);
  const pol = d3.scaleOrdinal([0, 1, 2, 3], ["#efebea", "#ecc9ce", "#b86473", "#5c1f2b"]);
  const lawScale = d3.scaleSequential([0, 30], d3.interpolateRgbBasis(["#f8eeee", "#c98c96", "#5c1f2b"]));
  function fill(s) {
    if (!s) return "#ece7e5";
    switch (S.metric) {
      case "pathway": return PATH[s.pathway].hex;
      case "tribal": return lvl(s.tribal);
      case "transfer": return lvl(transferOf(s));
      case "policy": return pol(s.policy);
      case "laws": return lawScale(s.nLaws);
      default: return seq(score(s));
    }
  }

  /* ---------- controls ---------- */
  const $ = (q) => document.querySelector(q);
  const $$ = (q) => [...document.querySelectorAll(q)];
  $("#stateList").innerHTML = states.map((s) => `<option value="${s.name}">`).join("");
  function syncControls() {
    $("#metric").value = S.metric; $("#region").value = S.region; $("#model").value = S.model;
    $("#pathFilter").value = S.path; $("#minScore").value = S.min; $("#minScoreVal").textContent = S.min;
    $("#overlay").value = S.overlay;
    $$(".weights input").forEach((i) => { i.value = S.w[i.dataset.w]; i.nextElementSibling.textContent = S.w[i.dataset.w]; });
    $("#scenarioPill").textContent = S.model === "sale" ? "Purchase model" : "Lease model";
  }
  syncControls();
  $("#metric").onchange = (e) => { S.metric = e.target.value; update(); };
  $("#region").onchange = (e) => { S.region = e.target.value; update(); zoomToRegion(); };
  $("#model").onchange = (e) => { S.model = e.target.value; update(); };
  $("#pathFilter").onchange = (e) => { S.path = e.target.value; update(); };
  $("#minScore").oninput = (e) => { S.min = +e.target.value; $("#minScoreVal").textContent = S.min; update(); };
  $("#overlay").onchange = (e) => { S.overlay = e.target.value; update(); };
  $$(".weights input").forEach((i) => (i.oninput = () => { S.w[i.dataset.w] = +i.value; i.nextElementSibling.textContent = i.value; update(); }));
  $("#resetWeights").onclick = () => { S.w = { ...DEFAULT_W }; syncControls(); update(); };
  $("#search").onchange = (e) => { const s = byName.get(e.target.value.trim()); if (s) select(s.name, true); };
  $("#collapse").onclick = () => { $("#sidePanel").classList.toggle("collapsed"); $("#collapse").textContent = $("#sidePanel").classList.contains("collapsed") ? "+" : "–"; setTimeout(resize, 220); };
  $$(".tab").forEach((t) => (t.onclick = () => show(t.dataset.view)));
  $("#copyLink").onclick = () => { writeHash(); navigator.clipboard?.writeText(location.href).then(() => toast("Link copied"), () => toast(location.href)); };
  $("#downloadCsv").onclick = downloadCsv;
  $$(".info").forEach((i) => (i.title = i.dataset.tip));

  function show(v) {
    S.view = v;
    $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === v));
    $$(".view").forEach((x) => x.classList.toggle("active", x.id === "view-" + v));
    if (v === "dashboard") setTimeout(resize, 0); else svg.interrupt();
    if (v === "guide") renderGuide();
    if (v === "agreements") renderAgreements();
    writeHash();
  }

  /* ---------- map ---------- */
  const svg = d3.select("#map");
  const g = svg.append("g");
  const gStates = g.append("g");
  const gPins = g.append("g");
  const proj = d3.geoMercator();
  const path = d3.geoPath(proj);
  const zoom = d3.zoom().scaleExtent([1, 12]).on("zoom", (e) => {
    if (!isFinite(e.transform.k) || !isFinite(e.transform.x)) return;
    g.attr("transform", e.transform);
    gPins.selectAll(".pin").attr("transform", (d) => `translate(${proj([d.lon, d.lat])}) scale(${1 / e.transform.k})`);
  });
  svg.call(zoom).on("dblclick.zoom", null);

  // d3 expects clockwise exterior rings; RFC 7946 files are counter-clockwise. Rewind any polygon that covers "the rest of the globe".
  function rewind(f) {
    const fix = (poly) => (d3.geoArea({ type: "Polygon", coordinates: poly }) > 2 * Math.PI ? poly.map((r) => r.slice().reverse()) : poly);
    const gm = f.geometry;
    if (gm.type === "Polygon") gm.coordinates = fix(gm.coordinates);
    else if (gm.type === "MultiPolygon") gm.coordinates = gm.coordinates.map(fix);
    return f;
  }
  geo.features.forEach(rewind);
  const feats = geo.features;
  gStates.selectAll("path").data(feats).join("path")
    .attr("class", "state")
    .on("mousemove", (e, f) => tip(e, geoToState.get(f.properties.STNAME)))
    .on("mouseleave", hideTip)
    .on("click", (e, f) => { const s = geoToState.get(f.properties.STNAME); if (s) select(s.name); });

  function resize() {
    const box = svg.node().getBoundingClientRect();
    if (!box.width) return;
    const padTop = 20;
    proj.fitExtent([[20, padTop], [box.width - 20, box.height - 20]], geo);
    gStates.selectAll("path").attr("d", path);
    update();
  }
  window.addEventListener("resize", resize);

  function zoomTo(featsSel) {
    const box = svg.node().getBoundingClientRect();
    if (!featsSel.length) return svg.transition().duration(600).call(zoom.transform, d3.zoomIdentity);
    const [[x0, y0], [x1, y1]] = path.bounds({ type: "FeatureCollection", features: featsSel });
    const drawer = S.sel && box.width > 1000 ? 440 : 0;             // keep the selection clear of the detail drawer
    const w = box.width - drawer - 280, h = box.height - 60;          // and of the legend
    const k = Math.max(1, Math.min(6, 0.85 / Math.max((x1 - x0) / w, (y1 - y0) / h)));
    const cx = drawer + w / 2, cy = 30 + h / 2;
    const t = d3.zoomIdentity.translate(cx, cy).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
    svg.transition().duration(700).call(zoom.transform, t);
  }
  function zoomToRegion() {
    if (S.region === "All") return zoomTo([]);
    zoomTo(feats.filter((f) => { const s = geoToState.get(f.properties.STNAME); return s && s.region === S.region; }));
  }
  $("#zin").onclick = () => svg.transition().call(zoom.scaleBy, 1.5);
  $("#zout").onclick = () => svg.transition().call(zoom.scaleBy, 1 / 1.5);
  $("#resetView").onclick = () => { S.sel = null; $("#detail").hidden = true; zoomTo([]); update(); };

  /* tooltip */
  const tt = $("#tooltip");
  function tip(e, s) {
    if (!s) return hideTip();
    const r = $(".map-wrap").getBoundingClientRect();
    tt.innerHTML = `<h4>${s.name}</h4>
      <span class="chip" style="background:${PATH[s.pathway].hex}">${PATH[s.pathway].label}</span>
      <div class="row" style="margin-top:6px">Readiness score <b>${score(s)}</b></div>
      <div class="row">Tribal restriction <b>${LEVEL[s.tribal]}</b></div>
      <div class="row">${S.model === "sale" ? "Purchase" : "Lease"} restriction <b>${LEVEL[transferOf(s)]}</b></div>
      <div class="row">Rules catalogued <b>${s.nLaws}</b></div>`;
    let x = e.clientX - r.left + 14, y = e.clientY - r.top + 14;
    if (x + 290 > r.width) x -= 310;
    tt.style.left = x + "px"; tt.style.top = y + "px"; tt.style.opacity = 1;
  }
  function hideTip() { tt.style.opacity = 0; }

  /* ---------- update ---------- */
  function update() {
    gStates.selectAll("path")
      .attr("fill", (f) => fill(geoToState.get(f.properties.STNAME)))
      .classed("dim", (f) => { const s = geoToState.get(f.properties.STNAME); return s && !visible(s); })
      .classed("sel", (f) => { const s = geoToState.get(f.properties.STNAME); return s && s.name === S.sel; });
    gStates.selectAll("path.sel").raise();
    drawPins(); kpis(); legend(); summary(); syncControls();
    if (S.sel) detail(byName.get(S.sel));
    renderCompare(); if (S.view === "guide") renderGuide(); writeHash();
  }

  function drawPins() {
    const data = S.overlay === "pilots" ? pilots : [];
    const k = d3.zoomTransform(svg.node()).k || 1;
    const pin = gPins.selectAll(".pin").data(data, (d) => d.name).join((en) => {
      const p = en.append("g").attr("class", "pin");
      p.append("circle").attr("r", 9);
      p.append("path").attr("d", "M-4.5,-2.5h9v5h-9z M-1,2.5v3 M1,2.5v3").attr("fill", "none").attr("stroke", "#fff").attr("stroke-width", 1.3);
      p.on("mousemove", (e, d) => {
        const r = $(".map-wrap").getBoundingClientRect();
        tt.innerHTML = `<h4>${d.name}</h4><div class="row">${d.state} · ${d.type}${d.year ? " · " + d.year : ""}</div><p style="margin:6px 0 0;color:#5f6b64">${d.note}</p><div class="row" style="margin-top:4px;font-size:11.5px">Location approximate. Click for source.</div>`;
        tt.style.left = e.clientX - r.left + 14 + "px"; tt.style.top = e.clientY - r.top + 14 + "px"; tt.style.opacity = 1;
      }).on("mouseleave", hideTip).on("click", (e, d) => window.open(d.src, "_blank", "noopener"));
      return p;
    });
    pin.attr("transform", (d) => `translate(${proj([d.lon, d.lat])}) scale(${1 / k})`)
      .select("circle").attr("fill", (d) => (d.type === "Commercial" ? "#d9a13b" : "#3c6e8f"));
  }

  function kpis() {
    const vis = states.filter(visible);
    const avg = vis.length ? Math.round(d3.mean(vis, score)) : 0;
    const count = (p) => vis.filter((s) => s.pathway === p).length;
    const nLaws = d3.sum(vis, (s) => s.nLaws);
    const tiles = [
      { cls: "dark", label: "AVG. SCORE", val: avg, unit: "/ 100", tip: "Mean readiness score of states shown, under current weights and model." },
      ...["A", "B", "C", "D", "E"].map((p) => ({ cls: "clickable" + (S.path === p ? " on" : ""), p, label: PATH[p].short.toUpperCase(), val: count(p), unit: "states", sw: PATH[p].hex, tip: PATH[p].desc + " Click to filter." })),
      { cls: "", label: "RULES", val: nLaws, unit: "rows", tip: "Acts, rules, GRs and policy provisions in the law explorer for the states shown." },
    ];
    $("#kpis").innerHTML = tiles.map((t) => `<div class="kpi ${t.cls}" ${t.p ? `data-p="${t.p}"` : ""} title="${t.tip}">
      <div class="kpi-label">${t.sw ? `<span class="sw" style="background:${t.sw}"></span>` : ""}${t.label}</div>
      <div class="kpi-val">${t.val}<small>${t.unit}</small></div></div>`).join("");
    $$(".kpi[data-p]").forEach((k) => (k.onclick = () => { S.path = S.path === k.dataset.p ? "all" : k.dataset.p; update(); }));
  }

  function legend() {
    let html = "";
    const titles = { score: "AgriPV readiness score", pathway: "Land conversion pathway", tribal: "Tribal / scheduled-area restriction",
      transfer: (S.model === "sale" ? "Purchase" : "Lease") + " restriction", policy: "AgriPV policy support", laws: "Rules catalogued" };
    html += `<h5>${titles[S.metric]} <i class="info" title="See Methodology for how this is coded.">i</i></h5>`;
    if (S.metric === "score" || S.metric === "laws") {
      const max = S.metric === "laws" ? 30 : 100, sc = S.metric === "laws" ? lawScale : seq;
      const stops = d3.range(0, 1.01, 0.1).map((t) => sc(t * max)).join(",");
      html += `<div class="bar" style="background:linear-gradient(90deg,${stops})"></div><div class="ticks"><span>0</span><span>${max / 2}</span><span>${max}${S.metric === "laws" ? "+" : ""}</span></div>`;
    } else if (S.metric === "pathway") {
      html += `<div class="cats">${Object.entries(PATH).map(([k, p]) => `<div class="cat" data-p="${k}" title="${p.desc}"><i style="background:${p.hex}"></i>${p.label}</div>`).join("")}</div>`;
    } else {
      const sc = S.metric === "policy" ? pol : lvl, names = S.metric === "policy" ? POLICY : LEVEL;
      html += `<div class="cats">${names.map((n, i) => `<div class="cat"><i style="background:${sc(i)}"></i>${n}</div>`).join("")}</div>`;
    }
    if (S.overlay === "pilots") {
      html += `<div class="sub"><h5>Documented AgriPV pilots</h5>
        <span><span class="dot" style="background:#d9a13b"></span>Commercial</span>&nbsp;&nbsp;&nbsp;
        <span><span class="dot" style="background:#3c6e8f"></span>Research / demo</span>
        <div class="note">Illustrative, not complete: ${pilots.length} sites with public sources; locations approximate. India had about 36 operational AgriPV projects (~37.5 MW) as of Aug 2025 (TERI).</div></div>`;
    }
    $("#legend").innerHTML = html;
    $$(".legend .cat[data-p]").forEach((c) => (c.onclick = () => { S.path = S.path === c.dataset.p ? "all" : c.dataset.p; update(); }));
  }

  function summary() {
    const vis = states.filter(visible);
    const regionTxt = S.region === "All" ? "All India" : S.region === "UT" ? "Union Territories" : S.region;
    const noConv = vis.filter((s) => s.pathway === "A" || s.pathway === "B").map((s) => s.name);
    $("#summary").innerHTML = `<b>${regionTxt}</b> · model: <b>${S.model === "sale" ? "purchase" : "lease"}</b> · ${vis.length} of ${states.length} states/UTs shown.
      Routes without a conversion order (stays agricultural or exempt): <b>${noConv.length}</b>${noConv.length ? " (" + noConv.join(", ") + ")" : ""}.
      Indicators are researcher-coded from the law explorer; this is not legal advice.`;
  }

  /* ---------- state guide: pathway, applicable rules, permission checklist ---------- */
  const KIND = { official: ["Official", "k-off"], "gazette copy": ["Gazette copy", "k-gaz"], secondary: ["Secondary", "k-sec"] };
  const docLinks = (s, compact) => (s.links && s.links.length)
    ? `<div class="doclinks">${s.links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener" title="${esc(l.label)} (${KIND[l.kind][0]})" onclick="event.stopPropagation()"><span class="kind ${KIND[l.kind][1]}">${KIND[l.kind][0]}</span>${compact ? "" : esc(l.label)}${compact ? esc(l.label.length > 38 ? l.label.slice(0, 36) + "…" : l.label) : ""} ↗</a>`).join("")}</div>`
    : `<div class="doclinks none">No official copy found online</div>`;

  const BUCKETS = [
    { id: "land", label: "Land use & conversion", test: /conver|land use|planning|zoning|clu|diversion|degraded|paddy|land records|land governance|land approval|land protection|land development|irrigation/i },
    { id: "tribal", label: "Tribal & customary land", test: /tribal|indigenous|customary|scheduled|community/i },
    { id: "transfer", label: "Transfer, lease & tenancy", test: /transfer|lease|tenan|mortgage|acquisition|jhum/i },
    { id: "ceiling", label: "Land ceiling", test: /ceiling/i },
    { id: "policy", label: "Policy, schemes & incentives", test: /solar|energy|agripv|policy|scheme/i },
    { id: "clear", label: "Building, water & other clearances", test: /water|building|height|environment|clearance|noc|heritage|forest|road|railway|defence|construction|municipal|electric|coastal|crz|wildlife|wetland|ecolog|public participation|constitutional/i },
    { id: "finance", label: "Finance & credit", test: /credit|financ|loan|subsid|tax/i },
  ];
  const bucketOf = (r) => (BUCKETS.find((b) => b.test.test(r.category || "")) ||
    (!r.category && BUCKETS.find((b) => b.test.test([r.act, r.requirement, r.implication].join(" ")))) || { id: "other" }).id;
  function grouped(s) {
    const rows = lawsBy.get(s.name) || [];
    const g = { other: [] };
    BUCKETS.forEach((b) => (g[b.id] = []));
    rows.forEach((r) => g[bucketOf(r)].push(r));
    return g;
  }
  function appliesTag(r) {
    const t = ((r.implication || "") + " " + (r.requirement || "")).toLowerCase();
    if (/only if developer buys|purchase|sale to|buys land/.test(t) && !/lease/.test(t)) return ["Purchase only", "tag-buy"];
    if (bucketOf(r) === "tribal" || /scheduled area|tribal/.test(t)) return ["Tribal / Scheduled Areas", "tag-tribal"];
    if (/lease/.test(t)) return ["Lease", "tag-lease"];
    if (bucketOf(r) === "policy") return ["Policy", "tag-policy"];
    return ["All projects", "tag-all"];
  }
  const refOf = (r) => [r.act, r.provision].filter(Boolean).join(", ");
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const DEV = {
    A: { status: "Agricultural, unchanged", app: "No conversion application", reversion: "Land stays agricultural throughout; nothing to reverse." },
    B: { status: "Not settled in law", app: "No permission needed for solar", reversion: "The law doesn't say what the land's status is after installation. Keep the exemption provision on file and records showing cultivation continues." },
    C: { status: "Non-agricultural (deemed)", app: "Intimation or one-time application", reversion: "Land is recorded as non-agricultural; no automatic reversion found, so returning it to farming needs a fresh application." },
    D: { status: "Non-agricultural (converted)", app: "Prior conversion / CLU order", reversion: "Land becomes non-agricultural on conversion; no reversion right found. Read the conversion order's conditions." },
    E: { status: "—", app: "Not practical", reversion: "Not applicable." },
  };

  function renderPathway(s) {
    const p = PATH[s.pathway], dv = DEV[s.pathway];
    const meter = (t, v, max, label) => `<div class="meter"><div class="t">${t}</div><div class="v">${label}</div><div class="track"><i style="width:${(v / max) * 100}%"></i></div></div>`;
    return `<div class="pathstrip">${Object.entries(PATH).map(([k, q]) => `<div class="ps ${k === s.pathway ? "on" : ""}" style="--c:${q.hex}"><span>${k}</span><em>${q.label}</em></div>`).join("")}</div>
      <div class="path-hero" style="--c:${p.hex}"><div class="ph-k">Applicable pathway</div><div class="ph-t">${p.label}</div><p>${p.desc}</p></div>
      <dl class="facts">
        <dt>What the developer files</dt><dd>${dv.app}</dd>
        <dt>Land status after commissioning</dt><dd>${dv.status}</dd>
        <dt>Key instrument</dt><dd>${esc(s.instrument)}${docLinks(s)}</dd>
        <dt>Legal basis</dt><dd><b>${esc(s.basis || "")}</b>${s.basis_note ? " — " + esc(s.basis_note) : ""}</dd>
        <dt>After the project</dt><dd>${esc(s.reversion || dv.reversion)}</dd>
      </dl>
      <p class="state-sum">${esc(s.summary)}</p>
      <div class="meters">
        ${meter("READINESS SCORE", score(s), 100, score(s) + " / 100")}
        ${meter("POLICY SUPPORT", s.policy, 3, POLICY[s.policy])}
        ${meter("TRIBAL RESTRICTION", s.tribal, 3, LEVEL[s.tribal])}
        ${meter((S.model === "sale" ? "PURCHASE" : "LEASE") + " RESTRICTION", transferOf(s), 3, LEVEL[transferOf(s)])}
      </div>`;
  }

  function renderRules(s) {
    const g = grouped(s);
    const list = [...BUCKETS, { id: "other", label: "Other" }].filter((b) => g[b.id].length);
    if (!list.length) return `<p class="empty">No rules catalogued yet.</p>`;
    return list.map((b) => `<div class="rgroup"><div class="rg-h">${b.label}<span>${g[b.id].length}</span></div>
      ${g[b.id].map((r) => { const [tg, cls] = appliesTag(r); return `<div class="law">
        <div class="law-top"><div class="c">${esc(r.category)}</div><span class="tag ${cls}">${tg}</span></div>
        <div class="a">${esc(r.act || "Practice / procedure")}${r.provision ? ` · <span class="prov">${esc(r.provision)}</span>` : ""}</div>
        <div class="r">${esc(r.requirement)}</div>
        ${r.implication ? `<div class="r"><b>For AgriPV:</b> ${esc(r.implication)}</div>` : ""}
        <div class="s">${r.authority ? `Authority: ${esc(r.authority)}` : ""}${r.source ? `<span class="${/secondary/i.test(r.source) ? "sec" : ""}"> · Source: ${esc(r.source)}</span>` : ""}</div></div>`; }).join("")}</div>`).join("");
  }

  function buildChecklist(s) {
    const g = grouped(s), sale = S.model === "sale";
    const refs = (rows, n = 3) => uniq(rows.map(refOf)).slice(0, n);
    const auth = (rows, fb) => uniq(rows.map((r) => r.authority))[0] || fb;
    const conv = g.land, pol = g.policy;
    const planning = conv.filter((r) => /planning|zoning|master plan|tcp|town/i.test((r.category || "") + (r.act || "")));
    const steps = [];
    const LINKS = { "lease-terms": ["lease", "Model lease agreement"], "lease-reg": ["lease", "Model lease, cl. 6"], grid: ["ppa", "Model PPA"] };
    const add = (phase, id, title, detail, who, rf, flag) => steps.push({ phase, id, title, detail, who, refs: rf || [], flag, link: AGREE && LINKS[id] });

    add("Site screening", "records", "Pull the land records and confirm the land class",
      "Get the record of rights, mutation history and village map from the revenue office. Confirm the plot is recorded as agricultural, who all the recorded owners are, and that it carries no mortgage, attachment or pending dispute.",
      "Tehsildar / revenue office");
    if (s.tribal > 0)
      add("Site screening", "tribal", "Check whether the plot is tribal land or in a Scheduled Area",
        s.tribal >= 3 ? "In this state, lease or sale of tribal land to a non-tribal developer is barred or void in large areas. Screen it out early: prefer non-tribal land, or a model where the tribal owner keeps title and control, and get Gram Sabha consent where required."
          : "Transfers or leases of tribal land to non-tribals need prior permission or are barred in notified areas. Confirm the owner's status and the area's notification before negotiating.",
        auth(g.tribal, "Collector / Sub-Divisional Officer"), refs(g.tribal), s.tribal >= 3 ? "warn" : "");
    if (planning.length || s.pathway === "B")
      add("Site screening", "zoning", "Check zoning or master-plan restrictions",
        "If the plot is in a planning area, controlled area or master-plan zone, the zoning must allow the use even where revenue-law conversion isn't needed.",
        auth(planning, "Town & Country Planning office"), refs(planning));

    if (sale) {
      add("Land rights", "buy-elig", "Confirm you're allowed to buy the land",
        "Check bars on non-agriculturists buying farmland, purchase permissions, time limits for starting the use, and whether the holding would cross the ceiling.",
        auth(g.transfer.concat(g.ceiling), "Collector"), refs(g.transfer.concat(g.ceiling), 4));
      add("Land rights", "buy-deed", "Execute and register the sale deed, then mutate the records",
        "Register the sale deed before the Sub-Registrar, pay stamp duty (check for a solar-policy waiver), and apply for mutation into the company's name.",
        "Sub-Registrar; Tehsildar for mutation", refs(pol.filter((r) => /stamp/i.test(r.requirement || "")), 2));
    } else {
      const leaseRows = g.transfer.filter((r) => /lease|tenan/i.test((r.category || "") + (r.requirement || "")));
      add("Land rights", "lease-terms", "Agree the lease with the farmer",
        "Match the lease term to project life (typically 25 years). Write in the farmer's right to keep cultivating, access for both parties, crop-loss and revenue sharing, and restoration of the land at the end. Check any state cap on lease length or bar on leasing to companies.",
        "Landowner; developer", refs(leaseRows), transferOf(s) >= 3 ? "warn" : "");
      add("Land rights", "lease-reg", "Register the lease deed and pay stamp duty",
        "A lease of more than one year must be registered (Registration Act 1908, s.17). Check whether the state solar policy waives stamp duty or registration fees on project leases.",
        "Sub-Registrar", ["Registration Act, 1908, s.17"].concat(refs(pol.filter((r) => /stamp|lease/i.test(r.requirement || "")), 2)));
    }

    const cRefs = refs(conv), cAuth = auth(conv, "Collector / SDO");
    if (s.pathway === "A") {
      add("Land use", "route", "Confirm the project qualifies for the no-conversion route",
        "The land stays agricultural only if the project meets the scheme or policy conditions, such as registration under the scheme, elevated or stilt mounting, and minimum area left under cultivation.",
        auth(pol, "State nodal agency"), refs(pol));
      add("Land use", "no-conv", "Keep cultivation going and keep the evidence",
        "Don't file a conversion application. Keep the scheme order or GR on file, and keep crop records and photographs showing farming continues under the panels.",
        "Developer; landowner", []);
    } else if (s.pathway === "B") {
      add("Land use", "exempt", "Document the exemption that applies",
        "Record the exact provision that exempts solar from conversion permission. Ask the revenue office to note it, or confirm it in writing, so a later inspection doesn't treat the plant as unauthorised non-agricultural use.",
        cAuth, cRefs);
    } else if (s.pathway === "C") {
      add("Land use", "deemed", "File the deemed-NA intimation or one-time application",
        "No discretionary conversion order is needed, but the deemed status usually has to be applied for or intimated, sometimes with a fee. Check whether the policy waives it.",
        cAuth, cRefs);
      add("Land use", "mutate", "Get the land record updated to non-agricultural",
        "Make sure the record of rights reflects the new status. Mismatched records cause trouble with lenders and later inspections.",
        "Tehsildar / revenue office", []);
    } else if (s.pathway === "D") {
      add("Land use", "conv-apply", "Apply for conversion / change of land use",
        "File the conversion (diversion / NA / CLU) application with the land records, site plan and project details. Pay the premium or conversion charge unless a solar policy waives it.",
        cAuth, cRefs);
      add("Land use", "conv-order", "Get the conversion order before construction",
        "Don't start work on site until the order is issued. Comply with any conditions, such as starting within a time limit, and have the records mutated.",
        cAuth, [], "warn");
    } else {
      add("Land use", "closed", "Stop: field-scale AgriPV isn't practical here",
        "Statutory bars or land scarcity rule out leasing or converting farmland for AgriPV. Look at degraded or government land, rooftop or canal-top solar, or wait for a policy change.",
        cAuth, cRefs, "stop");
    }

    if (pol.length)
      add("Policy & incentives", "nodal", "Register with the state nodal agency and claim incentives",
        "Register the project under the applicable policy or scheme, and claim land-related relief such as conversion-fee or stamp-duty waivers.",
        auth(pol, "State renewable energy agency"), refs(pol));
    add("Close-out", "end", "Plan what happens to the land after the project",
      s.reversion || DEV[s.pathway].reversion, "Developer; landowner", []);
    add("Outside this atlas", "grid", "Grid connectivity, PPA and electrical approvals",
      "Connectivity, the power purchase agreement and electrical-safety approvals are separate processes and not covered here.",
      "DISCOM / STU; Electrical Inspector", [], "info");
    return steps;
  }

  const ckKey = (s) => `agripv-checklist:${s.name}:${S.model}`;
  const ckLoad = (s) => { try { return JSON.parse(localStorage.getItem(ckKey(s)) || "{}"); } catch (e) { return {}; } };
  const ckSave = (s, v) => { try { localStorage.setItem(ckKey(s), JSON.stringify(v)); } catch (e) { /* storage off: keep in memory */ } };
  const ckMem = {};

  function renderChecklist(s, el) {
    const steps = buildChecklist(s);
    const done = Object.assign(ckLoad(s), ckMem[ckKey(s)] || {});
    const n = steps.filter((x) => x.flag !== "info").length, k = steps.filter((x) => x.flag !== "info" && done[x.id]).length;
    let phase = "";
    el.innerHTML = `<div class="ck-head"><div><b>${k} of ${n}</b> steps done <span class="muted">· ${S.model === "sale" ? "purchase" : "lease"} model</span></div>
        <div class="ck-btns"><button class="btn sm" data-a="dl">Download</button><button class="btn sm" data-a="print">Print</button><button class="btn sm ghost" data-a="reset">Reset</button></div></div>
      <div class="ck-bar"><i style="width:${n ? (k / n) * 100 : 0}%"></i></div>
      <ol class="ck">${steps.map((x, i) => {
        const ph = x.phase !== phase ? `<li class="ck-phase">${(phase = x.phase)}</li>` : "";
        return `${ph}<li class="ck-item ${done[x.id] ? "done" : ""} ${x.flag || ""}">
          <label><input type="checkbox" data-id="${x.id}" ${done[x.id] ? "checked" : ""} ${x.flag === "info" ? "disabled" : ""}>
          <span class="ck-n">${i + 1}</span><span class="ck-t">${esc(x.title)}</span></label>
          <div class="ck-d">${esc(x.detail)}</div>
          <div class="ck-meta"><span>Who: ${esc(x.who)}</span>${x.refs.length ? `<span>Rules: ${x.refs.map(esc).join("; ")}</span>` : ""}${x.link ? `<button class="linkbtn" data-goto="${x.link[0]}">${x.link[1]} →</button>` : ""}</div></li>`;
      }).join("")}</ol>
      <p class="note">This is a generic sequence built from the rules catalogued for ${esc(s.name)}. Check current procedure with the authority before filing. Not legal advice.</p>`;
    el.querySelectorAll("input[type=checkbox]").forEach((cb) => (cb.onchange = () => {
      const v = Object.assign(ckLoad(s), ckMem[ckKey(s)] || {}); v[cb.dataset.id] = cb.checked;
      ckMem[ckKey(s)] = v; ckSave(s, v); renderChecklist(s, el);
    }));
    el.querySelectorAll("[data-goto]").forEach((b) => (b.onclick = () => { AG.doc = b.dataset.goto; AG.q = ""; AG.st = s.name; show("agreements"); }));
    el.querySelector('[data-a="reset"]').onclick = () => { ckMem[ckKey(s)] = {}; ckSave(s, {}); renderChecklist(s, el); };
    el.querySelector('[data-a="print"]').onclick = () => { document.body.classList.add("print-ck"); el.classList.add("printing"); window.print(); el.classList.remove("printing"); document.body.classList.remove("print-ck"); };
    el.querySelector('[data-a="dl"]').onclick = () => {
      const md = [`# AgriPV permissions checklist: ${s.name}`, `Pathway: ${PATH[s.pathway].label} · Model: ${S.model === "sale" ? "purchase" : "lease"}`, ""]
        .concat(steps.map((x, i) => `- [${done[x.id] ? "x" : " "}] **${i + 1}. ${x.title}** (${x.phase})\n  ${x.detail}\n  Who: ${x.who}${x.refs.length ? `\n  Rules: ${x.refs.join("; ")}` : ""}`)).join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
      a.download = `AgriPV checklist ${s.name}.md`; a.click();
    };
  }

  /* drawer on the map */
  let drawerTab = "pathway";
  function select(name, zoomIn) {
    S.sel = name;
    const s = byName.get(name);
    if (zoomIn !== false) zoomTo(feats.filter((f) => s.geo.includes(f.properties.STNAME)));
    update();
  }
  function detail(s) {
    const d = $("#detail"); d.hidden = false;
    const n = (lawsBy.get(s.name) || []).length;
    d.innerHTML = `<div class="detail-head"><button class="x" aria-label="Close">×</button>
      <h3>${s.name}</h3><span class="badge" style="background:${PATH[s.pathway].hex}">${PATH[s.pathway].label}</span>
      <span class="muted" style="margin-left:8px">${s.region}</span>
      <div class="dtabs">
        <button data-t="pathway" class="${drawerTab === "pathway" ? "on" : ""}">Pathway</button>
        <button data-t="rules" class="${drawerTab === "rules" ? "on" : ""}">Applicable rules <span>${n}</span></button>
        <button data-t="check" class="${drawerTab === "check" ? "on" : ""}">Checklist</button>
      </div></div>
      <div class="detail-body" id="dbody"></div>
      <div class="detail-foot"><button class="btn full primary" id="openGuide">Open full state guide →</button></div>`;
    const body = d.querySelector("#dbody");
    if (drawerTab === "pathway") body.innerHTML = renderPathway(s);
    else if (drawerTab === "rules") body.innerHTML = renderRules(s);
    else renderChecklist(s, body);
    d.querySelectorAll(".dtabs button").forEach((b) => (b.onclick = () => { drawerTab = b.dataset.t; detail(s); }));
    d.querySelector(".x").onclick = () => { S.sel = null; d.hidden = true; update(); };
    d.querySelector("#openGuide").onclick = () => show("guide");
  }

  /* full-page state guide */
  $("#guideState").innerHTML = states.map((s) => s.name).sort().map((n) => `<option>${n}</option>`).join("");
  $("#guideState").onchange = (e) => { S.sel = e.target.value; renderGuide(); writeHash(); };
  $("#guideModel").onchange = (e) => { S.model = e.target.value; syncControls(); renderGuide(); writeHash(); };
  function renderGuide() {
    if (!S.sel) S.sel = "Andhra Pradesh";
    const s = byName.get(S.sel);
    $("#guideState").value = s.name; $("#guideModel").value = S.model;
    $("#guideTitle").innerHTML = `${s.name} <span class="badge" style="background:${PATH[s.pathway].hex}">${PATH[s.pathway].label}</span>`;
    $("#gPath").innerHTML = renderPathway(s);
    $("#gRules").innerHTML = renderRules(s);
    renderChecklist(s, $("#gCheck"));
  }

  /* ---------- model agreements ---------- */
  const AG = { doc: "lease", q: "", st: null };
  const RECITAL = {
    A: (s) => `(b) The Parties record that, under ${s.instrument}, the Schedule Property shall continue to be classified and used as agricultural land and no conversion for non-agricultural purposes is required, provided the Power Plant is installed on elevated/stilt structures and not less than ______ % of the Schedule Property remains under cultivation. The Lessee shall comply with the conditions of the scheme or policy, and the Lessor shall continue cultivation as set out in Clause ______.`,
    B: (s) => `(b) The Parties record that, under ${s.instrument}, no permission for conversion or change of land use is required for using the Schedule Property for a solar power plant. The Lessee shall, at its cost, obtain written confirmation of this from the competent revenue authority and confirm that local zoning permits the use. The Lessor shall continue cultivation as set out in Clause ______.`,
    C: (s) => `(b) At the request and cost of the Lessee, the Lessor shall submit the application or intimation required under ${s.instrument} so that the portion of the Schedule Property used for the Power Plant is deemed non-agricultural. Any fee shall be borne by the Lessee unless waived. The Lessee shall have the land records updated, and on expiry or termination shall, at the Lessor's request, apply to restore agricultural classification.`,
    D: (s) => `(b) The Lessor shall apply under ${s.instrument} for conversion/change of land use of the portion of the Schedule Property required for the Power Plant. The Lessee shall bear the conversion charges and shall not begin construction until the conversion order is issued. This Lease is conditional on the order being granted within ______ months of execution, failing which either Party may terminate without liability.`,
    E: (s) => `Field-scale AgriPV is not practical under the current rules in ${s.name} (${s.instrument}). Take legal advice before drafting a lease here.`,
  };
  const blanks = (t) => esc(t).replace(/_{3,}/g, '<span class="blank">______</span>');
  const hl = (html, q) => q ? html.replace(new RegExp("(" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "gi"), "<mark>$1</mark>") : html;
  const pdfLink = (p, label) => `<a class="pg" href="${AGREE.source}#page=${p}" target="_blank" rel="noopener">${label || "p. " + p}</a>`;

  function renderAgreements() {
    const el = $("#agreementsPage"); if (!AGREE) { el.innerHTML = "<p>Agreements data missing.</p>"; return; }
    if (!AG.st) AG.st = S.sel || "Gujarat";
    const doc = AGREE.docs.find((d) => d.id === AG.doc);
    const nav = `<aside class="card ag-nav">
      <div class="group-label">MODEL AGREEMENTS</div>
      ${AGREE.docs.map((d) => `<button class="ag-doc ${AG.doc === d.id ? "on" : ""}" data-doc="${d.id}"><b>${d.title}</b><span>${d.parties[0].split(" (")[0]} ⇄ ${d.parties[1].split(",")[0].split(" (")[0]}</span><em>${d.annex} · pp. ${d.pages[0]}–${d.pages[1]}</em></button>`).join("")}
      <button class="ag-doc ${AG.doc === "related" ? "on" : ""}" data-doc="related"><b>Related arrangements</b><span>Rent routing, guarantees, feeder-level leases</span><em>Described in the guidelines, no template</em></button>
      ${doc ? `<div class="group-label" style="margin-top:16px">CONTENTS</div><ol class="ag-toc">${doc.sections.map((s, i) => `<li><a href="#ag-s${i}" data-sec="${i}">${esc(s.heading.replace(/^ARTICLE (\d+)\s*:\s*/, "Art. $1 · "))}</a></li>`).join("")}</ol>` : ""}
    </aside>`;
    let main;
    if (!doc) {
      main = `<div class="ag-main"><div class="card ag-head"><div class="annex">PM-KUSUM guidelines</div><h2>Related arrangements</h2>
        <p>Arrangements the guidelines describe without a model text. Draft these case by case.</p></div>
        <div class="rel-grid">${AGREE.related.map(([t, ref, d]) => `<div class="card rel"><div class="c">${esc(ref)}</div><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join("")}</div></div>`;
    } else {
      const st = byName.get(AG.st);
      const helper = doc.id === "lease" ? `<div class="card ag-helper">
          <div class="ah-h"><div><div class="annex">STATE DRAFTING HELPER</div><h3>Recital II(b): land conversion</h3></div>
          <select id="agState">${states.map((s) => s.name).sort().map((n) => `<option ${n === AG.st ? "selected" : ""}>${n}</option>`).join("")}</select></div>
          <p class="muted">The model says this clause is "to be modified as per State Policy". Suggested wording for <b>${st.name}</b>, which is on the <span class="chip" style="background:${PATH[st.pathway].hex}">${PATH[st.pathway].label}</span> pathway:</p>
          <blockquote id="recital">${blanks(RECITAL[st.pathway](st))}</blockquote>
          <div class="ah-f"><span class="muted">Drafting aid only. Check the provision and get legal review.</span><button class="btn sm" id="copyRecital">Copy wording</button></div></div>` : "";
      main = `<div class="ag-main">
        <div class="card ag-head"><div class="annex">${doc.annex} · PM-KUSUM Component A</div><h2>${doc.title}</h2>
          <div class="parties"><span>${doc.parties[0]}</span><i>⇄</i><span>${doc.parties[1]}</span></div>
          <p>${esc(doc.basis)}</p>
          <div class="ag-btns">${pdfLink(doc.pages[0], `Open official scan (pp. ${doc.pages[0]}–${doc.pages[1]})`)}<button class="btn sm" id="agDl">Download text</button><button class="btn sm" id="agCopy">Copy text</button></div></div>
        <div class="ag-grid">
          <div class="card ag-card"><div class="gcol-h"><span>1</span>Key terms</div><table class="kt">${doc.keyterms.map(([k, v, r]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td><td class="ref">${esc(r)}</td></tr>`).join("")}</table></div>
          <div class="card ag-card"><div class="gcol-h"><span>2</span>Notes for AgriPV</div><ol class="notes">${doc.notes.map(([t, d]) => `<li><b>${esc(t)}</b><p>${esc(d)}</p></li>`).join("")}</ol></div>
        </div>
        ${helper}
        <div class="card ag-text"><div class="gcol-h"><span>3</span>Full text<input id="agSearch" placeholder="Search this agreement…" value="${esc(AG.q)}"></div>
          <div class="ocr-note">Transcribed by OCR from the scanned annexure and lightly cleaned. Blanks to fill are <span class="blank">highlighted</span>. Check against the official scan before use.</div>
          <div id="agBody"></div></div>
      </div>`;
    }
    el.innerHTML = `<div class="page-head"><div><h1>Model agreements</h1><p>Model contracts from MNRE's PM-KUSUM guidelines for a farmer–developer–DISCOM project.</p></div></div><div class="ag-wrap">${nav}${main}</div>`;
    el.querySelectorAll(".ag-doc").forEach((b) => (b.onclick = () => { AG.doc = b.dataset.doc; AG.q = ""; renderAgreements(); el.scrollTop = 0; }));
    el.querySelectorAll(".ag-toc a").forEach((a) => (a.onclick = (e) => { e.preventDefault(); document.getElementById("ag-s" + a.dataset.sec)?.scrollIntoView({ behavior: "smooth", block: "start" }); }));
    if (!doc) return;
    renderAgText(doc);
    $("#agSearch").oninput = (e) => { AG.q = e.target.value.trim(); renderAgText(doc); };
    const plain = () => [doc.title, `${doc.annex}, MNRE PM-KUSUM guidelines`, ""].concat(doc.sections.flatMap((s) => ["", s.heading].concat(s.paras.map((p) => p.text)))).join("\n");
    $("#agDl").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([plain()], { type: "text/plain" })); a.download = `${doc.title}.txt`; a.click(); };
    $("#agCopy").onclick = () => navigator.clipboard?.writeText(plain()).then(() => toast("Agreement text copied"));
    if ($("#agState")) {
      $("#agState").onchange = (e) => { AG.st = e.target.value; renderAgreements(); document.querySelector(".ag-helper")?.scrollIntoView({ block: "center" }); };
      $("#copyRecital").onclick = () => navigator.clipboard?.writeText($("#recital").textContent).then(() => toast("Wording copied"));
    }
  }
  function renderAgText(doc) {
    const q = AG.q;
    let hits = 0;
    const html = doc.sections.map((s, i) => {
      const ps = s.paras.filter((p) => !q || p.text.toLowerCase().includes(q.toLowerCase()) || s.heading.toLowerCase().includes(q.toLowerCase()));
      if (q && !ps.length) return "";
      hits += ps.length;
      return `<section id="ag-s${i}"><h4><span>${hl(esc(s.heading), q)}</span>${pdfLink(s.page)}</h4>${ps.map((p) => {
        const t = p.text, cls = /^(\(?[a-z]{1,3}\)|\(?[ivx]+[\.\)])/.test(t) ? "sub" : /^\d+\.\d+\.\d+/.test(t) ? "sub" : "";
        return `<p class="${cls}">${hl(blanks(t), q)}</p>`;
      }).join("")}</section>`;
    }).join("");
    $("#agBody").innerHTML = (q ? `<div class="hits">${hits} paragraph${hits === 1 ? "" : "s"} match "${esc(q)}"</div>` : "") + html;
  }

  /* ---------- compare ---------- */
  let cmpSort = { k: "score", dir: -1 };
  const cmpCols = [
    ["name", "State / UT"], ["region", "Region"], ["pathway", "Pathway"], ["score", "Score"],
    ["tribal", "Tribal"], ["transfer", "Lease/Purchase"], ["policy", "Policy"], ["nLaws", "Rules"], ["instrument", "Key instrument & documents"],
  ];
  function renderCompare() {
    const q = ($("#cmpSearch").value || "").toLowerCase();
    const val = (s, k) => k === "score" ? score(s) : k === "transfer" ? transferOf(s) : k === "pathway" ? "ABCDE".indexOf(s.pathway) : s[k];
    const rows = states.filter((s) => s.name.toLowerCase().includes(q))
      .sort((a, b) => { const x = val(a, cmpSort.k), y = val(b, cmpSort.k); return (x > y ? 1 : x < y ? -1 : 0) * cmpSort.dir; });
    $("#cmpTable").innerHTML = `<thead><tr>${cmpCols.map(([k, l]) => `<th data-k="${k}">${l}${cmpSort.k === k ? (cmpSort.dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((s) => `<tr data-n="${s.name}"><td><b>${s.name}</b></td><td>${s.region}</td>
        <td><span class="chip" style="background:${PATH[s.pathway].hex}">${PATH[s.pathway].label}</span></td>
        <td><div class="scorebar"><i style="width:${score(s) * 0.7}px"></i><b>${score(s)}</b></div></td>
        <td>${LEVEL[s.tribal]}</td><td>${LEVEL[transferOf(s)]}</td><td>${POLICY[s.policy]}</td><td class="num">${s.nLaws}</td>
        <td style="min-width:300px;color:#5f6b64">${esc(s.instrument)}${docLinks(s, true)}</td></tr>`).join("")}</tbody>`;
    $$("#cmpTable th").forEach((th) => (th.onclick = () => { const k = th.dataset.k; cmpSort = { k, dir: cmpSort.k === k ? -cmpSort.dir : (k === "name" || k === "region" ? 1 : -1) }; renderCompare(); }));
    $$("#cmpTable tbody tr").forEach((tr) => (tr.onclick = () => { show("dashboard"); select(tr.dataset.n, true); }));
  }
  $("#cmpSearch").oninput = renderCompare;

  /* ---------- law explorer ---------- */
  const cats = [...new Set(laws.map((l) => (l.category || "").split(/[\/–-]/)[0].trim()).filter(Boolean))].sort();
  $("#lawState").innerHTML += states.map((s) => s.name).sort().map((n) => `<option>${n}</option>`).join("");
  $("#lawCat").innerHTML += cats.map((c) => `<option>${c}</option>`).join("");
  function srcCell(l) {
    if (l.url) {
      const k = l.kind === "official" ? "k-off" : l.kind === "gazette copy" ? "k-gaz" : "k-sec";
      return `<a class="doclink ${k}" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.source || "Official text")} ↗</a>${l.act_inferred ? '<div class="muted" style="font-size:11px">Instrument identified from context</div>' : ""}`;
    }
    if (l.kind === "none") return '<span class="muted" style="font-style:italic">No official text linked</span>';
    return `<span style="${/secondary|news|note|\(20\d\d\)/i.test(l.source || "") ? "color:#a5631c;font-style:italic" : "color:#6a5c5e"}">${esc(l.source || "")}</span>`;
  }
  function renderLaws() {
    const st = $("#lawState").value, cat = $("#lawCat").value, q = $("#lawSearch").value.toLowerCase();
    const rows = laws.filter((l) => (!st || l.state === st) && (!cat || (l.category || "").startsWith(cat)) &&
      (!q || Object.values(l).join(" ").toLowerCase().includes(q)));
    $("#lawCount").textContent = `${rows.length} of ${laws.length} rules, Acts and policy provisions`;
    $("#lawTable").innerHTML = `<thead><tr><th>State / UT</th><th>Category</th><th>Act / rule</th><th>Basis</th><th>Scope</th><th>Provision</th><th>Requirement / effect</th><th>Authority</th><th>Implication</th><th>Source</th></tr></thead>
      <tbody>${rows.slice(0, 400).map((l) => `<tr data-n="${l.state}"><td><b>${l.state}</b></td><td>${l.category || ""}</td><td>${l.act || ""}</td><td>${l.basis || ""}</td><td>${l.scope || ""}</td><td>${l.provision || ""}</td>
      <td style="min-width:280px">${l.requirement || ""}</td><td>${l.authority || ""}</td><td>${l.implication || ""}</td>
      <td style="min-width:180px">${srcCell(l)}</td></tr>`).join("")}</tbody>`;
    $$("#lawTable tbody tr").forEach((tr) => (tr.onclick = () => { show("dashboard"); select(tr.dataset.n, true); }));
  }
  ["#lawState", "#lawCat"].forEach((q) => ($(q).onchange = renderLaws));
  $("#lawSearch").oninput = renderLaws;
  renderLaws();

  /* ---------- static pages ---------- */
  $("#pathwaysPage").innerHTML = `<h1>Land conversion pathways for AgriPV</h1>
    <p>From a developer's point of view, the first question in any state is whether placing solar on farmland forces a change in the land's legal classification. Each state is placed on one of five pathways.</p>
    <div class="card" style="padding:14px 18px;margin-top:12px;background:var(--green-100)">
      <b>National guidance vs state law.</b> MNRE's <i>Agri-Photovoltaics Policy Handbook for India</i> (October 2026) recommends that AgriPV land keep its agricultural classification, with no conversion required or permitted, and that crop yield stay at or above 80% of the open-field baseline. The handbook is advisory: its own disclaimer says statutory provisions prevail, and land is a state subject. Its no-reclassification condition can be met lawfully only where a state has no conversion order, i.e. ${states.filter((s) => s.pathway === "A" || s.pathway === "B").length} of ${states.length} states/UTs (pathways A and B), and even there the land's recorded status after installation is not always settled. On pathway C, solar use makes the land non-agricultural automatically.
    </div>
    <div class="path-grid" style="margin-top:16px">${Object.entries(PATH).map(([k, p]) => {
      const list = states.filter((s) => s.pathway === k);
      return `<div class="card path-card" style="border-left-color:${p.hex}"><h3>${p.label}</h3><div class="n">${list.length} states/UTs</div><p>${p.desc}</p>
        <div class="states">${list.map((s) => `<button data-n="${s.name}">${s.name}</button>`).join("")}</div></div>`;
    }).join("")}</div>
    <div class="callout"><h3>Case note: Andhra Pradesh after the NALA repeal</h3>
      <ul><li>The AP Agricultural Land (Conversion for Non-Agricultural Purposes) Act, 2006 was repealed by Act 20 of 2025, deemed effective 3 Sep 2025.</li>
      <li>The s.3(7) clause that reconverted land to agriculture after project closure applied only to APGECL solar land, and was repealed with the Act.</li>
      <li>Gram Panchayats now levy a conversion fee under the Panchayat Raj Act s.60(3)(vi); ULBs and development authorities handle urban areas.</li>
      <li>ICE Policy 2024 s.5.3(d): clean-energy land gets deemed non-agricultural status on a one-time application, with the fee waived, and no reversion clause.</li></ul></div>
    <div class="callout"><h3>Watch list</h3>
      <ul><li><b>Odisha:</b> Agri-PV Policy 2026 announced (land stays agricultural, at least 90% cultivated) but not yet notified.</li>
      <li><b>Gujarat:</b> the no-conversion route is tied to PM-KUSUM-A stilt plants; check whether the 2025 Integrated RE Policy changes the 2023 deemed-NA GR.</li>
      <li><b>Uttar Pradesh:</b> whether a s.80 declaration is needed for s.94 solar leases is unclear.</li>
      <li><b>Goa:</b> the s.30 NA exemption does not override Regional Plan zoning.</li></ul></div>`;
  $$("#pathwaysPage .states button").forEach((b) => (b.onclick = () => { show("dashboard"); select(b.dataset.n, true); }));

  $("#methodPage").innerHTML = `<h1>Methodology</h1>
    <p>The atlas combines a catalogue of state land laws with five researcher-coded indicators per state, drawn from four legal layers: land-use conversion, transfer and lease, tribal and scheduled-area land, and solar/AgriPV policy. Indicators are judgments drawn from the catalogue and are editable in <code>data/states.json</code>.</p>
    <h2>Indicators</h2>
    <ul><li><b>Conversion pathway</b> (A–E): whether AgriPV forces the land out of agricultural classification. Points: A 100, B 75, C 55, D 25, E 0.</li>
    <li><b>Tribal / scheduled-area restriction</b> (0–3): extent of bars on transfer or lease of tribal land to non-tribal developers (CNT/SPT, LTR 1/70, s.165(6), s.73AA, customary tenure in the North-East).</li>
    <li><b>Lease restriction</b> and <b>purchase restriction</b> (0–3): limits on leasing farmland to a company, or on a non-agriculturist buying it (s.63-type bars, s.118 HP; ceiling laws count towards the purchase score only). The developer-model lever picks which one counts.</li>
    <li><b>AgriPV policy support</b> (0–3): none; general RE policy only; policy mentions agrivoltaics; dedicated AgriPV route (e.g. Gujarat KUSUM-A stilt GR, Delhi scheme; an announced but un-notified policy such as Odisha’s counts as “mentions agrivoltaics”).</li></ul>
    <h2>Readiness score</h2>
    <p>Score = Σ (weight × indicator on a 0–100 scale) ÷ Σ weights, a weighted arithmetic mean (OECD/JRC Handbook on Constructing Composite Indicators, 2008). Restrictions are inverted so that fewer barriers score higher. Default weights: pathway 50, tribal 20, transfer/lease 20, policy 10. Change them in the side panel; the link you copy keeps your settings.</p>
    <p><b>Why these weights.</b> The pathway is the first legal gate, so it carries half. Tribal and transfer/lease restrictions limit who may hold the land and get equal weight. Policy gets the least because a policy cannot override a statute: it only shapes how a route that the law already allows is implemented.</p>
    <p><b>Sensitivity.</b> Rankings are stable: against the default, equal weights give a Spearman rank correlation of 0.98 with the default ranking, and 1,000 random weightings a median of 0.97 (5th percentile 0.93, lowest 0.89). Treat the score as a screening aid; the pathway classification carries the argument.</p>
    <h2>Land ceilings</h2>
    <p>Ceiling laws cap how much agricultural land one person or company may own. They are catalogued in the law explorer (17 states) but are not a separate indicator. They raise only the <b>purchase</b> restriction, because a developer who leases a Handbook-sized plot (up to 2 MW in the plains, roughly 8–10 acres) does not acquire a holding. With the default lease model, no score depends on them; switch the developer model to Purchase to see their effect.</p>
    <p>Two points remain open. Some ceiling Acts may count land held as a lessee towards the holding, which would bring large leased portfolios within the ceiling; this has not been checked Act by Act. Several exemptions also apply only to land put to industrial or non-agricultural use (for example Maharashtra s.47(1)(c), Karnataka s.109, Tamil Nadu s.37A), so AgriPV land that stays agricultural may not qualify. Rajasthan's s.17 is the only solar-specific exemption found.</p>
    <h2>Legal basis</h2>
    <p>Every rule is tagged by the instrument it rests on: Act, rules, government order or notification, policy, scheme, announced policy, or instrument not named. Executive instruments count towards a pathway, with the statutory power recorded where found. Announced policies are recorded but do not change a pathway; Odisha therefore stays on D until its Agri-PV Policy 2026 is notified. Six of the eleven states on pathways A–C rely on a government order, policy or scheme rather than a statute.</p>
    <p>Rules are also tagged <b>Core</b> (bearing directly on the developer–farmer land transaction) or <b>Supporting</b> (context such as credit, water or forest rules).</p>
    <h2>Permissions checklist</h2>
    <p>Each state's checklist is assembled from a fixed sequence (site screening → land rights → land use → policy registration → close-out). Each step is switched on or off by the state's pathway, the developer model and its tribal-land rating, and carries the rules catalogued for that state in the matching group. Ticks are saved in your browser only.</p>
    <h2>Limits</h2>
    <ul><li>The score is a screening aid, not a legal opinion. Read the underlying rules and check the gazette text before acting.</li>
    <li>Rows for Delhi, the Himalayan states, the North-East, J&amp;K, Ladakh, Odisha and West Bengal come from the author's original dataset; rows for the other 21 states/UTs were researched and verified in December 2026.</li>
    <li>Ceiling laws are not catalogued for every state/UT, and are not scored.</li>
    <li>Pilot-site pins are illustrative and approximately located.</li></ul>`;

  const srcs = [...new Set(laws.map((l) => l.source).filter(Boolean).flatMap((s) => s.split(/;\s*/)))].sort();
  $("#sourcesPage").innerHTML = `<h1>Data &amp; sources</h1>
    <h2>Files</h2>
    <ul><li><code>data/laws.json</code>: ${laws.length} rule rows (also in <code>data/Understanding_State_Barriers_all_states.xlsx</code>).</li>
    <li><code>data/states.json</code>: coded indicators, key instrument and summary per state/UT.</li>
    <li><code>data/pilots.json</code>: documented pilot sites with source links.</li>
    <li><code>data/agreements.json</code>: model lease and PPA (Annexures I–II), OCR-transcribed from <code>data/PM-KUSUM_guidelines_MNRE.pdf</code>.</li>
    <li><code>data/india_states.geojson</code>: state boundaries, simplified from <a href="https://github.com/datta07/INDIAN-SHAPEFILES" target="_blank" rel="noopener">datta07/INDIAN-SHAPEFILES</a>.</li></ul>
    <h2>Key instrument links</h2>
    <p>Each state's key instrument links to its text. <b>Official</b> means a government or India Code site; <b>Gazette copy</b> means a reproduction of the gazetted text (mostly PRS Legislative Research); <b>Secondary</b> is used only where no government copy was found online. No copy was found for Chandigarh or Ladakh. Links were checked in December 2026.</p>
    <h2>Context references</h2>
    <ul><li>TERI, <a href="https://teriin.org/project/agri-pv-india" target="_blank" rel="noopener">Agri-PV in India</a>: 36 operational projects, ~37.54 MW (Aug 2025).</li>
    <li>GIZ / MNRE, <a href="https://energyforum.in/fileadmin/india/media_elements/publications/20240502_AgriPV_in_India/Agrivoltaics_in_India.pdf" target="_blank" rel="noopener">Agrivoltaics in India</a> (Jan 2024): technical potential 3,156–13,803 GWp.</li>
    <li>MNRE, <i>Agri-Photovoltaics Policy Handbook for India</i>, V1.0 (October 2026), with NISE, ICAR, BIS, IIT Roorkee and the India Agrivoltaics Alliance. Advisory guidance: no change in land-use classification; yield ≥ 80% of baseline; ≥ 3 m clearance; farmer rights to land ownership and cultivation across all business models; registered lease with indexed rent; decommissioning and restoration plan; proposed "AgriPV Mark" project certification.</li>
    <li>IISD / CUTS, <a href="https://www.iisd.org/publications/report/agrivoltaics-in-india" target="_blank" rel="noopener">Agrivoltaics in India: challenges and opportunities for scale-up</a> (2023).</li>
    <li>Pilot sources: ${pilots.map((p) => `<a href="${p.src}" target="_blank" rel="noopener">${p.name}</a>`).join(", ")}.</li></ul>
    <h2>Sources cited in the rule catalogue (${srcs.length})</h2>
    <p>Orange italic entries in the law explorer are secondary sources.</p>
    <ul>${srcs.map((s) => `<li>${s}</li>`).join("")}</ul>`;

  /* ---------- csv / hash / toast ---------- */
  function downloadCsv() {
    const head = ["state", "region", "pathway", "pathway_label", "readiness_score", "tribal_0_3", "lease_0_3", "purchase_0_3", "policy_0_3", "rules_catalogued", "key_instrument", "document_links", "summary"];
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [head.join(",")].concat(states.map((s) => [s.name, s.region, s.pathway, PATH[s.pathway].label, score(s), s.tribal, s.lease, s.sale, s.policy, s.nLaws, s.instrument, (s.links || []).map((l) => `${l.label} [${l.kind}]: ${l.url}`).join(" | "), s.summary].map(esc).join(",")));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `agripv_state_atlas_${S.model}.csv`; a.click();
  }
  function writeHash() {
    const p = new URLSearchParams({ v: S.view, m: S.metric, r: S.region, d: S.model, p: S.path, min: S.min, o: S.overlay,
      w: [S.w.pathway, S.w.tribal, S.w.transfer, S.w.policy].join("-") });
    if (S.sel) p.set("s", S.sel);
    history.replaceState(null, "", "#" + p.toString());
  }
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    if (!p.size) return;
    S.view = p.get("v") || S.view; S.metric = p.get("m") || S.metric; S.region = p.get("r") || S.region;
    S.model = p.get("d") || S.model; S.path = p.get("p") || S.path; S.min = +(p.get("min") || 0); S.overlay = p.get("o") || S.overlay;
    const w = (p.get("w") || "").split("-").map(Number);
    if (w.length === 4 && w.every((x) => !isNaN(x))) S.w = { pathway: w[0], tribal: w[1], transfer: w[2], policy: w[3] };
    if (p.get("s") && byName.has(p.get("s"))) S.sel = p.get("s");
  }
  function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("show"); setTimeout(() => el.classList.remove("show"), 1800); }

  show(S.view);
  resize();
})();
