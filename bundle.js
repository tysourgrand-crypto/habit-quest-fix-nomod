/* Habit Quest — single-file bundle (no ES modules). */
/* Build: fix-nomod */
(() => {
"use strict";
// utils.js — tiny helpers (no deps)
const CATEGORIES = [
  { id: "food", label: "Питание", icon: "🥗" },
  { id: "sport", label: "Спорт", icon: "🏋️" },
  { id: "relations", label: "Отношения", icon: "🤝" },
  { id: "work", label: "Работа", icon: "🧠" },
  { id: "care", label: "Уход", icon: "🧴" },
];

function todayISO(){
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth()+1).padStart(2,"0");
  const dd = String(d.getDate()).padStart(2,"0");
  return `${yyyy}-${mm}-${dd}`;
}

function isoAddDays(iso, delta){
  const d = new Date(iso+"T00:00:00");
  d.setDate(d.getDate()+delta);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth()+1).padStart(2,"0");
  const dd = String(d.getDate()).padStart(2,"0");
  return `${yyyy}-${mm}-${dd}`;
}

function clamp(n, a, b){ return Math.max(a, Math.min(b, n)); }

function slugify(s){
  return (s||"")
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 48) || "habit";
}

function uid(prefix="h"){
  // collision-resistant enough for local app
  const rnd = crypto.getRandomValues(new Uint32Array(3));
  return `${prefix}${Date.now().toString(36)}_${rnd[0].toString(36)}${rnd[1].toString(36)}${rnd[2].toString(36)}`;
}

function parseMilestones(text){
  const arr = (text||"")
    .split(",")
    .map(s=>s.trim())
    .filter(Boolean)
    .map(x=>Number(x))
    .filter(n=>Number.isFinite(n) && n>0)
    .map(n=>Math.floor(n));
  // unique + sort
  return [...new Set(arr)].sort((a,b)=>a-b);
}

function fmtBytes(n){
  if(!Number.isFinite(n)) return "—";
  const units = ["B","KB","MB","GB"];
  let u = 0; let v = n;
  while(v>=1024 && u<units.length-1){ v/=1024; u++; }
  return `${v.toFixed(u===0?0:1)} ${units[u]}`;
}

function fnv1a(str){
  // 32-bit FNV-1a for corruption detection
  let h = 0x811c9dc5;
  for(let i=0;i<str.length;i++){
    h ^= str.charCodeAt(i);
    h = (h + ((h<<1)+(h<<4)+(h<<7)+(h<<8)+(h<<24))) >>> 0;
  }
  return ("0000000"+h.toString(16)).slice(-8);
}

function pickDeterministic(list, seedStr){
  if(!list.length) return null;
  // simple deterministic hash -> index
  const h = parseInt(fnv1a(seedStr), 16);
  return list[h % list.length];
}

function categoryLabel(catId){
  return CATEGORIES.find(c=>c.id===catId)?.label || catId;
}

function categoryIcon(catId){
  return CATEGORIES.find(c=>c.id===catId)?.icon || "•";
}

// storage.js — robust localStorage with backup + compression (no deps)

const KEY = "HQ_STATE_V1";
const KEY_BAK = "HQ_STATE_V1_BAK";

// Safe storage wrapper: if localStorage is blocked (privacy / file://), fall back to memory.
let __memMain = null;
let __memBak = null;
function lsGet(k){
  try{ return localStorage.getItem(k); }catch(e){ return (k===KEY)?__memMain:__memBak; }
}
function lsSet(k,v){
  try{ localStorage.setItem(k,v); }catch(e){ if(k===KEY) __memMain=v; else __memBak=v; }
}
function lsRemove(k){
  try{ localStorage.removeItem(k); }catch(e){ if(k===KEY) __memMain=null; else __memBak=null; }
}


function hasCompressionStreams(){
  return typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined";
}

async function gzipToBase64(str){
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  await writer.write(new TextEncoder().encode(str));
  await writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for(let i=0;i<bytes.length;i+=chunk){
    bin += String.fromCharCode(...bytes.subarray(i, i+chunk));
  }
  return btoa(bin);
}

async function gunzipFromBase64(b64){
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) bytes[i] = bin.charCodeAt(i);
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  await writer.write(bytes);
  await writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new TextDecoder().decode(buf);
}

async function encodePayload(jsonStr){
  if(hasCompressionStreams()){
    const data = await gzipToBase64(jsonStr);
    return { mode:"gz", data, sum: fnv1a(data) };
  }
  // fallback: plain
  return { mode:"plain", data: jsonStr, sum: fnv1a(jsonStr) };
}

async function decodePayload(payload){
  if(!payload || !payload.data || !payload.sum) throw new Error("Bad payload");
  const check = fnv1a(payload.data);
  if(check !== payload.sum) throw new Error("Checksum mismatch");
  if(payload.mode === "gz"){
    if(!hasCompressionStreams()) throw new Error("No gzip support in this browser");
    const jsonStr = await gunzipFromBase64(payload.data);
    return jsonStr;
  }
  if(payload.mode === "plain") return payload.data;
  throw new Error("Unknown mode");
}

function getRawSizes(){
  const a = lsGet(KEY);
  const b = lsGet(KEY_BAK);
  return {
    main: a ? a.length : 0,
    bak: b ? b.length : 0
  };
}

async function saveState(stateObj){
  const jsonStr = JSON.stringify(stateObj);
  const payload = await encodePayload(jsonStr);
  const packed = JSON.stringify(payload);

  // backup previous packed
  const prev = lsGet(KEY);
  if(prev) lsSet(KEY_BAK, prev);

  lsSet(KEY, packed);

  // quick integrity check (parse + checksum)
  const verify = JSON.parse(lsGet(KEY));
  if(!verify || verify.sum !== payload.sum) throw new Error("Write verification failed");
}

