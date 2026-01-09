// ui.js — view rendering + SVG progress
import { CATEGORIES, categoryLabel, categoryIcon, todayISO, fmtBytes } from "./utils.js";
import { LEVELS, resolveLevel, pickThemeForDay } from "./core.js";

export function mount(rootEl, api){
  // api = { getState, dispatch, route, setRoute }
  render(rootEl, api);
}

export function render(rootEl, api){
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
