// utils.js — tiny helpers (no deps)
export const CATEGORIES = [
  { id: "food", label: "Питание", icon: "🥗" },
  { id: "sport", label: "Спорт", icon: "🏋️" },
  { id: "relations", label: "Отношения", icon: "🤝" },
  { id: "work", label: "Работа", icon: "🧠" },
  { id: "care", label: "Уход", icon: "🧴" },
];

export function todayISO(){
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth()+1).padStart(2,"0");
  const dd = String(d.getDate()).padStart(2,"0");
  return `${yyyy}-${mm}-${dd}`;
}

export function isoAddDays(iso, delta){
  const d = new Date(iso+"T00:00:00");
  d.setDate(d.getDate()+delta);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth()+1).padStart(2,"0");
  const dd = String(d.getDate()).padStart(2,"0");
  return `${yyyy}-${mm}-${dd}`;
}

export function clamp(n, a, b){ return Math.max(a, Math.min(b, n)); }

export function slugify(s){
  return (s||"")
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 48) || "habit";
}

export function uid(prefix="h"){
  // collision-resistant enough for local app
  const rnd = crypto.getRandomValues(new Uint32Array(3));
  return `${prefix}${Date.now().toString(36)}_${rnd[0].toString(36)}${rnd[1].toString(36)}${rnd[2].toString(36)}`;
}

export function parseMilestones(text){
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

export function fmtBytes(n){
  if(!Number.isFinite(n)) return "—";
  const units = ["B","KB","MB","GB"];
  let u = 0; let v = n;
  while(v>=1024 && u<units.length-1){ v/=1024; u++; }
  return `${v.toFixed(u===0?0:1)} ${units[u]}`;
}

export function fnv1a(str){
  // 32-bit FNV-1a for corruption detection
  let h = 0x811c9dc5;
  for(let i=0;i<str.length;i++){
    h ^= str.charCodeAt(i);
    h = (h + ((h<<1)+(h<<4)+(h<<7)+(h<<8)+(h<<24))) >>> 0;
  }
  return ("0000000"+h.toString(16)).slice(-8);
}

export function pickDeterministic(list, seedStr){
  if(!list.length) return null;
  // simple deterministic hash -> index
  const h = parseInt(fnv1a(seedStr), 16);
  return list[h % list.length];
}

export function categoryLabel(catId){
  return CATEGORIES.find(c=>c.id===catId)?.label || catId;
}

export function categoryIcon(catId){
  return CATEGORIES.find(c=>c.id===catId)?.icon || "•";
}