async function loadStateOrNull(){
  const packed = lsGet(KEY);
  if(!packed) return null;
  try{
    const payload = JSON.parse(packed);
    const jsonStr = await decodePayload(payload);
    return JSON.parse(jsonStr);
  }catch(e){
    // try backup
    const bak = lsGet(KEY_BAK);
    if(!bak) throw e;
    const payload = JSON.parse(bak);
    const jsonStr = await decodePayload(payload);
    const obj = JSON.parse(jsonStr);
    // restore backup into main
    lsSet(KEY, bak);
    return obj;
  }
}

function clearAll(){
  lsRemove(KEY);
  lsRemove(KEY_BAK);
}

function exportPacked(){
  return lsGet(KEY) || "";
}

async function importPacked(packedStr){
  // validate + write as main (and set previous as backup)
  const payload = JSON.parse(packedStr);
  await decodePayload(payload); // throws if invalid
  const prev = lsGet(KEY);
  if(prev) lsSet(KEY_BAK, prev);
  lsSet(KEY, JSON.stringify(payload));
}

// core.js — game logic, selectors, caching

const LEVELS = [
  { id: 1, name: "Новичок", pts: 0 },
  { id: 2, name: "Стабильность", pts: 25 },
  { id: 3, name: "Темп", pts: 60 },
  { id: 4, name: "Дисциплина", pts: 110 },
  { id: 5, name: "Мастерство", pts: 180 },
  { id: 6, name: "Легенда", pts: 270 },
];

function defaultThemes(){
  // small library; user can extend later
  return [
    { id:"t_food_1", category:"food", title:"Здоровый завтрак", difficulty:2, reward:[5,10],
      content:"Фокус дня: белок + клетчатка.\n\nМини-практика:\n1) Добавь источник белка (яйца/творог/йогурт/тофу).\n2) Добавь клетчатку (овсянка/ягоды/яблоко/семечки).\n3) Вода: 300–500 мл утром.\n\nЦель: стабильная энергия без сахарных качелей." },
    { id:"t_sport_1", category:"sport", title:"Микро-тренировка", difficulty:2, reward:[5,10],
      content:"Фокус дня: минимальный порог входа.\n\nСделай 6 минут:\n- 2 мин ходьбы/скакалка\n- 2 мин приседания/выпады\n- 2 мин планка/кор\n\nГлавное — появиться и закрыть день." },
    { id:"t_rel_1", category:"relations", title:"Контакт", difficulty:1, reward:[3,6],
      content:"Фокус дня: один искренний контакт.\n\nСделай одно:\n- короткое сообщение 'как ты?'\n- благодарность\n- договориться о 10 мин созвона\n\nЦель: поддерживать связи без перегруза." },
    { id:"t_work_1", category:"work", title:"Одна важная задача", difficulty:3, reward:[6,12],
      content:"Фокус дня: 25 минут глубокого фокуса.\n\nПравило:\n- 1 задача\n- 1 таймер 25 мин\n- без переключений\n\nПосле — короткая фиксация результата в 1–2 предложениях." },
    { id:"t_care_1", category:"care", title:"Уход и восстановление", difficulty:1, reward:[3,6],
      content:"Фокус дня: восстановление.\n\nСделай одно:\n- 10 мин растяжки\n- душ/уход за кожей\n- 15 мин ранний сон\n\nЦель: забота — это тоже прогресс." },
  ];
}

function makeInitialState(){
  const now = Date.now();
  return {
    v: 1,
    createdAt: now,
    updatedAt: now,
    habits: {},          // id -> habit
    days: {},            // ISO -> { h:[habitIds], th:themeId }
    unlock: {            // separate unlock state (per habit + per category)
      habits: {},        // habitId -> { locked:boolean, autoUnlockAfterActiveDays:number, milestonesHit:number[] }
      categories: {      // categoryId -> { activeDays:number, unlockedSlots:number, milestoneHits:number[] }
        food: { activeDays:0, unlockedSlots:3, milestoneHits:[] },
        sport:{ activeDays:0, unlockedSlots:3, milestoneHits:[] },
        relations:{ activeDays:0, unlockedSlots:3, milestoneHits:[] },
        work:{ activeDays:0, unlockedSlots:3, milestoneHits:[] },
        care:{ activeDays:0, unlockedSlots:3, milestoneHits:[] },
      }
    },
    settings: {
      themePreference: "dark",
      notificationTime: "08:00",
      goalDaysPerWeek: 5,
      progressVisualMode: "circle",
      primaryCategory: "food", // for theme picking bias
    },
    themes: defaultThemes(),
    progress: {
      totalActiveDays: 0,
      currentStreak: 0,
      maxStreak: 0,
      points: 0,
      level: 1,
      levelsUnlocked: [1],
      availableThemes: [
        { category:"food", count:1 },
        { category:"sport", count:1 },
        { category:"relations", count:1 },
        { category:"work", count:1 },
        { category:"care", count:1 },
      ]
    }
  };
}

function addHabit(state, {category, title, description, difficulty, milestones, startsLocked}){
  const id = uid("h");
  const token = `${category}:${slugify(title)}`;
  state.habits[id] = {
    id, category,
    title: title.trim(),
    description: (description||"").trim(),
    difficulty: clamp(Number(difficulty)||3, 1, 5),
    milestones: Array.isArray(milestones) ? milestones : [7,14,21],
    token,
    createdAt: Date.now()
  };

  state.unlock.habits[id] = {
    locked: !!startsLocked,
    autoUnlockAfterActiveDays: 7,
    milestonesHit: []
  };

  // Ensure category slots are respected by UI, but we don't hard-block creation.
  touch(state);
  return id;
}

