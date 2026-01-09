// storage.js — robust localStorage with backup + compression (no deps)
import { fnv1a } from "./utils.js";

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

export async function encodePayload(jsonStr){
  if(hasCompressionStreams()){
    const data = await gzipToBase64(jsonStr);
    return { mode:"gz", data, sum: fnv1a(data) };
  }
  // fallback: plain
  return { mode:"plain", data: jsonStr, sum: fnv1a(jsonStr) };
}

export async function decodePayload(payload){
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

export function getRawSizes(){
  const a = lsGet(KEY);
  const b = lsGet(KEY_BAK);
  return {
    main: a ? a.length : 0,
    bak: b ? b.length : 0
  };
}

export async function saveState(stateObj){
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

export async function loadStateOrNull(){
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

export function clearAll(){
  lsRemove(KEY);
  lsRemove(KEY_BAK);
}

export function exportPacked(){
  return lsGet(KEY) || "";
}

export async function importPacked(packedStr){
  // validate + write as main (and set previous as backup)
  const payload = JSON.parse(packedStr);
  await decodePayload(payload); // throws if invalid
  const prev = lsGet(KEY);
  if(prev) lsSet(KEY_BAK, prev);
  lsSet(KEY, JSON.stringify(payload));
}
