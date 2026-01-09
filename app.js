// app.js — entrypoint
import { loadStateOrNull, saveState, getRawSizes, exportPacked, importPacked, clearAll } from "./storage.js";
import { makeInitialState, addHabit, updateHabit, deleteHabit, toggleComplete, setSettings, recalcDerived, setDayTheme, pickThemeForDay } from "./core.js";
import { todayISO, parseMilestones, fmtBytes } from "./utils.js";
import { mount, render } from "./ui.js";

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