function updateHabit(state, id, patch){
  if(!state.habits[id]) return false;
  const h = state.habits[id];
  if(patch.category) h.category = patch.category;
  if(typeof patch.title === "string") h.title = patch.title.trim();
  if(typeof patch.description === "string") h.description = patch.description.trim();
  if(patch.difficulty != null) h.difficulty = clamp(Number(patch.difficulty)||h.difficulty,1,5);
  if(Array.isArray(patch.milestones)) h.milestones = patch.milestones;
  touch(state);
  return true;
}

function deleteHabit(state, id){
  if(!state.habits[id]) return false;
  delete state.habits[id];
  delete state.unlock.habits[id];
  // remove from all days logs
  for(const d of Object.keys(state.days)){
    const arr = state.days[d]?.h || [];
    state.days[d].h = arr.filter(x=>x!==id);
    if(state.days[d].h.length===0 && !state.days[d].th) delete state.days[d];
  }
  touch(state);
  recalcDerived(state);
  return true;
}

function ensureDay(state, iso){
  if(!state.days[iso]) state.days[iso] = { h: [], th: null };
  return state.days[iso];
}

function toggleComplete(state, iso, habitId){
  const day = ensureDay(state, iso);
  const idx = day.h.indexOf(habitId);
  if(idx>=0) day.h.splice(idx,1);
  else day.h.push(habitId);
  touch(state);
  recalcDerived(state);
}

function setDayTheme(state, iso, themeId){
  const day = ensureDay(state, iso);
  day.th = themeId;
  touch(state);
}

function pickThemeForDay(state, iso){
  const day = ensureDay(state, iso);
  if(day.th) return day.th;
  const prefs = state.settings.primaryCategory;
  // pick deterministic by date + preferred category bias
  const pool = state.themes.filter(t=>t.category===prefs);
  const fallback = state.themes;
  const theme = pickDeterministic(pool.length?pool:fallback, `${iso}|${prefs}|${state.createdAt}`);
  day.th = theme?.id || null;
  touch(state);
  return day.th;
}

function setSettings(state, patch){
  state.settings = { ...state.settings, ...patch };
  touch(state);
  recalcDerived(state);
}

function touch(state){
  state.updatedAt = Date.now();
}

/**
 * Derived metrics:
 * - active day = day where at least 1 habit completed
 * - streak = consecutive active days ending today
 * - points = sum(difficulty) across all completions
 * - level = based on points
 * - unlocking:
 *   * per-habit: if locked -> auto unlock after user has N active days
 *   * milestones: on habit completion count reaching milestones -> reward points bonus
 *   * per-category: activeDays per category -> unlock more slots (cosmetic for UI)
 */
function recalcDerived(state){
  const dayKeys = Object.keys(state.days).sort();
  let points = 0;

  // counts per habit and per category
  const habitCounts = new Map();
  const catActiveDays = new Map(CATEGORIES.map(c=>[c.id, 0]));

  for(const iso of dayKeys){
    const day = state.days[iso];
    const uniqueHabits = new Set(day.h || []);
    if(uniqueHabits.size === 0) continue;

    // active day
    for(const hid of uniqueHabits){
      const h = state.habits[hid];
      if(!h) continue;
      points += Number(h.difficulty)||0;
      habitCounts.set(hid, (habitCounts.get(hid)||0) + 1);
    }

    // category active day: if at least one habit of this category done that day
    const catsTouched = new Set();
    for(const hid of uniqueHabits){
      const h = state.habits[hid];
      if(h) catsTouched.add(h.category);
    }
    for(const cat of catsTouched){
      catActiveDays.set(cat, (catActiveDays.get(cat)||0) + 1);
    }
  }

  // streak
  const today = todayISO();
  let streak = 0;
  for(let i=0;i<3650;i++){
    const iso = isoAddDays(today, -i);
    const day = state.days[iso];
    const active = day && Array.isArray(day.h) && day.h.length>0;
    if(!active) break;
    streak++;
  }

  // total active days
  let totalActiveDays = 0;
  for(const iso of dayKeys){
    if((state.days[iso]?.h||[]).length>0) totalActiveDays++;
  }

  // levels
  const level = resolveLevel(points);
  const levelsUnlocked = LEVELS.filter(x=>points>=x.pts).map(x=>x.id);

  // unlock: auto unlock locked habits after N active days (global)
  for(const hid of Object.keys(state.unlock.habits)){
    const u = state.unlock.habits[hid];
    if(u.locked && totalActiveDays >= (u.autoUnlockAfterActiveDays||7)){
      u.locked = false;
    }
  }

  // habit milestones: grant bonus points once per milestone
  let bonus = 0;
  for(const [hid, count] of habitCounts.entries()){
    const h = state.habits[hid];
    const u = state.unlock.habits[hid] || { milestonesHit: [] };
    const hits = new Set(u.milestonesHit || []);
    for(const m of (h?.milestones || [])){
      if(count >= m && !hits.has(m)){
        hits.add(m);
        // bonus points: scale with difficulty
        bonus += Math.max(1, Math.round((Number(h.difficulty)||1) * 2));
      }
    }
    u.milestonesHit = [...hits].sort((a,b)=>a-b);
    state.unlock.habits[hid] = u;
  }
  points += bonus;

  // category unlock slots (cosmetic)
  for(const [cat, activeDays] of catActiveDays.entries()){
    const cu = state.unlock.categories[cat] || { activeDays:0, unlockedSlots:3, milestoneHits:[] };
    cu.activeDays = activeDays;
    const hits = new Set(cu.milestoneHits || []);
    // unlock extra slots at 7 / 14 / 21 active days
    const ms = [7,14,21];
    let slots = 3;
    for(const m of ms){
      if(activeDays >= m){
        hits.add(m);
        slots++;
      }
    }
    cu.unlockedSlots = slots;
    cu.milestoneHits = [...hits].sort((a,b)=>a-b);
    state.unlock.categories[cat] = cu;
  }

  state.progress.points = points;
  state.progress.level = level.id;
  state.progress.levelsUnlocked = levelsUnlocked;
  state.progress.totalActiveDays = totalActiveDays;
  state.progress.currentStreak = streak;
  state.progress.maxStreak = Math.max(state.progress.maxStreak||0, streak);

  return { points, streak, totalActiveDays, habitCounts, catActiveDays, level };
}

