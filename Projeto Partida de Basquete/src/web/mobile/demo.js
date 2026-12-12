/* Fantasy Basquete — modo demo (sem servidor).
 * Responde às chamadas /api/fantasy dentro do navegador, com as mesmas regras do backend
 * (src/fantasy/rules.py e service.py). As rodadas vêm de demo-data.json, gerado pelo simulador
 * real (tools/export_demo.py). Tudo fica salvo no localStorage do aparelho.
 * Ativo em *.github.io, com ?demo na URL ou com window.FANTASY_DEMO = true. */
"use strict";
(() => {
  const params = new URLSearchParams(location.search);
  const ON = window.FANTASY_DEMO === true || params.has("demo") || /\.github\.io$/.test(location.hostname);
  if (!ON || window.FANTASY_API) return;
  window.FANTASY_DEMO = true;
  // primeira visita: entra direto como visitante (o app lê o token antes de carregar os dados)
  const GUEST = "demo-guest";
  if (!localStorage.getItem("fb_token") && !localStorage.getItem("fb_demo_left")) localStorage.setItem("fb_token", GUEST);

  // ---------- regras (iguais a rules.py) ----------
  const CAPTAIN = 1.5, START = 100, MIN_PRICE = 1;
  const STARTERS = ["PG", "SG", "SF", "PF", "C"], BENCH = ["B1", "B2", "B3"];
  const SCORING = { pts: 1, reb: 1.2, ast: 1.5, stl: 3, blk: 3, tov: -1, fg3m: 0.5, dd: 2, td: 3 };
  const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100;
  const expected = (price, avg, games) => {
    const byPrice = price * 2.5;
    if (games <= 0) return byPrice;
    const w = Math.min(0.7, 0.2 + games * 0.1);
    return w * avg + (1 - w) * byPrice;
  };
  const nextPrice = (price, points, avg, games, played) => {
    let change = played ? (points - expected(price, avg, games)) * 0.08 : -0.03 * price;
    if (played) change = Math.max(-0.12 * price, Math.min(0.12 * price, change));
    return r2(Math.max(MIN_PRICE, price + change));
  };

  // ---------- dados ----------
  const KEY = "fb_demo_v1";
  let DATA = null, DB = null;
  const BOTS = [
    ["lucas.b", "Garrafão FC"], ["ana_hoops", "Cesta Certa"], ["rafa23", "Rafa Ballers"], ["bia.dunk", "Enterrada Total"],
    ["joao_pg", "Armadores do Sertão"], ["mari.c", "Tocos & Rebotes"], ["pedro3pts", "Chuá Clube"], ["leo.mvp", "Leo MVP"],
    ["carla_b", "Triplo-Duplo"], ["davi.nba", "Davi Splash"], ["gabi_fc", "Fast Break"],
  ];
  let seed = 304;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

  function save() { localStorage.setItem(KEY, JSON.stringify(DB)); }
  const L = () => DATA.rounds.length;
  const roundData = (idx) => DATA.rounds[idx % L()];
  const roundNumber = (idx) => (idx < L() ? DATA.rounds[idx].number : idx + 1);
  const roundLabel = (idx) => (idx < L() ? DATA.rounds[idx].label : "Rodada " + (idx + 1));
  const player = (id) => DATA.byId[id];

  function fresh() {
    DB = { cur: 0, nextId: 1, users: [], tokens: {}, prices: {}, lineups: {}, history: {}, leagues: [] };
    for (const p of DATA.players) DB.prices[p.id] = { price: p.price, avg: 0, games: 0, last: 0, variation: 0 };
    for (const [u, t] of BOTS) DB.users.push({ id: DB.nextId++, username: u, team_name: t, pw: "", email: null, balance: START, total: 0, bot: true });
    DB.leagues.push({ id: 1, name: "Liga dos Amigos", code: "AMIGOS", owner: DB.users[0].id, members: DB.users.slice(0, 8).map((u) => u.id) });
    for (let i = 0; i < 1; i++) processRound(); // já começa com rodadas disputadas
  }

  // ---------- escalação dos bots ----------
  function botLineup(u, idx) {
    const status = roundData(idx).status;
    const pool = DATA.players.filter((p) => status[p.id] !== "lesionado");
    let budget = u.balance, slots = {}, used = new Set();
    const pick = (cands, reserve) => {
      const ok = cands.filter((p) => !used.has(p.id) && DB.prices[p.id].price <= budget - reserve);
      if (!ok.length) return null;
      ok.sort((a, b) => DB.prices[b.id].price - DB.prices[a.id].price);
      const p = ok[Math.floor(rand() * Math.min(ok.length, 6))];
      used.add(p.id); budget -= DB.prices[p.id].price; return p;
    };
    const cheap = Math.min(...DATA.players.map((p) => DB.prices[p.id].price));
    const order = STARTERS.slice().sort(() => rand() - 0.5);
    order.forEach((pos, i) => {
      const left = order.length - i - 1 + BENCH.length;
      const p = pick(pool.filter((q) => q.position === pos), left * (cheap + 1.5)) || pick(pool.filter((q) => q.position === pos), 0);
      if (p) slots[pos] = p.id;
    });
    if (Object.keys(slots).length < 5) return;
    BENCH.forEach((b) => { const p = pick(pool.filter((q) => DB.prices[q.id].price < 6), 0); if (p) slots[b] = p.id; });
    const captain = STARTERS.map((s) => slots[s]).sort((a, b) => DB.prices[b].price - DB.prices[a].price)[0];
    DB.lineups[u.id + ":" + idx] = { slots, captain_id: captain, prices: Object.fromEntries(Object.values(slots).map((id) => [id, DB.prices[id].price])) };
  }

  // ---------- processamento da rodada (igual a process_round) ----------
  function processRound() {
    const idx = DB.cur, rd = roundData(idx), number = roundNumber(idx);
    for (const u of DB.users) if (u.bot && !DB.lineups[u.id + ":" + idx]) botLineup(u, idx);
    const playing = new Set(rd.teams), sc = rd.scores, res = {};
    for (const p of DATA.players) {
      if (!playing.has(p.team)) continue;
      const pr = DB.prices[p.id], s = sc[p.id], played = !!s && s[1] > 0, pts = s ? s[0] : 0;
      const before = pr.price, after = nextPrice(before, pts, pr.avg, pr.games, played);
      if (played) { pr.avg = (pr.avg * pr.games + pts) / (pr.games + 1); pr.games += 1; }
      pr.last = pts; pr.variation = r2(after - before); pr.price = after;
      res[p.id] = { points: pts, minutes: s ? s[1] : 0, before, after };
      (DB.history[p.id] = DB.history[p.id] || []).push({ round: number, points: pts, minutes: s ? s[1] : 0, scout: s ? s[2] : {}, price_before: before, price_after: after });
    }
    for (const u of DB.users) {
      const lu = DB.lineups[u.id + ":" + idx];
      if (!lu) continue;
      const played = (id) => res[id] && res[id].minutes > 0;
      const counted = new Set(), out = {};
      for (const slot of STARTERS) {
        const id = lu.slots[slot];
        if (played(id)) { counted.add(slot); continue; }
        const cands = BENCH.filter((b) => lu.slots[b] && !counted.has(b) && played(lu.slots[b]));
        const same = cands.filter((b) => player(lu.slots[b]).position === slot);
        const sub = (same.length ? same : cands)[0];
        if (sub) counted.add(sub);
      }
      let total = 0, variation = 0;
      for (const [slot, id] of Object.entries(lu.slots)) {
        let pts = res[id] ? res[id].points : 0;
        const c = counted.has(slot);
        if (c && id === lu.captain_id) pts *= CAPTAIN;
        out[slot] = { points: c ? r1(pts) : (res[id] ? res[id].points : 0), counted: c };
        if (c) total += pts;
        if (res[id]) variation += res[id].after - res[id].before;
      }
      lu.result = out; lu.points = r1(total); lu.variation = r2(variation);
      u.total = r1(u.total + lu.points); u.balance = r2(u.balance + variation);
    }
    DB.cur += 1;
    save();
    return { round: number, next_round: roundNumber(DB.cur) };
  }

  // ---------- respostas (formato de service.py) ----------
  const teamIds = {};
  function pdict(id, status = "") {
    const p = player(id), pr = DB.prices[id];
    return { id, name: p.name, position: p.position, number: p.number, overall: p.overall, team_id: teamIds[p.team], team: p.team,
      team_name: p.team_name, team_color: p.team_color, team_color2: p.team_color2, price: r2(pr.price), avg_points: r1(pr.avg),
      last_points: r1(pr.last), last_variation: r2(pr.variation), games: pr.games, status };
  }
  function previousLineup(u, idx) {
    for (let i = idx - 1; i >= 0; i--) if (DB.lineups[u.id + ":" + i]) return DB.lineups[u.id + ":" + i];
    return null;
  }
  function lineupDict(u, idx) {
    const open = idx === DB.cur;
    let lu = DB.lineups[u.id + ":" + idx], fromPrev = false;
    if (!lu && open) { lu = previousLineup(u, idx); fromPrev = !!lu; }
    const slots = {};
    if (lu) for (const [slot, id] of Object.entries(lu.slots)) {
      const d = pdict(id);
      d.slot_points = !fromPrev && lu.result ? lu.result[slot].points : null;
      d.counted = !fromPrev && lu.result ? lu.result[slot].counted : null;
      slots[slot] = d;
    }
    return { round: roundNumber(idx), round_id: idx + 1, status: open ? "open" : "closed", label: roundLabel(idx), slots,
      captain_id: lu ? lu.captain_id : null, from_previous: fromPrev, saved: !!lu && !fromPrev,
      cost: r2(Object.values(slots).reduce((s, p) => s + p.price, 0)), balance: r2(u.balance),
      points: lu && !fromPrev && lu.points !== undefined ? lu.points : null };
  }
  function ranking(leagueId = null, idx = null, limit = 100) {
    let users = DB.users;
    if (leagueId !== null) { const lg = DB.leagues.find((l) => l.id === leagueId); users = users.filter((u) => lg.members.includes(u.id)); }
    const rp = (u) => { const lu = idx !== null && DB.lineups[u.id + ":" + idx]; return lu ? lu.points || 0 : 0; };
    const sorted = users.slice().sort(idx !== null
      ? (a, b) => rp(b) - rp(a) || a.username.localeCompare(b.username)
      : (a, b) => b.total - a.total || b.balance - a.balance || a.username.localeCompare(b.username));
    return sorted.slice(0, limit).map((u, i) => ({ position: i + 1, user_id: u.id, username: u.username, team_name: u.team_name,
      total_points: r1(u.total), balance: r2(u.balance), round_points: idx !== null ? (DB.lineups[u.id + ":" + idx] ? rp(u) : null) : null }));
  }
  function summary(u) {
    const idx = DB.cur, last = idx - 1, rk = ranking(null, null, 10000), lastLu = last >= 0 && DB.lineups[u.id + ":" + last];
    return { user: { id: u.id, username: u.username, team_name: u.team_name, email: u.email, balance: r2(u.balance), total_points: r1(u.total) },
      position: rk.find((r) => r.user_id === u.id).position, players: rk.length,
      round: { id: idx + 1, number: roundNumber(idx), label: roundLabel(idx), status: "open", games: roundData(idx).games },
      last_round: last >= 0 ? { id: last + 1, number: roundNumber(last), label: roundLabel(last), points: lastLu ? lastLu.points : null, variation: lastLu ? lastLu.variation : null } : null,
      lineup_saved: !!DB.lineups[u.id + ":" + idx] };
  }

  class HttpError extends Error { constructor(status, detail) { super(detail); this.status = status; } }
  const bad = (msg) => { throw new HttpError(400, msg); };
  const auth = (u, token) => ({ token, user: { id: u.id, username: u.username, team_name: u.team_name, balance: u.balance } });
  const newToken = (u) => { const t = "demo-" + Math.random().toString(36).slice(2) + Date.now().toString(36); DB.tokens[t] = u.id; return t; };
  const code6 = () => Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");

  function register(b) {
    const username = (b.username || "").trim();
    if (!/^[a-zA-Z0-9_.]{3,30}$/.test(username)) bad("Usuário deve ter 3-30 letras, números, _ ou .");
    if ((b.password || "").length < 6) bad("A senha precisa de pelo menos 6 caracteres.");
    if (DB.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) bad("Esse usuário já existe.");
    const u = { id: DB.nextId++, username, team_name: (b.team_name || "").trim().slice(0, 40) || username + " FC", pw: b.password, email: b.email || null, balance: START, total: 0 };
    DB.users.push(u);
    DB.leagues[0].members.push(u.id); // entra na liga de exemplo para ver o ranking com amigos
    return u;
  }

  function route(method, path, q, body, u) {
    const need = () => { if (!u) throw new HttpError(401, "Não autenticado."); return u; };
    let m;
    if (path === "/rules") return { scoring: SCORING, captain_multiplier: CAPTAIN, start_balance: START, slots: { starters: STARTERS, bench: BENCH } };
    if (path === "/register" && method === "POST") { const nu = register(body); return auth(nu, newToken(nu)); }
    if (path === "/login" && method === "POST") {
      const lu = DB.users.find((x) => !x.bot && x.username.toLowerCase() === (body.username || "").trim().toLowerCase());
      if (!lu || lu.pw !== body.password) throw new HttpError(401, "Usuário ou senha incorretos.");
      return auth(lu, newToken(lu));
    }
    if (path === "/logout") { localStorage.setItem("fb_demo_left", "1"); for (const [t, id] of Object.entries(DB.tokens)) if (id === need().id) delete DB.tokens[t]; return { ok: true }; }
    if (path === "/password/forgot") return { ok: true, message: "No modo demo não enviamos e-mails. Crie outra conta se esqueceu a senha." };
    if (path === "/password/reset") bad("Indisponível no modo demo.");
    if (path === "/push/key") return { enabled: false, public_key: null };
    if (path === "/push/subscribe") return { ok: true };
    if (path === "/me" && method === "GET") return summary(need());
    if (path === "/me" && method === "PATCH") {
      need(); if (body.team_name && body.team_name.trim()) u.team_name = body.team_name.trim().slice(0, 40);
      if (body.email !== undefined) u.email = (body.email || "").trim().toLowerCase() || null;
      return summary(u);
    }
    if (path === "/me/password") { need(); if (u.pw !== body.current) bad("Senha atual incorreta."); if ((body.new || "").length < 6) bad("A senha precisa de pelo menos 6 caracteres."); u.pw = body.new; return auth(u, newToken(u)); }
    if (path === "/market") {
      const status = roundData(DB.cur).status, search = (q.get("search") || "").toLowerCase(), pos = q.get("position"), sort = q.get("sort") || "price";
      let rows = DATA.players.filter((p) => (!pos || p.position === pos) && (!search || p.name.toLowerCase().includes(search))).map((p) => pdict(p.id, status[p.id] || "duvida"));
      const keys = { price: (r) => -r.price, avg: (r) => -r.avg_points, last: (r) => -r.last_points, variation: (r) => -r.last_variation };
      rows.sort(sort === "name" ? (a, b) => a.name.localeCompare(b.name) : (a, b) => (keys[sort] || keys.price)(a) - (keys[sort] || keys.price)(b));
      return { round: roundNumber(DB.cur), status: "open", players: rows };
    }
    if ((m = path.match(/^\/players\/(\d+)\/history$/))) return (DB.history[+m[1]] || []).slice(-20).reverse();
    if (path === "/lineup" && method === "GET") return lineupDict(need(), DB.cur);
    if (path === "/lineup" && method === "PUT") {
      need();
      const slots = Object.fromEntries(Object.entries(body.slots || {}).filter(([, v]) => v).map(([k, v]) => [k, +v]));
      const missing = STARTERS.filter((s) => !slots[s]);
      if (missing.length) bad(`Escale os 5 titulares (faltando: ${missing.join(", ")}).`);
      if (new Set(Object.values(slots)).size !== Object.keys(slots).length) bad("O mesmo jogador não pode ocupar duas vagas.");
      for (const s of STARTERS) if (player(slots[s]).position !== s) bad(`${player(slots[s]).name} não joga de ${s}.`);
      if (!STARTERS.map((s) => slots[s]).includes(body.captain_id)) bad("Escolha um capitão entre os titulares.");
      const cost = r2(Object.values(slots).reduce((s, id) => s + DB.prices[id].price, 0));
      if (cost > u.balance + 1e-6) bad(`Time custa C$ ${cost.toFixed(2)}, mas você tem C$ ${u.balance.toFixed(2)}.`);
      DB.lineups[u.id + ":" + DB.cur] = { slots, captain_id: body.captain_id };
      return lineupDict(u, DB.cur);
    }
    if (path === "/rounds/last") { need(); const last = DB.cur - 1; return last < 0 ? null : { ...lineupDict(u, last), ranking: ranking(null, last, 20) }; }
    if (path === "/ranking") return ranking(null, q.get("round_id") ? +q.get("round_id") - 1 : null);
    if (path === "/leagues" && method === "GET") {
      need();
      return DB.leagues.filter((l) => l.members.includes(u.id)).sort((a, b) => a.name.localeCompare(b.name)).map((l) => {
        const rk = ranking(l.id), me = rk.find((r) => r.user_id === u.id);
        return { id: l.id, name: l.name, code: l.code, members: rk.length, my_position: me ? me.position : null, owner: l.owner === u.id };
      });
    }
    if (path === "/leagues" && method === "POST") {
      need(); const name = (body.name || "").trim().slice(0, 40);
      if (name.length < 3) bad("Dê um nome com pelo menos 3 letras para a liga.");
      const lg = { id: Math.max(0, ...DB.leagues.map((l) => l.id)) + 1, name, code: code6(), owner: u.id, members: [u.id] };
      DB.leagues.push(lg); return { id: lg.id, name: lg.name, code: lg.code };
    }
    if (path === "/leagues/join") {
      need(); const lg = DB.leagues.find((l) => l.code === (body.code || "").trim().toUpperCase());
      if (!lg) throw new HttpError(404, "Código de liga não encontrado.");
      if (!lg.members.includes(u.id)) lg.members.push(u.id);
      return { id: lg.id, name: lg.name, code: lg.code };
    }
    if ((m = path.match(/^\/leagues\/(\d+)\/membership$/))) { need(); const lg = DB.leagues.find((l) => l.id === +m[1]); if (lg) lg.members = lg.members.filter((id) => id !== u.id); return { ok: true }; }
    if ((m = path.match(/^\/leagues\/(\d+)$/))) {
      need(); const lg = DB.leagues.find((l) => l.id === +m[1]);
      if (!lg || !lg.members.includes(u.id)) throw new HttpError(404, "Liga não encontrada.");
      return { id: lg.id, name: lg.name, code: lg.code, owner: lg.owner === u.id, ranking: ranking(lg.id),
        round_ranking: DB.cur > 0 ? ranking(lg.id, DB.cur - 1) : [] };
    }
    throw new HttpError(404, "Não encontrado.");
  }

  // ---------- intercepta fetch ----------
  const realFetch = window.fetch.bind(window);
  const dataUrl = new URL("demo-data.json", document.currentScript ? document.currentScript.src : location.href).href;
  const ready = realFetch(dataUrl).then((r) => r.json()).then((d) => {
    DATA = d; DATA.byId = {};
    for (const p of d.players) DATA.byId[p.id] = p;
    [...new Set(d.players.map((p) => p.team))].sort().forEach((t, i) => (teamIds[t] = i + 1));
    try { DB = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { DB = null; }
    if (!DB || !DB.users) fresh();
    if (!DB.users.some((u) => u.username === "visitante")) {
      const g = register({ username: "visitante", password: "demo123", team_name: "Meu Time" });
      DB.tokens[GUEST] = g.id; save();
    }
  });

  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    const i = url.pathname.indexOf("/api/fantasy");
    if (i < 0) return realFetch(input, init);
    await ready;
    const method = (init.method || "GET").toUpperCase();
    const tok = ((init.headers && (init.headers.Authorization || init.headers.authorization)) || "").replace(/^Bearer /, "");
    const u = DB.users.find((x) => x.id === DB.tokens[tok]) || null;
    let status = 200, payload;
    try {
      payload = route(method, url.pathname.slice(i + "/api/fantasy".length) || "/", url.searchParams, init.body ? JSON.parse(init.body) : {}, u);
      if (method === "POST" && /\/(register|leagues)$/.test(url.pathname)) status = 201;
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      status = e.status || 500; payload = { detail: e.message };
    }
    save();
    await new Promise((r) => setTimeout(r, 120)); // simula a rede
    return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
  };

  // ---------- barra do modo demo ----------
  function bar() {
    const el = document.createElement("div");
    el.className = "demo-bar";
    el.innerHTML = `<span><b>Modo demo</b> · dados simulados no seu aparelho</span>
      <button type="button" data-demo-play>Jogar rodada ▶</button>
      <button type="button" data-demo-reset aria-label="Recomeçar demo" title="Recomeçar">↺</button>`;
    document.body.prepend(el);
    el.querySelector("[data-demo-play]").onclick = async (ev) => {
      await ready;
      const btn = ev.currentTarget; btn.disabled = true; btn.textContent = "Simulando…";
      await new Promise((r) => setTimeout(r, 700));
      const r = processRound();
      btn.disabled = false; btn.textContent = "Jogar rodada ▶";
      if (typeof window.toast === "function") window.toast(`Rodada ${r.round} encerrada! Mercado da rodada ${r.next_round} aberto.`);
      if (location.hash === "#/rodada" && typeof window.render === "function") window.render(); else location.hash = "#/rodada";
    };
    el.querySelector("[data-demo-reset]").onclick = () => {
      if (!confirm("Apagar seus dados da demo e recomeçar?")) return;
      localStorage.removeItem(KEY); localStorage.removeItem("fb_token"); localStorage.removeItem("fb_demo_left");
      Object.keys(localStorage).filter((k) => k.startsWith("fb_draft_")).forEach((k) => localStorage.removeItem(k));
      location.hash = ""; location.reload();
    };
    const css = document.createElement("style");
    css.textContent = `.demo-bar{position:sticky;top:0;z-index:50;display:flex;align-items:center;gap:8px;padding:calc(env(safe-area-inset-top) + 8px) 12px 8px;background:#1C1C30;border-bottom:1px solid rgba(255,255,255,.08);font:500 12px/1.3 Inter,system-ui,sans-serif;color:#C9C9E0}
      .demo-bar span{flex:1;min-width:0}.demo-bar b{color:#FF8A3D}
      .demo-bar button{border:0;border-radius:999px;padding:8px 12px;font:600 12px Inter,system-ui,sans-serif;cursor:pointer;background:#FF7A1A;color:#140B02;white-space:nowrap}
      .demo-bar button[data-demo-reset]{background:rgba(255,255,255,.08);color:#C9C9E0;padding:8px 11px}
      .demo-bar button:disabled{opacity:.6}`;
    document.head.appendChild(css);
  }
  if (document.body) bar(); else document.addEventListener("DOMContentLoaded", bar);
})();
