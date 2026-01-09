// core.js — game logic, selectors, caching
import { todayISO, isoAddDays, clamp, slugify, uid, pickDeterministic, CATEGORIES } from "./utils.js";

export const LEVELS = [
  { id: 1, name: "Новичок", pts: 0 },
  { id: 2, name: "Стабильность", pts: 25 },
  { id: 3, name: "Темп", pts: 60 },
  { id: 4, name: "Дисциплина", pts: 110 },
  { id: 5, name: "Мастерство", pts: 180 },
  { id: 6, name: "Легенда", pts: 270 },
];

export function defaultThemes(){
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

export function makeInitialState(){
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

export function addHabit(state, {category, title, description, difficulty, milestones, startsLocked}){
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

export function updateHabit(state, id, patch){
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

export function deleteHabit(state, id){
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

export function ensureDay(state, iso){
  if(!state.days[iso]) state.days[iso] = { h: [], th: null };
  return state.days[iso];
}

export function toggleComplete(state, iso, habitId){
  const day = ensureDay(state, iso);
  const idx = day.h.indexOf(habitId);
  if(idx>=0) day.h.splice(idx,1);
  else day.h.push(habitId);
  touch(state);
  recalcDerived(state);
}

export function setDayTheme(state, iso, themeId){
  const day = ensureDay(state, iso);
  day.th = themeId;
  touch(state);
}

export function pickThemeForDay(state, iso){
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

export function setSettings(state, patch){
  state.settings = { ...state.settings, ...patch };
  touch(state);
  recalcDerived(state);
}

export function touch(state){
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
export function recalcDerived(state){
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

export function resolveLevel(points){
  let cur = LEVELS[0];
  for(const l of LEVELS){
    if(points >= l.pts) cur = l;
  }
  return cur;
}