function resolveLevel(points){
  let cur = LEVELS[0];
  for(const l of LEVELS){
    if(points >= l.pts) cur = l;
  }
  return cur;
}

// ui.js — view rendering + SVG progress


function mount(rootEl, api){
  // api = { getState, dispatch, route, setRoute }
  render(rootEl, api);
}

function render(rootEl, api){
  const { route } = api;
  if(route === "habits") rootEl.innerHTML = viewHabits(api);
  else if(route === "themes") rootEl.innerHTML = viewThemes(api);
  else if(route === "settings") rootEl.innerHTML = viewSettings(api);
  else rootEl.innerHTML = viewDashboard(api);
}

function viewDashboard(api){
  const state = api.getState();
  const iso = todayISO();
  const day = state.days[iso] || { h: [] };
  const doneSet = new Set(day.h || []);
  const pts = state.progress.points || 0;
  const level = resolveLevel(pts);
  const next = LEVELS.find(l=>l.pts>pts) || null;
  const weekGoal = Number(state.settings.goalDaysPerWeek)||5;
  const activeThisWeek = countActiveThisWeek(state);
  const pct = Math.min(1, activeThisWeek / weekGoal);
  const themeId = pickThemeForDay(state, iso);
  const theme = state.themes.find(t=>t.id===themeId);

  const stats = computeCategoryStats(state, iso);

  return `
  <section class="grid">
    <div class="card col-6">
      <div class="card-head">
        <div>
          <div class="card-title">Сегодня</div>
          <div class="card-sub">${iso}</div>
        </div>
        <div class="kpi">
          <span class="badge accent">⭐ ${pts} pts</span>
          <span class="badge good">🏅 ${level.name}</span>
          <span class="badge">🔥 ${state.progress.currentStreak || 0}</span>
        </div>
      </div>
      <div class="card-body">
        <div class="progress-wrap">
          ${state.settings.progressVisualMode === "bar" ? svgBar(pct) : svgCircle(pct)}
          <div class="progress-meta">
            <div><b>Цель недели:</b> ${activeThisWeek}/${weekGoal} активных дней</div>
            <div class="muted small">${next ? `До следующего уровня: ${Math.max(0, next.pts - pts)} pts` : "Макс. уровень достигнут"}</div>
            <div class="muted small">Активных дней всего: ${state.progress.totalActiveDays || 0} · Max streak: ${state.progress.maxStreak || 0}</div>
          </div>
        </div>

        <hr class="sep" />

        <div class="row">
          <div>
            <div class="card-title">Отметить выполнение</div>
            <div class="card-sub">Клик — засчитано сегодня</div>
          </div>
          <button class="btn" data-action="openAddHabit">+ Привычка</button>
        </div>

        <div class="list" style="margin-top:12px">
          ${renderTodayHabits(state, doneSet)}
        </div>

        <div class="notice" style="margin-top:12px">
          Разблокировка: если привычка отмечена как “заблокировано”, она автоматически откроется после <b>7 активных дней</b>.
          За milestone (7/14/21 выполнений привычки) начисляются бонус-очки.
        </div>
      </div>
    </div>

    <div class="card col-6">
      <div class="card-head">
        <div>
          <div class="card-title">Прогресс по категориям</div>
          <div class="card-sub">Сегодняшние отметки + активные дни</div>
        </div>
        <span class="badge">🎯 slots: ${sumUnlockedSlots(state)}</span>
      </div>
      <div class="card-body">
        <div class="list">
          ${stats.map(s=>categoryRow(s)).join("")}
        </div>
      </div>
    </div>

    <div class="card col-12">
      <div class="card-head">
        <div>
          <div class="card-title">Тема дня</div>
          <div class="card-sub">${theme ? `${categoryIcon(theme.category)} ${theme.title}` : "—"}</div>
        </div>
        <button class="btn btn-ghost" data-route="themes">Открыть библиотеку</button>
      </div>
      <div class="card-body theme-card">
        ${theme ? escapeHtml(theme.content).replace(/\n/g,"<br/>") : "<span class='muted'>Нет темы</span>"}
      </div>
    </div>
  </section>
  `;
}

function renderTodayHabits(state, doneSet){
  const ids = Object.keys(state.habits);
  if(ids.length===0) return `<div class="muted">Добавь 1–3 привычки, чтобы начать.</div>`;

  const iso = todayISO();
  const list = ids
    .map(id => state.habits[id])
    .filter(Boolean)
    .sort((a,b)=>a.category.localeCompare(b.category) || a.title.localeCompare(b.title));

  return list.map(h=>{
    const u = state.unlock.habits[h.id] || { locked:false };
    const locked = !!u.locked;
    const done = doneSet.has(h.id);
    const on = done ? "true" : "false";
    return `
      <div class="item">
        <div class="item-left">
          <div class="item-title">${categoryIcon(h.category)} ${escapeHtml(h.title)} ${locked ? `<span class="badge warn" title="Заблокировано">🔒</span>` : ""}</div>
          <div class="item-desc">${escapeHtml(h.description || categoryLabel(h.category))}</div>
        </div>
        <div class="item-right">
          <span class="badge">⚙️ ${h.difficulty}</span>
          <div class="toggle" data-action="toggleDone" data-id="${h.id}" data-iso="${iso}" data-on="${on}">
            <div class="switch" aria-hidden="true"></div>
            <div class="small">${done ? "Сделано" : "Не сделано"}</div>
          </div>
          <button class="iconbtn" data-action="editHabit" data-id="${h.id}" title="Редактировать">✎</button>
        </div>
      </div>
    `;
  }).join("");
}

function viewHabits(api){
  const state = api.getState();
  const byCat = new Map(CATEGORIES.map(c=>[c.id, []]));
  for(const id of Object.keys(state.habits)){
    const h = state.habits[id];
    if(h) byCat.get(h.category)?.push(h);
  }
  for(const [k, arr] of byCat.entries()){
    arr.sort((a,b)=>a.title.localeCompare(b.title));
  }

  return `
  <section class="card">
    <div class="card-head">
      <div>
        <div class="card-title">Привычки</div>
        <div class="card-sub">CRUD + блокировки + milestones</div>
      </div>
      <button class="btn" data-action="openAddHabit">+ Добавить</button>
    </div>
    <div class="card-body">
      <div class="grid">
        ${CATEGORIES.map(c=>`
          <div class="card col-6" style="background:rgba(17,19,26,.35)">
            <div class="card-head">
              <div>
                <div class="card-title">${c.icon} ${c.label}</div>
                <div class="card-sub">Unlocked slots: ${state.unlock.categories[c.id]?.unlockedSlots ?? 3} · Active days: ${state.unlock.categories[c.id]?.activeDays ?? 0}</div>
              </div>
              <span class="badge">${(byCat.get(c.id)||[]).length} шт.</span>
            </div>
            <div class="card-body">
              <div class="list">
                ${(byCat.get(c.id)||[]).length ? (byCat.get(c.id)||[]).map(h=>habitRow(state,h)).join("") : `<div class="muted">Пусто</div>`}
              </div>
            </div>
          </div>
        `).join("")}
      </div>
    </div>
  </section>
  `;
}

function habitRow(state, h){
  const u = state.unlock.habits[h.id] || { locked:false, milestonesHit:[] };
  const hits = (u.milestonesHit||[]).map(x=>`✓${x}`).join(" · ");
  return `
    <div class="item">
      <div class="item-left">
        <div class="item-title">${escapeHtml(h.title)} ${u.locked ? `<span class="badge warn">🔒</span>` : ""}</div>
        <div class="item-desc">${escapeHtml(h.description || "")}</div>
      </div>
      <div class="item-right">
        <span class="badge">⚙️ ${h.difficulty}</span>
        <span class="badge">${hits || "milestones: —"}</span>
        <button class="iconbtn" data-action="editHabit" data-id="${h.id}" title="Редактировать">✎</button>
        <button class="iconbtn" data-action="askDeleteHabit" data-id="${h.id}" title="Удалить">🗑</button>
      </div>
    </div>
  `;
}

function viewThemes(api){
  const state = api.getState();
  const iso = todayISO();
  const dayThemeId = state.days[iso]?.th || null;

  return `
  <section class="card">
    <div class="card-head">
      <div>
        <div class="card-title">Темы</div>
        <div class="card-sub">Ежедневная тема выбирается детерминированно и сохраняется в дневнике</div>
      </div>
      <button class="btn btn-ghost" data-action="setTodayThemeRandom">🎲 Обновить тему дня</button>
    </div>
    <div class="card-body">
      <div class="grid">
        ${CATEGORIES.map(c=>{
          const list = state.themes.filter(t=>t.category===c.id);
          return `
          <div class="card col-6" style="background:rgba(17,19,26,.35)">
            <div class="card-head">
              <div>
                <div class="card-title">${c.icon} ${c.label}</div>
                <div class="card-sub">${list.length} тем</div>
              </div>
            </div>
            <div class="card-body">
              <div class="list">
                ${list.map(t=>`
                  <div class="item">
                    <div class="item-left">
                      <div class="item-title">${escapeHtml(t.title)} ${t.id===dayThemeId?`<span class="badge good">Сегодня</span>`:""}</div>
                      <div class="item-desc">Сложность: ${t.difficulty} · Награда: ${t.reward?.join("–") || "—"}</div>
                    </div>
                    <div class="item-right">
                      <button class="btn btn-ghost" data-action="openTheme" data-id="${t.id}">Читать</button>
                      <button class="btn" data-action="setTodayTheme" data-id="${t.id}">Сделать темой дня</button>
                    </div>
                  </div>
                `).join("")}
              </div>
            </div>
          </div>`;
        }).join("")}
      </div>

      <dialog class="dialog" id="dlg-theme">
        <form method="dialog" class="dialog-card">
          <div class="dialog-head">
            <div class="dialog-title" id="dlg-theme-title">Тема</div>
            <button class="iconbtn" value="cancel" aria-label="Закрыть">✕</button>
          </div>
          <div class="muted small" id="dlg-theme-meta">—</div>
          <hr class="sep" />
          <div class="theme-card" id="dlg-theme-content">—</div>
          <div class="dialog-actions">
            <button class="btn btn-ghost" value="cancel">Закрыть</button>
          </div>
        </form>
      </dialog>
    </div>
  </section>
  `;
}

function viewSettings(api){
  const state = api.getState();
  const sizes = api.getSizes?.() || { main:0, bak:0 };
  return `
  <section class="card">
    <div class="card-head">
      <div>
        <div class="card-title">Настройки</div>
        <div class="card-sub">Темы UI, недельная цель, визуальный режим, экспорт/импорт</div>
      </div>
      <button class="btn danger" data-action="resetAll">Сбросить всё</button>
    </div>
    <div class="card-body">
      <div class="grid">
        <div class="card col-6" style="background:rgba(17,19,26,.35)">
          <div class="card-head">
            <div>
              <div class="card-title">Геймплей</div>
              <div class="card-sub">Цель и визуализация прогресса</div>
            </div>
          </div>
          <div class="card-body">
            <label class="field">
              <span>Цель: активных дней в неделю</span>
              <input type="number" min="1" max="7" step="1" value="${Number(state.settings.goalDaysPerWeek)||5}" data-setting="goalDaysPerWeek" />
            </label>

            <label class="field">
              <span>Визуализация прогресса</span>
              <select data-setting="progressVisualMode">
                <option value="circle" ${state.settings.progressVisualMode==="circle"?"selected":""}>Круг (SVG)</option>
                <option value="bar" ${state.settings.progressVisualMode==="bar"?"selected":""}>Полоса (SVG)</option>
              </select>
            </label>

            <label class="field">
              <span>Основная категория для тем дня</span>
              <select data-setting="primaryCategory">
                ${CATEGORIES.map(c=>`<option value="${c.id}" ${state.settings.primaryCategory===c.id?"selected":""}>${c.icon} ${c.label}</option>`).join("")}
              </select>
            </label>
          </div>
        </div>

        <div class="card col-6" style="background:rgba(17,19,26,.35)">
          <div class="card-head">
            <div>
              <div class="card-title">Хранилище</div>
              <div class="card-sub">localStorage + backup + контроль целостности</div>
            </div>
          </div>
          <div class="card-body">
            <div class="kpi">
              <span class="badge">Main: ${fmtBytes(sizes.main)}</span>
              <span class="badge">Backup: ${fmtBytes(sizes.bak)}</span>
              <span class="badge">${state.updatedAt ? new Date(state.updatedAt).toLocaleString("ru-RU") : "—"}</span>
            </div>
            <div class="muted small" style="margin-top:8px">
              Если основной ключ повреждён, приложение автоматически восстановит состояние из backup.
              Для максимальной устойчивости используй Экспорт (внизу) раз в неделю.
            </div>
          </div>
        </div>

      </div>
    </div>
  </section>
  `;
}

function svgCircle(p){
  const r = 44;
  const c = 2*Math.PI*r;
  const dash = Math.max(0, Math.min(c, c*p));
  return `
  <svg width="120" height="120" viewBox="0 0 120 120" role="img" aria-label="Weekly progress">
    <defs>
      <linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="rgba(122,162,255,.95)"/>
        <stop offset="100%" stop-color="rgba(105,240,174,.9)"/>
      </linearGradient>
    </defs>
    <circle cx="60" cy="60" r="${r}" fill="none" stroke="rgba(38,42,54,.7)" stroke-width="12"/>
    <circle cx="60" cy="60" r="${r}" fill="none" stroke="url(#g1)" stroke-width="12"
      stroke-linecap="round"
      stroke-dasharray="${dash} ${c-dash}"
      transform="rotate(-90 60 60)"
      style="transition: stroke-dasharray .35s ease"
    />
    <text x="60" y="64" text-anchor="middle" font-size="18" font-weight="800" fill="rgba(233,236,241,.92)">
      ${Math.round(p*100)}%
    </text>
  </svg>`;
}

function svgBar(p){
  const w = 260, h = 16;
  const fw = Math.round(w*p);
  return `
  <svg width="${w}" height="48" viewBox="0 0 ${w} 48" role="img" aria-label="Weekly progress bar">
    <defs>
      <linearGradient id="g2" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="rgba(122,162,255,.95)"/>
        <stop offset="100%" stop-color="rgba(105,240,174,.9)"/>
      </linearGradient>
    </defs>
    <rect x="0" y="12" width="${w}" height="${h}" rx="10" fill="rgba(38,42,54,.7)"/>
    <rect x="0" y="12" width="${fw}" height="${h}" rx="10" fill="url(#g2)" style="transition: width .35s ease"/>
    <text x="${w/2}" y="42" text-anchor="middle" font-size="12" fill="rgba(168,175,189,.95)">${Math.round(p*100)}%</text>
  </svg>`;
}

function countActiveThisWeek(state){
  const now = new Date();
  const day = now.getDay(); // 0=Sun
  const diff = (day === 0 ? 6 : day-1); // Monday start
  const start = new Date(now);
  start.setDate(now.getDate() - diff);
  start.setHours(0,0,0,0);

  let n=0;
  for(let i=0;i<7;i++){
    const d = new Date(start);
    d.setDate(start.getDate()+i);
    const iso = d.toISOString().slice(0,10);
    if((state.days[iso]?.h||[]).length>0) n++;
  }
  return n;
}

function computeCategoryStats(state, iso){
  const done = new Set(state.days[iso]?.h||[]);
  return CATEGORIES.map(c=>{
    const habits = Object.values(state.habits).filter(h=>h && h.category===c.id);
    const doneToday = habits.filter(h=>done.has(h.id)).length;
    const total = habits.length;
    const activeDays = state.unlock.categories[c.id]?.activeDays ?? 0;
    const slots = state.unlock.categories[c.id]?.unlockedSlots ?? 3;
    return { ...c, doneToday, total, activeDays, slots, pct: total?doneToday/total:0 };
  });
}

function categoryRow(s){
  const pct = s.total ? Math.round(100*s.doneToday/s.total) : 0;
  const barW = 160;
  const fw = Math.round(barW * (s.total? (s.doneToday/s.total) : 0));
  return `
    <div class="item">
      <div class="item-left">
        <div class="item-title">${s.icon} ${s.label}</div>
        <div class="item-desc">Сегодня: ${s.doneToday}/${s.total} · Активных дней: ${s.activeDays} · Slots: ${s.slots}</div>
      </div>
      <div class="item-right">
        <svg width="${barW}" height="18" viewBox="0 0 ${barW} 18" aria-hidden="true">
          <rect x="0" y="2" width="${barW}" height="14" rx="8" fill="rgba(38,42,54,.7)"/>
          <rect x="0" y="2" width="${fw}" height="14" rx="8" fill="rgba(122,162,255,.65)" style="transition: width .25s ease"/>
        </svg>
        <span class="badge">${pct}%</span>
      </div>
    </div>
  `;
}

function sumUnlockedSlots(state){
  return CATEGORIES.reduce((acc,c)=>acc+(state.unlock.categories[c.id]?.unlockedSlots||3),0);
}

function escapeHtml(str){
  return String(str)
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;")
    .replaceAll('"',"&quot;")
    .replaceAll("'","&#039;");
}

/* app.js */
// app.js — entrypoint




const mainEl = document.getElementById("main");

const pillStorage = document.getElementById("pill-storage");
const pillStreak = document.getElementById("pill-streak");
const pillLevel = document.getElementById("pill-level");

const btnExport = document.getElementById("btn-export");
const btnImport = document.getElementById("btn-import");
const importFile = document.getElementById("import-file");

const dlgHabit = document.getElementById("dlg-habit");
const habitForm = document.getElementById("habit-form");
const dlgHabitTitle = document.getElementById("dlg-habit-title");

const dlgConfirm = document.getElementById("dlg-confirm");
const dlgConfirmText = document.getElementById("dlg-confirm-text");
const dlgConfirmYes = document.getElementById("dlg-confirm-yes");

let route = "dashboard";
let state = null;
let saving = false;

const cache = {
  // simple memoization; WeakMap would be useful if we cached DOM nodes by object identity
  derivedByVersion: new Map(),
};

function setRoute(next){
  route = next;
  document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("is-active", b.dataset.route===route));
  render(mainEl, api);
  hydrateFooter();
}

const api = {
  route,
  setRoute,
  getState: ()=>state,
  getSizes: ()=>getRawSizes(),
  dispatch: async (action)=>dispatch(action),
};

async function init(){
  try{
    state = await loadStateOrNull();
  }catch(e){
    console.warn('loadState failed, resetting:', e);
    state = null;
  }
  if(!state) state = makeInitialState();

  // ensure derived metrics are correct after migrations/imports
  recalcDerived(state);
  try{ await safeSave(); }catch(e){ console.warn('initial save failed:', e); }

  // mount initial view
  mount(mainEl, api);
  wireEvents();
  hydrateFooter();
}

function wireEvents(){
  // tabs
  document.querySelectorAll(".tab").forEach(btn=>{
    btn.addEventListener("click", ()=> setRoute(btn.dataset.route));
  });

  // global actions (event delegation)
  document.addEventListener("click", async (e)=>{
    const t = e.target;
    if(!(t instanceof HTMLElement)) return;

    // route button inside views
    const r = t.getAttribute("data-route");
    if(r){ setRoute(r); return; }

    const action = t.getAttribute("data-action");
    if(!action) return;

    if(action === "openAddHabit"){
      openHabitDialog();
      return;
    }
    if(action === "editHabit"){
      const id = t.getAttribute("data-id");
      openHabitDialog(id);
      return;
    }
    if(action === "askDeleteHabit"){
      const id = t.getAttribute("data-id");
      confirmDelete(id);
      return;
    }
    if(action === "toggleDone"){
      const id = t.getAttribute("data-id");
      const iso = t.getAttribute("data-iso") || todayISO();
      const u = state.unlock.habits[id];
      if(u?.locked){
        toast("Эта привычка сейчас заблокирована (откроется после 7 активных дней).");
        return;
      }
      toggleComplete(state, iso, id);
      // ensure theme exists for day
      pickThemeForDay(state, iso);
      await safeSave();
      render(mainEl, api);
      hydrateFooter();
      return;
    }
    if(action === "openTheme"){
      const id = t.getAttribute("data-id");
      openThemeDialog(id);
      return;
    }
    if(action === "setTodayTheme"){
      const id = t.getAttribute("data-id");
      const iso = todayISO();
      setDayTheme(state, iso, id);
      await safeSave();
      render(mainEl, api);
      hydrateFooter();
      return;
    }
    if(action === "setTodayThemeRandom"){
      const iso = todayISO();
      // clear theme for today and repick
      if(state.days[iso]) state.days[iso].th = null;
      pickThemeForDay(state, iso);
      await safeSave();
      render(mainEl, api);
      hydrateFooter();
      return;
    }
    if(action === "resetAll"){
      confirmReset();
      return;
    }
  });

  // settings inputs (delegation)
  document.addEventListener("change", async (e)=>{
    const el = e.target;
    if(!(el instanceof HTMLElement)) return;
    const key = el.getAttribute("data-setting");
    if(!key) return;

    let value = null;
    if(el instanceof HTMLInputElement && el.type === "number"){
      value = Number(el.value);
    }else if(el instanceof HTMLSelectElement){
      value = el.value;
    }else if(el instanceof HTMLInputElement){
      value = el.value;
    }else return;

    setSettings(state, { [key]: value });
    await safeSave();
    render(mainEl, api);
    hydrateFooter();
  });

  // habit dialog submit
  habitForm.addEventListener("submit", async (e)=>{
    e.preventDefault();
    const fd = new FormData(habitForm);
    const id = String(fd.get("id")||"").trim();

    const category = String(fd.get("category"));
    const title = String(fd.get("title")||"").trim();
    const description = String(fd.get("description")||"").trim();
    const difficulty = Number(fd.get("difficulty")||3);
    const milestones = parseMilestones(String(fd.get("milestones")||"7,14,21"));
    const startsLocked = fd.get("startsLocked") === "on";

    if(!title){
      toast("Название обязательно.");
      return;
    }

    if(id){
      updateHabit(state, id, { category, title, description, difficulty, milestones });
      // locked flag can be toggled via checkbox in edit
      if(state.unlock.habits[id]) state.unlock.habits[id].locked = startsLocked;
    }else{
      addHabit(state, { category, title, description, difficulty, milestones, startsLocked });
    }

    recalcDerived(state);
    await safeSave();
    dlgHabit.close("save");
    render(mainEl, api);
    hydrateFooter();
  });

  // export / import
  btnExport.addEventListener("click", ()=>{
    const packed = exportPacked();
    if(!packed){ toast("Нечего экспортировать."); return; }
    const blob = new Blob([packed], { type:"application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `habit-quest-export-${todayISO()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });

  btnImport.addEventListener("click", ()=> importFile.click());

  importFile.addEventListener("change", async ()=>{
    const f = importFile.files?.[0];
    if(!f) return;
    const text = await f.text();
    try{
      await importPacked(text);
      // reload into memory
      state = await loadStateOrNull();
      recalcDerived(state);
      await safeSave();
      render(mainEl, api);
      hydrateFooter();
      toast("Импорт успешно выполнен.");
    }catch(e){
      console.error(e);
      toast("Импорт не удался: файл повреждён или не подходит.");
    }finally{
      importFile.value = "";
    }
  });
}

function hydrateFooter(){
  const sizes = getRawSizes();
  const bytesApprox = sizes.main + sizes.bak;
  pillStorage.textContent = `Storage: ~${fmtBytes(bytesApprox)}`;
  pillStreak.textContent = `Streak: ${state.progress.currentStreak || 0}`;
  pillLevel.textContent = `Level: ${state.progress.level || 1}`;
}

async function safeSave(){
  if(saving) return;
  saving = true;
  try{
    await saveState(state);
  }catch(e){
    console.error(e);
    toast("Не удалось сохранить состояние (возможно переполнен localStorage).");
  }finally{
    saving = false;
  }
}

function openHabitDialog(id=null){
  habitForm.reset();
  habitForm.elements["id"].value = "";
  dlgHabitTitle.textContent = id ? "Редактировать привычку" : "Новая привычка";

  if(id){
    const h = state.habits[id];
    if(!h) return;
    habitForm.elements["id"].value = id;
    habitForm.elements["category"].value = h.category;
    habitForm.elements["difficulty"].value = String(h.difficulty||3);
    habitForm.elements["title"].value = h.title || "";
    habitForm.elements["description"].value = h.description || "";
    habitForm.elements["milestones"].value = (h.milestones||[7,14,21]).join(", ");
    habitForm.elements["startsLocked"].checked = !!state.unlock.habits[id]?.locked;
  }else{
    habitForm.elements["milestones"].value = "7, 14, 21";
    habitForm.elements["difficulty"].value = "3";
  }

  dlgHabit.showModal();
}

function confirmDelete(id){
  const h = state.habits[id];
  if(!h) return;
  dlgConfirmText.textContent = `Удалить привычку “${h.title}”? Это удалит её из истории дней.`;
  dlgConfirmYes.onclick = async ()=>{
    deleteHabit(state, id);
    await safeSave();
    dlgConfirm.close("yes");
    render(mainEl, api);
    hydrateFooter();
  };
  dlgConfirm.showModal();
}

function confirmReset(){
  dlgConfirmText.textContent = "Сбросить всё? Это удалит все привычки и историю. Экспортируй данные, если нужно сохранить.";
  dlgConfirmYes.onclick = async ()=>{
    clearAll();
    state = makeInitialState();
    recalcDerived(state);
    await safeSave();
    dlgConfirm.close("yes");
    setRoute("dashboard");
    render(mainEl, api);
    hydrateFooter();
  };
  dlgConfirm.showModal();
}

function openThemeDialog(themeId){
  const dlg = document.getElementById("dlg-theme");
  const t = state.themes.find(x=>x.id===themeId);
  if(!dlg || !t) return;

  const titleEl = document.getElementById("dlg-theme-title");
  const metaEl = document.getElementById("dlg-theme-meta");
  const contentEl = document.getElementById("dlg-theme-content");

  titleEl.textContent = `${t.title}`;
  metaEl.textContent = `Категория: ${t.category} · Сложность: ${t.difficulty} · Награда: ${t.reward?.join("–") || "—"}`;
  contentEl.innerHTML = String(t.content).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replace(/\n/g,"<br/>");

  dlg.showModal();
}

function toast(msg){
  // tiny in-app toast
  const el = document.createElement("div");
  el.className = "pill";
  el.style.position = "fixed";
  el.style.left = "50%";
  el.style.bottom = "18px";
  el.style.transform = "translateX(-50%)";
  el.style.zIndex = "9999";
  el.style.background = "rgba(17,19,26,.92)";
  el.style.borderColor = "rgba(255,204,102,.35)";
  el.style.color = "#ffe3b3";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(()=>{ el.style.opacity = "0"; el.style.transition = "opacity .25s ease"; }, 1500);
  setTimeout(()=> el.remove(), 1900);
}

window.addEventListener('DOMContentLoaded', () => {
  init().catch((e)=>{
    console.error(e);
    try{
      const el = document.getElementById('main');
      if(el){
        el.innerHTML = `<section class="card"><div class="card-head"><div><div class="card-title">Ошибка запуска</div><div class="card-sub">Открой DevTools → Console и посмотри подробности</div></div></div><div class="card-body"><div class="notice">${String(e?.message||e)}</div><div class="muted small" style="margin-top:10px">Чаще всего причина: блокировка localStorage или ошибка загрузки JS. Попробуй открыть через http://127.0.0.1:PORT/index.html</div></div></section>`;
      }
    }catch(_){/* ignore */}
  });
});
})();
