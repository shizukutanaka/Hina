<script>
'use strict';
(() => {
const $ = id => document.getElementById(id);
const M = HINA.M, PARAMS = HINA.PARAMS, TEXSZ = HINA.TEX, ATLAS = HINA.ATLAS;
const _rmMQ = matchMedia('(prefers-reduced-motion: reduce)');
let reduceMotion = _rmMQ.matches;
_rmMQ.addEventListener('change', e => { reduceMotion = e.matches; });

/* ---------- state ---------- */
let lang = 'ja', mode = 'easy', activeTab = 'preset';
let activePresetId = null, lastGachaSeed = null;
// Canonical [0, 4294967295] range a gacha seed must satisfy (rng()'s mulberry32 domain).
// Shared by loadState(), the ?seed= URL parser, and the manual seed <input> (Round 493) so the
// three sites that assign lastGachaSeed can't drift out of sync on what counts as valid.
function clampSeed(v){
  // Number() alone invents plausible seeds from empty strings and type-confusion values
  // (''→0, false→0, true→1, [5]→5). Only an actual number or non-empty string may parse.
  if ((typeof v!=='number' && typeof v!=='string') || (typeof v==='string' && v.trim()==='')) return null;
  const n=Math.round(Number(v));
  return (Number.isFinite(n)&&n>=0) ? Math.min(n,4294967295) : null;
}
// Native <input type=range> mutates its value (firing 'input' directly, with no preceding
// 'pointerdown') on Arrow keys AND Home/End/PageUp/PageDown — all five are "jump" keys, not just
// Arrow*. Round 491 added onkeydown captureUndo() for Arrow keys on both sliders below but missed
// Home/End/PageUp/PageDown, the same class of gap under a different key set (Round 496). Shared
// here so both sliders can't drift on which keys count as an edit needing a pre-edit snapshot.
const RANGE_JUMP_KEYS = new Set(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown']);
// Round 476: gacha category locks — full reroll only ever replaced everything; users who liked
// 90% of a result had no way to keep it. Locked categories are excluded from the reroll.
const GACHA_LOCK_TABS = ['body','face','hair','outfit','color'];
let gachaLocks = {body:false, face:false, hair:false, outfit:false, color:false};
// Round 512: download locations for the in-app upload guide. URLs live here (not in i18n) because
// they are language-independent — duplicating them per locale would just invite ja/en drift.
// They intentionally mirror docs/UPLOAD_GUIDE.md; if that doc's URLs change, update both.
const GUIDE_URLS = [
  ['guide.dl.vcc', 'https://vrchat.com/home/download'],
  ['guide.dl.univrm', 'https://github.com/vrm-c/UniVRM/releases'],
  ['guide.dl.conv', 'https://github.com/esperecyan/VRMConverterForVRChat'],
];
let params = HINA.defaults();
const META_DEFAULTS = {title:'', version:'', author:'', contact:'', reference:'', allowed:'OnlyAuthor', violent:'Disallow', sexual:'Disallow', commercial:'Disallow', license:'Redistribution_Prohibited', licenseUrl:''};
let meta = Object.assign({}, META_DEFAULTS);
// Round 479: expression editor. exprMix is avatar data (like meta), unlike gachaLocks which is a
// tool preference — it changes what the exported VRM looks like, so it's part of undo/persistence.
let exprMix = HINA.defaultExprMix();
// <details> open-state per emotion — transient (not persisted), reset by renderBody() rebuilds,
// same rationale as the Round 477 gachaLocks disclosure fix.
let exprEdOpen = {joy:false, angry:false, sorrow:false, fun:false};
let build = null;
const t = k => (HINA.I18N[lang] && HINA.I18N[lang][k]) || k;
// Strict byte→text boundary for .hina.json files. FileReader.readAsText() would instead
// replacement-decode malformed UTF-8 into U+FFFD before deserialize() could reject it.
function decodeJsonUtf8(bytes){ return new TextDecoder('utf-8',{fatal:true}).decode(bytes); }

const LS = 'hina.v1';
// Safari Private mode allows setItem but writes don't persist. Verify with a roundtrip
// (set probe → read back → delete). If readback fails, persistence is broken — surface this
// once at startup so users export JSON before they lose work.
let _lsBroken = false;
(function _probeLS(){
  try{
    const K='hina.probe', V=String(Date.now());
    localStorage.setItem(K, V);
    if (localStorage.getItem(K) !== V) _lsBroken = true;
    localStorage.removeItem(K);
  }catch(_){ _lsBroken = true; }
})();
function loadState(){
  try{
    const j = JSON.parse(localStorage.getItem(LS));
    if (!j){
      // First-time load: start with the first preset and respect browser language preference
      activePresetId = HINA.PRESETS[0].id; params = HINA.presetParams(HINA.PRESETS[0]);
      if (navigator.language && !navigator.language.toLowerCase().startsWith('ja')) lang = 'en';
      return;
    }
    params = HINA.sanitize(j.params);
    // Round 495: must go through sanitizeMeta() like params/exprMix below — j.meta is raw,
    // untrusted-origin data (localStorage can be tampered by a rogue extension, DevTools, or a
    // prior same-origin page) and Object.assign(meta, j.meta) with an own "__proto__" key from
    // JSON.parse reassigns meta's prototype via the Annex B [[Set]] accessor, the exact class of
    // bug Round 469 fixed for deserialize()'s paste/file-load/drag-drop paths — this was the one
    // remaining site still doing a raw merge.
    Object.assign(meta, HINA.sanitizeMeta(j.meta));
    if (j.lang==='en' || j.lang==='ja') lang = j.lang;
    if (j.mode==='detail') mode = 'detail';
    if (j.activeTab && TABS.includes(j.activeTab)) activeTab = j.activeTab;
    if (j.activePresetId && HINA.PRESETS.some(p=>p.id===j.activePresetId)) activePresetId = j.activePresetId;
    { const s = clampSeed(j.lastGachaSeed); if (s!==null) lastGachaSeed = s; }
    if (j.gachaLocks && typeof j.gachaLocks==='object')
      for(const k of GACHA_LOCK_TABS) gachaLocks[k] = typeof j.gachaLocks[k]==='boolean' ? j.gachaLocks[k] : false;
    exprMix = HINA.sanitizeExprMix(j.exprMix);
  }catch(e){}
}
// Multi-level undo/redo (Ctrl+Z / Ctrl+Shift+Z, Round 481) — bounded stacks capture state before
// user-initiated changes. MAX_UNDO caps memory (each entry is a small structuredClone of
// params/meta/exprMix, not geometry/images, so 20 entries is cheap regardless of avatar complexity).
const MAX_UNDO = 20;
let _undoStack = [], _redoStack = [], _undoAt = 0, _undoHintTimer = null;
function _snapState(){ return { p: structuredClone(params), m: structuredClone(meta), aid: activePresetId, seed: lastGachaSeed, emx: structuredClone(exprMix) }; }
function _restoreState(s){ params = s.p; meta = s.m; activePresetId = s.aid; lastGachaSeed = s.seed; exprMix = s.emx; }
function captureUndo(){
  const now = Date.now();
  // Debounce grouping preserved exactly as before: rapid successive edits (e.g. re-clicking a
  // slider within 1.5s) collapse into the ONE stack entry already pushed for this edit session,
  // rather than pushing a new entry per click — _undoAt only advances when we actually push.
  if (!_undoStack.length || now - _undoAt > 1500){
    _undoStack.push(_snapState());
    if (_undoStack.length > MAX_UNDO) _undoStack.shift();
    _redoStack = []; // a fresh edit invalidates any pending redo history (standard undo/redo semantics)
    _undoAt = now;
    // Flash hint bar to tell users undo is available (3 s then restore)
    const h = $('hint');
    if (h && !activeExpr){
      clearTimeout(_undoHintTimer);
      h.textContent = t('hint.undoReady');
      _undoHintTimer = setTimeout(()=>{ const h2=$('hint'); if(h2&&!activeExpr) h2.textContent=_hintDefault(); }, 3000);
    }
    const sr=$('srStatus'); if(sr) sr.textContent=t('hint.undoReady');
  }
}
function doUndo(){
  const sr=$('srStatus');
  if (_exporting){ showErr(t('btn.exporting')); return; }
  if (!_undoStack.length){ showErr(t('a11y.noUndo')); return; }
  _redoStack.push(_snapState());
  if (_redoStack.length > MAX_UNDO) _redoStack.shift();
  const s = _undoStack.pop();
  clearTimeout(_undoHintTimer);
  _restoreState(s);
  // Force the next captureUndo() to start a fresh debounce session rather than possibly still
  // grouping with whatever edit was captured just before this undo — otherwise a genuinely new
  // edit made within 1.5s of that PRE-undo capture would be silently skipped (never pushed) while
  // leaving _redoStack stale, so a later Ctrl+Shift+Z would jump to a now-irrelevant future state.
  _undoAt = 0;
  // rebuild() unconditionally resets the expression preview to neutral (same as every other
  // avatar-altering action), so no extra resync is needed here — the restored exprMix is
  // simply what the next expression-button click will read.
  const _undoFocusInPanel = $('tabBody').contains(document.activeElement);
  rebuild(); renderBody(false); saveState();
  if (_undoFocusInPanel){ const tb=$('tabBody'); if(tb) tb.focus(); }
  // Flash the new Ctrl+Shift+Z shortcut so redo is discoverable (mirrors captureUndo()'s
  // undoReady flash) — otherwise nothing in the UI ever reveals that redo exists. Appended to
  // the SAME srStatus announcement (not a separate one) so screen reader users learn this too,
  // not just sighted users watching the hint bar — gated on !activeExpr in both places so AT
  // users aren't told about a hint that isn't actually showing (hint bar shows expr text instead).
  const h=$('hint'), noExprActive=!activeExpr;
  if (h && noExprActive){
    h.textContent = t('hint.redoReady');
    _undoHintTimer = setTimeout(()=>{ const h2=$('hint'); if(h2&&!activeExpr) h2.textContent=_hintDefault(); }, 3000);
  }
  if(sr) sr.textContent = noExprActive ? t('a11y.undone')+' — '+t('hint.redoReady') : t('a11y.undone');
}
function doRedo(){
  const sr=$('srStatus');
  if (_exporting){ showErr(t('btn.exporting')); return; }
  if (!_redoStack.length){ showErr(t('a11y.noRedo')); return; }
  _undoStack.push(_snapState());
  if (_undoStack.length > MAX_UNDO) _undoStack.shift();
  const s = _redoStack.pop();
  clearTimeout(_undoHintTimer);
  _restoreState(s);
  _undoAt = 0; // same rationale as doUndo() — start the next edit as a fresh debounce session
  const _redoFocusInPanel = $('tabBody').contains(document.activeElement);
  rebuild(); renderBody(false); saveState();
  if (_redoFocusInPanel){ const tb=$('tabBody'); if(tb) tb.focus(); }
  // Flash hint.undoReady again after redoing (mirrors doUndo()'s hint.redoReady flash) — the
  // redo just made undo available again, and the existing key says exactly that. Same
  // combined-srStatus rationale as doUndo(): screen reader users should learn this too.
  const h=$('hint'), noExprActive=!activeExpr;
  if (h && noExprActive){
    h.textContent = t('hint.undoReady');
    _undoHintTimer = setTimeout(()=>{ const h2=$('hint'); if(h2&&!activeExpr) h2.textContent=_hintDefault(); }, 3000);
  }
  if(sr) sr.textContent = noExprActive ? t('a11y.redone')+' — '+t('hint.undoReady') : t('a11y.redone');
}

let _errTimer = null;
let _srAlertTimer = null;
function showErr(msg){
  const sr=$('srStatus'); if(sr) sr.textContent=msg;
  const sa=$('srAlert'); if(sa){ clearTimeout(_srAlertTimer); sa.textContent=''; requestAnimationFrame(()=>{ const a=$('srAlert'); if(a) a.textContent=msg; _srAlertTimer=setTimeout(()=>{ const a2=$('srAlert'); if(a2) a2.textContent=''; },5500); }); }
  const h=$('hint'); if(h){ clearTimeout(_errTimer); h.textContent=msg; h.style.color='var(--err)';
    _errTimer=setTimeout(()=>{ if($('hint')){ $('hint').style.color='';
      $('hint').textContent=activeExpr?t('expr.'+activeExpr)+' — '+t('hint.exprOff'):_hintDefault(); }},4500); }
}
// Safely extract a human-readable message from any thrown value (Error, string, null, plain object, etc.)
// — avoids "Error: undefined" in the hint bar when non-Error values are thrown.
const _errMsg = e => { try{ return (e && typeof e.message==='string' && e.message) || String(e); }catch(_){ return 'unknown error'; } };
let _saveTimer = null, _saveBadgeTimer = null;
function saveState(){
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(()=>{
    try{
      localStorage.setItem(LS, JSON.stringify({params, meta, lang, mode, activeTab, activePresetId, lastGachaSeed, gachaLocks, exprMix}));
      const b=$('autoSaveBadge');
      if (b){
        b.removeAttribute('aria-hidden'); b.textContent=t('hint.saved'); b.style.color='var(--ok)';
        b.style.opacity='1';
        clearTimeout(_saveBadgeTimer);
        _saveBadgeTimer=setTimeout(()=>{ const b2=$('autoSaveBadge'); if(b2){ b2.style.opacity='0'; setTimeout(()=>{ if(b2&&b2.style.opacity==='0'){ b2.setAttribute('aria-hidden','true'); b2.textContent=''; } },400); } },2000);
      }
    }catch(e){
      clearTimeout(_saveBadgeTimer);
      // localStorage broken (private browsing/quota) — showErr() once per transition only.
      const wasBroken=_lsBroken; _lsBroken=true;
      const b=$('autoSaveBadge');
      if (b){ b.removeAttribute('aria-hidden'); b.textContent=t('hint.saveFail'); b.style.color='var(--warn)'; b.style.opacity='1'; }
      if (!wasBroken) showErr(t('hint.saveFail'));
    }
  }, 500);
}

/* ---------- texture atlas (2D canvas → WebGL + PNG export) ---------- */
const atlas = document.createElement('canvas');
atlas.width = atlas.height = TEXSZ;
const ax = atlas.getContext('2d');

function drawEye(r, p){
  const [x0,y0,x1,y1] = r, w = x1-x0, h = y1-y0;
  ax.save(); ax.translate(x0,y0);
  const cx=w/2, cy=h*0.54, rx=w*0.40, ry=h*0.40;
  const shape = p.eyeShape;
  // sclera
  ax.save(); ax.translate(cx,cy);
  if (shape==='tare') ax.rotate(0.16);
  else if (shape==='tsuri') ax.rotate(-0.16);
  const ryS = shape==='jito' ? ry*0.62 : ry;
  ax.beginPath(); ax.ellipse(0, shape==='jito'? h*0.06:0, rx, ryS, 0, 0, Math.PI*2);
  ax.fillStyle = '#ffffff'; ax.fill();
  ax.clip();
  // iris
  const ir = Math.min(rx,ryS)*1.18*p.irisSize;
  const g1 = ax.createLinearGradient(0,-ir,0,ir);
  g1.addColorStop(0, HINA.shade(p.eyeColor,0.55));
  g1.addColorStop(0.55, p.eyeColor);
  g1.addColorStop(1, HINA.shade(p.eyeColor,1.55));
  ax.beginPath(); ax.ellipse(0, h*0.02, ir*0.78, ir, 0, 0, Math.PI*2);
  ax.fillStyle = g1; ax.fill();
  // pupil
  ax.beginPath(); ax.ellipse(0, h*0.03, ir*0.30, ir*0.42, 0, 0, Math.PI*2);
  ax.fillStyle = HINA.shade(p.eyeColor,0.32); ax.fill();
  // highlights
  ax.fillStyle = 'rgba(255,255,255,0.95)';
  ax.beginPath(); ax.ellipse(-ir*0.30, -ir*0.34, ir*0.22, ir*0.26, 0, 0, Math.PI*2); ax.fill();
  ax.fillStyle = 'rgba(255,255,255,0.55)';
  ax.beginPath(); ax.ellipse(ir*0.30, ir*0.40, ir*0.11, ir*0.13, 0, 0, Math.PI*2); ax.fill();
  ax.restore();
  // top lash
  ax.save(); ax.translate(cx,cy);
  if (shape==='tare') ax.rotate(0.16); else if (shape==='tsuri') ax.rotate(-0.16);
  ax.beginPath();
  ax.ellipse(0, shape==='jito'? h*0.06:0, rx*1.06, ryS*1.06, 0, Math.PI*1.06, Math.PI*1.94);
  ax.lineWidth = h*0.13; ax.strokeStyle = HINA.shade(p.hairColor,0.30);
  ax.lineCap = 'round'; ax.stroke();
  ax.restore();
  ax.restore();
}

function drawBrow(r, p, mirror){
  const [x0,y0,x1,y1]=r, w=x1-x0, h=y1-y0;
  ax.save(); ax.translate(x0+w/2, y0+h/2);
  if (mirror) ax.scale(-1,1);
  ax.strokeStyle = HINA.shade(p.hairColor,0.62);
  ax.lineWidth = h*0.30; ax.lineCap='round';
  ax.beginPath();
  if (p.browType==='straight'){ ax.moveTo(-w*0.34, 0); ax.lineTo(w*0.34, -h*0.04); }
  else if (p.browType==='arch'){ ax.moveTo(-w*0.34, h*0.10); ax.quadraticCurveTo(0,-h*0.30, w*0.34, h*0.06); }
  else { ax.moveTo(-w*0.34, h*0.08); ax.quadraticCurveTo(0,-h*0.14, w*0.34, -h*0.02); }
  ax.stroke();
  ax.restore();
}

function drawAtlas(p){
  ax.clearRect(0,0,TEXSZ,TEXSZ);
  // solid blocks
  const block = (name, color) => { const b=ATLAS[name]; ax.fillStyle=color; ax.fillRect(b[0],b[1],64,64); };
  block('skin', p.skinTone);
  block('hair', p.hairColor);
  block('clothMain', p.clothMain);
  block('clothSub', p.clothSub);
  block('accent', p.clothAccent);
  block('shoe', p.shoeColor);
  block('white', '#f6f6f8');
  block('hairHi', HINA.shade(p.hairColor,1.4));
  // face parts
  drawEye(ATLAS.eyeL, p);
  // mirror eyeL → eyeR
  const eL=ATLAS.eyeL, eR=ATLAS.eyeR;
  ax.save(); ax.translate(eR[0]+(eR[2]-eR[0]), eR[1]); ax.scale(-1,1);
  ax.drawImage(atlas, eL[0],eL[1],eL[2]-eL[0],eL[3]-eL[1], 0,0,eR[2]-eR[0],eR[3]-eR[1]);
  ax.restore();
  drawBrow(ATLAS.browL, p, false);
  drawBrow(ATLAS.browR, p, true);
  // mouth — rx scales with mouthW so texture matches 3D ellipse (max w*0.47 stays within atlas half-width)
  { const r=ATLAS.mouth, w=r[2]-r[0], h=r[3]-r[1];
    ax.save(); ax.translate(r[0]+w/2, r[1]+h/2);
    const g = ax.createLinearGradient(0,-h*0.3,0,h*0.36);
    g.addColorStop(0,'#8a3c46'); g.addColorStop(1,'#c96a72');
    ax.fillStyle=g;
    ax.beginPath(); ax.ellipse(0,0,w*0.32*p.mouthW,h*0.34,0,0,Math.PI*2); ax.fill();
    ax.fillStyle='rgba(60,20,28,0.85)';
    ax.beginPath(); ax.ellipse(0,-h*0.06,w*0.20*p.mouthW,h*0.16,0,0,Math.PI*2); ax.fill();
    ax.restore(); }
  // blush (alpha < 0.5 discarded by MASK → radius scales with intensity)
  { const r=ATLAS.blush, w=r[2]-r[0];
    if (p.blush>0.02){
      const cx=r[0]+w/2, cy=r[1]+w/2;
      const g=ax.createRadialGradient(cx,cy,0,cx,cy,w*0.48);
      const a=Math.min(1, 0.45+p.blush*0.55);
      g.addColorStop(0,'rgba(244,138,150,'+a+')');
      g.addColorStop(1,'rgba(244,138,150,0)');
      ax.fillStyle=g; ax.beginPath(); ax.arc(cx,cy,w*0.48,0,Math.PI*2); ax.fill();
    } }
}

/* ---------- WebGL renderer ---------- */
const cv = $('gl');
let gl = null;
try{ gl = cv.getContext('webgl', {antialias:true, alpha:false}); }catch(e){}
const GLOK = !!gl;

function compile(vs, fs){
  const mk=(ty,src)=>{ const s=gl.createShader(ty); gl.shaderSource(s,src); gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const pr=gl.createProgram();
  gl.attachShader(pr,mk(gl.VERTEX_SHADER,vs)); gl.attachShader(pr,mk(gl.FRAGMENT_SHADER,fs));
  gl.linkProgram(pr);
  if(!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  return pr;
}

let progMain, progFlat, bufPos, bufNrm, bufUv, bufIdx, bufShadow, tex;
let locM = {}, locF = {};
if (GLOK){
  progMain = compile(
    'attribute vec3 aPos;attribute vec3 aNrm;attribute vec2 aUv;'+
    'uniform mat4 uVP;varying vec3 vN;varying vec2 vUv;varying vec3 vW;'+
    'void main(){vN=aNrm;vUv=aUv;vW=aPos;gl_Position=uVP*vec4(aPos,1.0);}',
    '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n'+
    'varying vec3 vN;varying vec2 vUv;varying vec3 vW;'+
    'uniform sampler2D uTex;uniform vec3 uLight;uniform vec3 uEye;'+
    'void main(){vec4 c=texture2D(uTex,vUv);if(c.a<0.5)discard;'+
    'vec3 N=normalize(vN);float nl=dot(N,uLight)*0.5+0.5;'+
    'float s=mix(0.62,1.0,step(0.42,nl));'+
    'vec3 V=normalize(uEye-vW);float rim=pow(1.0-max(dot(N,V),0.0),3.0)*0.16;'+
    'vec3 col=c.rgb*s+rim*vec3(0.55,0.75,0.80);'+
    'gl_FragColor=vec4(col,1.0);}');
  progFlat = compile(
    'attribute vec3 aPos;attribute vec3 aNrm;uniform mat4 uVP;uniform float uW;'+
    'void main(){gl_Position=uVP*vec4(aPos+aNrm*uW,1.0);}',
    'precision mediump float;uniform vec4 uColor;void main(){gl_FragColor=uColor;}');
  locM = {aPos:gl.getAttribLocation(progMain,'aPos'), aNrm:gl.getAttribLocation(progMain,'aNrm'),
          aUv:gl.getAttribLocation(progMain,'aUv'), uVP:gl.getUniformLocation(progMain,'uVP'),
          uTex:gl.getUniformLocation(progMain,'uTex'), uLight:gl.getUniformLocation(progMain,'uLight'),
          uEye:gl.getUniformLocation(progMain,'uEye')};
  locF = {aPos:gl.getAttribLocation(progFlat,'aPos'), aNrm:gl.getAttribLocation(progFlat,'aNrm'),
          uVP:gl.getUniformLocation(progFlat,'uVP'), uW:gl.getUniformLocation(progFlat,'uW'),
          uColor:gl.getUniformLocation(progFlat,'uColor')};
  bufPos=gl.createBuffer(); bufNrm=gl.createBuffer(); bufUv=gl.createBuffer();
  bufIdx=gl.createBuffer(); bufShadow=gl.createBuffer();
  tex=gl.createTexture();
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0.066,0.075,0.090,1);
}

function uploadTexture(){
  if (!GLOK || _glLost) return;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE, atlas);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
}

/* skinning + animation state */
let basePos, baseNrm, morphPos, skPos, skNrm, nVerts=0, outlineCount=0;
let localQ=[], worldMats=[], skinMats=[];
let chains=[];           // [{boneIdxs, pts, prev, segs, bindDirs}]
let morphW={}, morphDirty=true;
let activeExpr = null;
let camYaw=Math.PI, camPitch=0.10, camDist=2.6, camTarget=[0,0.8,0];
let gazeX=0, gazeY=0;
let blinkT=1.8, blinkPhase=-1;

function uploadGeometry(){
  const g = build.geom;
  nVerts = g.pos.length/3;
  basePos = new Float32Array(g.pos);
  baseNrm = new Float32Array(g.nrm);
  morphPos = new Float32Array(basePos);
  skPos = new Float32Array(basePos.length);
  skNrm = new Float32Array(baseNrm.length);
  morphDirty = true;
  // outline excludes face parts (face verts/indices appended last)
  const fs = build.faceStart, idx = g.idx;
  outlineCount = idx.length;
  for(let i=0;i<idx.length;i+=3){
    if (idx[i]>=fs || idx[i+1]>=fs || idx[i+2]>=fs){ outlineCount=i; break; }
  }
  if (!GLOK || _glLost) return;
  gl.bindBuffer(gl.ARRAY_BUFFER, bufUv);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(g.uv), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufIdx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(g.idx), gl.STATIC_DRAW);
  // floor shadow ellipse fan
  const H = build.dims.H, sh=[0,0.0015,0];
  for(let i=0;i<=24;i++){ const a=i/24*Math.PI*2;
    sh.push(Math.cos(a)*H*0.14, 0.0015, Math.sin(a)*H*0.11); }
  gl.bindBuffer(gl.ARRAY_BUFFER, bufShadow);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(sh), gl.STATIC_DRAW);
  // scale camDist proportionally so framing is consistent across avatar heights
  const prevH = camTarget[1] / 0.55;
  if (prevH > 0 && Math.abs(prevH - H) > 0.001) camDist = M.clamp(camDist * H / prevH, 0.6, 8);
  camTarget=[0, H*0.55, 0];
}

function initSprings(){
  chains = build.springs.map(sp=>{
    const pts = sp.boneIdxs.map(bi=>build.bones[bi].w.slice());
    const segs=[], bindOff=[];
    for(let i=1;i<pts.length;i++){
      segs.push(M.len(M.sub(pts[i],pts[i-1])));
      bindOff.push(M.sub(pts[i],pts[i-1]));
    }
    return {boneIdxs:sp.boneIdxs, pts, prev:pts.map(p=>p.slice()), segs, bindOff,
            bind:pts.map(p=>p.slice())};
  });
}

function applyMorphs(){
  morphPos.set(basePos);
  const sp = build.morphs.sparse;
  for(const name in morphW){
    const w = morphW[name];
    if (!w) continue;
    for(const e of sp[name]){
      morphPos[e[0]*3]   += e[1]*w;
      morphPos[e[0]*3+1] += e[2]*w;
      morphPos[e[0]*3+2] += e[3]*w;
    }
  }
  morphDirty = false;
}

// Expression preview: set/clear a locked morph for the preview bar
const EXPR_LABELS = {a:'a',i:'i',u:'u',e:'e',o:'o',blink:'blk',joy:'joy',angry:'ang',sorrow:'sor',fun:'fun'};
function setExpr(name){
  activeExpr = name || null;
  morphW = {};
  // Round 479: for the 4 user-editable emotions, preview the actual export mix (weights/100)
  // instead of a fixed weight-1 single morph, so what you see always matches what you export.
  if (activeExpr){
    if (HINA.EXPR_EDITABLE.includes(activeExpr)){
      const mx = exprMix[activeExpr];
      for (const m in mx) morphW[m] = mx[m]/100;
    } else morphW[activeExpr] = 1;
  }
  morphDirty = true;
  const hintEl = $('hint');
  if (hintEl) hintEl.textContent = activeExpr
    ? t('expr.'+activeExpr) + ' — ' + t('hint.exprOff')
    : _hintDefault();
  const srEl = $('srStatus');
  if (srEl) srEl.textContent = activeExpr
    ? t('a11y.exprActive').replace('{expr}', t('expr.'+activeExpr))
    : t('a11y.exprNeutral');
  const bar = $('exprBar');
  if (!bar) return;
  bar.querySelectorAll('.eBtn').forEach(b => {
    const isActive = b.dataset.expr === (activeExpr || '');
    b.classList.toggle('active', isActive);
    b.setAttribute('aria-pressed', String(isActive));
  });
}
function buildExprBar(){
  const bar = $('exprBar');
  if (!bar || !build) return;
  const prevExprFocus = bar.contains(document.activeElement) ? document.activeElement.dataset.expr : undefined;
  bar.innerHTML = '';
  const activeKey = activeExpr === null ? '' : activeExpr;
  const nb = document.createElement('button');
  nb.type = 'button';
  nb.className = 'eBtn' + (activeExpr === null ? ' active' : '');
  nb.dataset.expr = '';
  nb.textContent = 'N';
  nb.title = t('expr.neutral');
  nb.setAttribute('aria-label', t('expr.neutral'));
  nb.setAttribute('aria-pressed', String(activeExpr === null));
  nb.setAttribute('tabindex', activeKey === '' ? '0' : '-1');
  nb.addEventListener('click', () => setExpr(null));
  bar.append(nb);
  for(const name of build.morphs.names){
    if (name === 'blink_l' || name === 'blink_r') continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eBtn' + (activeExpr === name ? ' active' : '');
    b.dataset.expr = name;
    b.textContent = EXPR_LABELS[name] || name.slice(0,3);
    b.title = t('expr.'+name) || name;
    b.setAttribute('aria-label', t('expr.'+name) || name);
    b.setAttribute('aria-pressed', String(activeExpr === name));
    b.setAttribute('tabindex', activeKey === name ? '0' : '-1');
    b.addEventListener('click', () => setExpr(activeExpr === name ? null : name));
    bar.append(b);
  }
  // Restore focus if it was on an expression button before the rebuild
  if (prevExprFocus !== undefined){
    const target=bar.querySelector(`[data-expr="${prevExprFocus}"]`)||bar.querySelector('.eBtn');
    if(target){
      bar.querySelectorAll('.eBtn').forEach(b=>b.setAttribute('tabindex','-1'));
      target.setAttribute('tabindex','0');
      target.focus();
    }
  }
}

function poseAndSkin(time){
  const bones = build.bones, idx = build.idx;
  const n = bones.length;
  if (localQ.length!==n){ localQ=[]; worldMats=[]; skinMats=[];
    for(let i=0;i<n;i++){ localQ.push(M.qid()); worldMats.push(M.mId()); skinMats.push(M.mId()); } }
  for(let i=0;i<n;i++) localQ[i]=M.qid();
  const breath = reduceMotion ? 0 : Math.sin(time*0.0014);
  // relaxed A-pose (preview only — export stays T-pose)
  localQ[idx.lUA] = M.qAxis([0,0,1],  0.96 + breath*0.015);
  localQ[idx.rUA] = M.qAxis([0,0,1], -0.96 - breath*0.015);
  localQ[idx.lLA] = M.qAxis([0,0,1],  0.10);
  localQ[idx.rLA] = M.qAxis([0,0,1], -0.10);
  localQ[idx.chest] = M.qAxis([1,0,0], breath*0.022);
  localQ[idx.head]  = M.qAxis([0,1,0], (reduceMotion?0:Math.sin(time*0.0006))*0.05);
  const gq = reduceMotion ? M.qid() : M.qMul(M.qAxis([0,1,0], gazeX*0.22), M.qAxis([1,0,0], -gazeY*0.14));
  localQ[idx.lE]=gq; localQ[idx.rE]=gq;
  const bob = reduceMotion ? 0 : Math.sin(time*0.0014)*0.004*build.dims.H;
  for(let i=0;i<n;i++){
    const b=bones[i];
    const pw = b.parent>=0 ? bones[b.parent].w : [0,0,0];
    const lt = [b.w[0]-pw[0], b.w[1]-pw[1] + (b.parent<0?bob:0), b.w[2]-pw[2]];
    const lm = M.mCompose(localQ[i], lt);
    worldMats[i] = b.parent>=0 ? M.mMul(worldMats[b.parent], lm) : lm;
  }
  // spring chains
  if (!params.springOff && chains.length && !reduceMotion){
    const col = build.collider;
    const cc = M.mApply(worldMats[col.bone], col.offset);
    const headW = worldMats[build.idx.head];
    for(const ch of chains){
      const root = build.bones[ch.boneIdxs[0]];
      const anchor = M.mApply(worldMats[root.parent],
        M.sub(ch.bind[0], build.bones[root.parent].w));
      ch.pts[0] = anchor;
      const drag = M.clamp(params.hairDrag,0,1)*0.10;
      const stiff = params.hairStiff*0.16;
      for(let i=1;i<ch.pts.length;i++){
        const cur=ch.pts[i], prev=ch.prev[i];
        const vel=M.scale(M.sub(cur,prev), 1-drag);
        let nx=M.add(cur, vel);
        nx[1]-= params.hairGrav*0.0016;
        // stiffness: pull toward bind offset (rotated by head)
        const rest=M.add(ch.pts[i-1], M.mApplyRot(headW, ch.bindOff[i-1]));
        nx=M.add(nx, M.scale(M.sub(rest,nx), stiff));
        ch.prev[i]=cur;
        // distance constraint
        const d=M.sub(nx, ch.pts[i-1]), L=M.len(d)||1e-6;
        nx=M.add(ch.pts[i-1], M.scale(d, ch.segs[i-1]/L));
        // head collider
        const dc=M.sub(nx, cc), Lc=M.len(dc);
        if (Lc < col.radius) nx=M.add(cc, M.scale(dc, col.radius/(Lc||1e-6)));
        ch.pts[i]=nx;
      }
      // bone transforms from particles
      for(let k=0;k<ch.boneIdxs.length;k++){
        const bi=ch.boneIdxs[k];
        const a = k<ch.pts.length-1 ? k : k-1;
        const bd=M.norm(M.sub(ch.bind[a+1], ch.bind[a]));
        const cd=M.norm(M.sub(ch.pts[a+1], ch.pts[a]));
        const R=M.qFromTo(bd,cd);
        skinMats[bi]=M.mMul(M.mCompose(R, ch.pts[k]), M.mT(-ch.bind[k][0],-ch.bind[k][1],-ch.bind[k][2]));
      }
    }
  }
  for(let i=0;i<n;i++){
    const isChain = !bones[i].hb && !params.springOff && chains.length && !reduceMotion;
    if (isChain) continue; // already set
    skinMats[i]=M.mMul(worldMats[i], M.mT(-bones[i].w[0],-bones[i].w[1],-bones[i].w[2]));
  }
  // CPU skin
  const g=build.geom, J=g.jnt, W=g.wgt;
  for(let v=0;v<nVerts;v++){
    const px=morphPos[v*3], py=morphPos[v*3+1], pz=morphPos[v*3+2];
    let x=0,y=0,z=0, dom=0, domW=-1;
    for(let k=0;k<4;k++){
      const w=W[v*4+k]; if(!w) continue;
      const m=skinMats[J[v*4+k]];
      x+=w*(m[0]*px+m[4]*py+m[8]*pz+m[12]);
      y+=w*(m[1]*px+m[5]*py+m[9]*pz+m[13]);
      z+=w*(m[2]*px+m[6]*py+m[10]*pz+m[14]);
      if (w>domW){domW=w;dom=J[v*4+k];}
    }
    skPos[v*3]=x; skPos[v*3+1]=y; skPos[v*3+2]=z;
    const m=skinMats[dom], nx0=baseNrm[v*3], ny0=baseNrm[v*3+1], nz0=baseNrm[v*3+2];
    skNrm[v*3]  =m[0]*nx0+m[4]*ny0+m[8]*nz0;
    skNrm[v*3+1]=m[1]*nx0+m[5]*ny0+m[9]*nz0;
    skNrm[v*3+2]=m[2]*nx0+m[6]*ny0+m[10]*nz0;
  }
}

/* camera matrices */
function perspective(fovy,aspect,near,far){
  const f=1/Math.tan(fovy/2), nf=1/(near-far);
  return [f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0];
}
function lookAt(eye,ct,up){
  const z=M.norm(M.sub(eye,ct)), x=M.norm(M.cross(up,z)), y=M.cross(z,x);
  return [x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0,
          -M.dot(x,eye),-M.dot(y,eye),-M.dot(z,eye),1];
}

function resize(){
  const dpr=Math.min(devicePixelRatio||1,2);
  const w=cv.clientWidth, h=cv.clientHeight;
  if (cv.width!==w*dpr||cv.height!==h*dpr){ cv.width=w*dpr; cv.height=h*dpr; if(GLOK) gl.viewport(0,0,cv.width,cv.height); }
}

function renderFrame(time){
  if (!build || !GLOK || _glLost) return;
  resize();
  // blink — suppressed when an expression is locked via the preview bar
  if (!activeExpr && !reduceMotion){
    blinkT -= 1/60;
    if (blinkT<=0 && blinkPhase<0){ blinkPhase=0; }
    if (blinkPhase>=0){
      blinkPhase += 1/9;
      const w = blinkPhase<0.5 ? blinkPhase*2 : Math.max(0,2-blinkPhase*2);
      if (morphW.blink!==w){ morphW.blink=w; morphDirty=true; }
      if (blinkPhase>=1){ blinkPhase=-1; blinkT=1.8+Math.random()*2.6; morphW.blink=0; morphDirty=true; }
    }
  }
  if (morphDirty) applyMorphs();
  poseAndSkin(time);
  const eye=[camTarget[0]+Math.sin(camYaw)*Math.cos(camPitch)*camDist,
             camTarget[1]+Math.sin(camPitch)*camDist,
             camTarget[2]+Math.cos(camYaw)*Math.cos(camPitch)*camDist];
  const vp=M.mMul(perspective(0.62, cv.width/cv.height, 0.05, 60), lookAt(eye,camTarget,[0,1,0]));
  gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);

  // shadow
  gl.useProgram(progFlat);
  gl.uniformMatrix4fv(locF.uVP,false,vp);
  gl.uniform1f(locF.uW,0);
  gl.uniform4f(locF.uColor,0,0,0,0.30);
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false);
  gl.bindBuffer(gl.ARRAY_BUFFER, bufShadow);
  gl.enableVertexAttribArray(locF.aPos);
  gl.vertexAttribPointer(locF.aPos,3,gl.FLOAT,false,0,0);
  gl.disableVertexAttribArray(locF.aNrm);
  gl.vertexAttrib3f(locF.aNrm,0,0,0);
  gl.drawArrays(gl.TRIANGLE_FAN,0,26);
  gl.depthMask(true); gl.disable(gl.BLEND);

  // upload skinned attribs
  gl.bindBuffer(gl.ARRAY_BUFFER, bufPos);
  gl.bufferData(gl.ARRAY_BUFFER, skPos, gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, bufNrm);
  gl.bufferData(gl.ARRAY_BUFFER, skNrm, gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufIdx);

  // outline (front-cull, body only)
  gl.useProgram(progFlat);
  gl.uniformMatrix4fv(locF.uVP,false,vp);
  gl.uniform1f(locF.uW, build.dims.H*0.0035);
  gl.uniform4f(locF.uColor, 0.07,0.06,0.09,1);
  gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT);
  gl.bindBuffer(gl.ARRAY_BUFFER, bufPos);
  gl.enableVertexAttribArray(locF.aPos);
  gl.vertexAttribPointer(locF.aPos,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER, bufNrm);
  gl.enableVertexAttribArray(locF.aNrm);
  gl.vertexAttribPointer(locF.aNrm,3,gl.FLOAT,false,0,0);
  gl.drawElements(gl.TRIANGLES, outlineCount, gl.UNSIGNED_SHORT, 0);
  gl.disable(gl.CULL_FACE);

  // main toon
  gl.useProgram(progMain);
  gl.uniformMatrix4fv(locM.uVP,false,vp);
  gl.uniform3f(locM.uLight, 0.42,0.76,-0.50);
  gl.uniform3fv(locM.uEye, eye);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(locM.uTex,0);
  gl.bindBuffer(gl.ARRAY_BUFFER, bufPos);
  gl.enableVertexAttribArray(locM.aPos);
  gl.vertexAttribPointer(locM.aPos,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER, bufNrm);
  gl.enableVertexAttribArray(locM.aNrm);
  gl.vertexAttribPointer(locM.aNrm,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER, bufUv);
  gl.enableVertexAttribArray(locM.aUv);
  gl.vertexAttribPointer(locM.aUv,2,gl.FLOAT,false,0,0);
  gl.drawElements(gl.TRIANGLES, build.geom.idx.length, gl.UNSIGNED_SHORT, 0);
}

/* ---------- camera input ---------- */
(()=>{
  // Round 528: the rotate anchor is per-pointer (ptrs holds each pointer's own last position),
  // not a shared px/py. The shared anchor was the §3-4 view-jump bug: a second finger's
  // pointerdown overwrote it, so when that finger lifted, the first finger's next move computed
  // its delta against the OTHER finger's position — measured 1.5 rad of spin for a 10px move
  // (CDP touch repro). Deleting the shared state deletes the defect: the Map already stores
  // exactly the right anchor for every pointer, in both the drag and pinch branches.
  let drag=false;
  const ptrs=new Map();
  cv.addEventListener('pointerdown',e=>{
    cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId,[e.clientX,e.clientY]);
    drag=true; cv.classList.add('drag');
  });
  cv.addEventListener('pointermove',e=>{
    const r=cv.getBoundingClientRect();
    if (!drag){
      gazeX=M.clamp(((e.clientX-r.left)/r.width-0.5)*2, -1, 1);
      gazeY=M.clamp(((e.clientY-r.top)/r.height-0.5)*2, -1, 1);
      return;
    }
    // a pointer that never went down on the canvas (e.g. the mouse hovering across it while a
    // touch drag is in progress) must not steer the camera or join the pinch math
    if (!ptrs.has(e.pointerId)) return;
    if (ptrs.size===2){
      const old=[...ptrs.values()];
      const oldMidY=(old[0][1]+old[1][1])/2;
      const d0=Math.hypot(old[0][0]-old[1][0], old[0][1]-old[1][1]);
      ptrs.set(e.pointerId,[e.clientX,e.clientY]);
      const cur=[...ptrs.values()];
      const newMidY=(cur[0][1]+cur[1][1])/2;
      const d1=Math.hypot(cur[0][0]-cur[1][0], cur[0][1]-cur[1][1]);
      if (d0>0) camDist=M.clamp(camDist*d0/d1, 0.6, 8);
      // Two-finger vertical drag pans camTarget (same as Shift+↑↓ on desktop)
      const H0=build?build.dims.H:1.45;
      const dy=(newMidY-oldMidY)/cv.getBoundingClientRect().height;
      camTarget[1]=M.clamp(camTarget[1]-dy*H0*1.5, 0, H0*1.1);
      return;
    }
    const prev=ptrs.get(e.pointerId);
    camYaw -= (e.clientX-prev[0])*0.008;
    camPitch = M.clamp(camPitch+(e.clientY-prev[1])*0.006, -0.5, 1.25);
    ptrs.set(e.pointerId,[e.clientX,e.clientY]);
  });
  const up=e=>{ ptrs.delete(e.pointerId); if(!ptrs.size){drag=false; cv.classList.remove('drag');} };
  cv.addEventListener('pointerup',up); cv.addEventListener('pointercancel',up);
  cv.addEventListener('wheel',e=>{ e.preventDefault();
    camDist=M.clamp(camDist*(1+e.deltaY*0.0012), 0.6, 8); },{passive:false});
  cv.addEventListener('dblclick',()=>{ const H0=build?build.dims.H:1.45;
    camYaw=Math.PI; camPitch=0.10; camDist=H0*1.85; camTarget=[0,H0*0.55,0];
    const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.viewReset'); });
  // keyboard camera control (WCAG 2.1.1 — preview must be operable without a pointer)
  cv.addEventListener('keydown',e=>{
    const rot=0.18, zoom=0.12; let used=true;
    const H0=build?build.dims.H:1.45;
    const _prev = {pitch:camPitch, dist:camDist, ty:camTarget[1]};
    switch(e.key){
      case 'ArrowLeft':  camYaw += rot; break;
      case 'ArrowRight': camYaw -= rot; break;
      case 'ArrowUp':
        // Shift+↑ pans the camera target up (inspect face); plain ↑ orbits upward
        if (e.shiftKey) camTarget[1]=M.clamp(camTarget[1]+0.08*H0, 0, H0*1.1);
        else camPitch=M.clamp(camPitch+rot, -0.5, 1.25); break;
      case 'ArrowDown':
        if (e.shiftKey) camTarget[1]=M.clamp(camTarget[1]-0.08*H0, 0, H0*1.1);
        else camPitch=M.clamp(camPitch-rot, -0.5, 1.25); break;
      case '+': case '=': camDist=M.clamp(camDist*(1-zoom), 0.6, 8); break;
      case '-': case '_': camDist=M.clamp(camDist*(1+zoom), 0.6, 8); break;
      // Home resets all camera state including the pan target
      case 'Home': case '0': camYaw=Math.PI; camPitch=0.10; camDist=H0*1.85; camTarget=[0,H0*0.55,0];
        { const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.viewReset'); } break;
      default: used=false;
    }
    if (used){ e.preventDefault();
      // Announce when a clamp limit is reached so SR users know why nothing moved (WCAG 4.1.3)
      if (/^Arrow/.test(e.key) && _prev.pitch===camPitch && _prev.dist===camDist && _prev.ty===camTarget[1]
          && (e.key==='ArrowUp' || e.key==='ArrowDown')){
        const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.viewLimit');
      } else if ((e.key==='+'||e.key==='='||e.key==='-'||e.key==='_') && _prev.dist===camDist){
        const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.viewLimit');
      }
    }
  });
})();

/* ---------- UI ---------- */
const TABS=['preset','body','face','hair','outfit','color','phys','out'];

function el(tag, attrs, ...kids){
  const e=document.createElement(tag);
  for(const k in attrs||{}){
    if (k==='class') e.className=attrs[k];
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
    else e.setAttribute(k, attrs[k]);
  }
  for(const c of kids) e.append(c);
  return e;
}

function renderTabs(){
  const nav=$('tabs'); nav.textContent='';
  for(const tb of TABS){
    nav.append(el('button',{
      type:'button', id:'tab-'+tb, class:'tab', role:'tab',
      'aria-selected':String(tb===activeTab),
      'aria-controls':'tabBody',
      'aria-keyshortcuts':String(TABS.indexOf(tb)+1),
      tabindex: tb===activeTab?'0':'-1',
      onclick:()=>{ const changed=tb!==activeTab; activeTab=tb; renderTabs(); renderBody(changed); $('tab-'+tb).focus(); },
    }, t('tab.'+tb)));
  }
  $('tabBody').setAttribute('aria-labelledby','tab-'+activeTab);
}

// Round 508: a JSON-loaded (paste/file/drag-drop) num-type PARAMS value can carry arbitrary
// decimal precision — sanitize() clamps to [min,max] but intentionally does not round to `step`
// (FEATURE_AUDIT §5: no correctness impact on file size/determinism/export, so left alone there).
// But paramRow()'s purely-textual displays (aria-valuetext, the easy-mode read-only span) used
// String(params[k]) directly, so a value like 1.033333333333333 was announced/shown with all 16
// digits — precision a real slider drag could never produce (native range inputs always snap to
// `step`), and inconsistent with the numeric-entry field's own onchange clamp path, which stores
// whatever the user typed verbatim rather than reformatting it. Does NOT touch the range/numIn
// inputs' own `value` (still the exact stored number — detail-mode numIn is the precise-entry
// field, showing full precision there is correct) — only the two read-only text surfaces.
const stepDecimals = step => { const s=String(step), i=s.indexOf('.'); return i<0?0:s.length-i-1; };
const fmtNum = (v,step) => (+v).toFixed(stepDecimals(step));
function paramRow(k){
  const s=PARAMS[k];
  const label = lang==='ja'?s.ja:s.en;
  const pid='pr-'+k;
  if (s.k==='num'){
    // detail mode exposes a direct numeric entry (SPEC §2); easy mode shows a read-only value
    let valEl;
    const r=el('input',{id:pid, type:'range',min:s.min,max:s.max,step:s.step,value:params[k],
      'aria-label':label, 'aria-valuetext':fmtNum(params[k],s.step), 'aria-describedby':'sliderDesc', title:t('hint.sliderReset'),
      onpointerdown:()=>captureUndo(),
      ondblclick:()=>{ captureUndo(); params[k]=s.def; r.value=String(s.def);
        r.setAttribute('aria-valuetext',fmtNum(s.def,s.step));
        if (valEl) valEl.tagName==='INPUT' ? valEl.value=String(s.def) : (valEl.textContent=fmtNum(s.def,s.step));
        onParam(k);
        const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.sliderReset').replace('{label}',label).replace('{v}',s.def); },
      onkeydown:e=>{ if(RANGE_JUMP_KEYS.has(e.key)){ captureUndo(); return; }
        if(e.key!=='Delete'&&e.key!=='Backspace') return; e.preventDefault();
        captureUndo(); params[k]=s.def; r.value=String(s.def);
        r.setAttribute('aria-valuetext',fmtNum(s.def,s.step));
        if (valEl) valEl.tagName==='INPUT' ? valEl.value=String(s.def) : (valEl.textContent=fmtNum(s.def,s.step));
        onParam(k);
        const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.sliderReset').replace('{label}',label).replace('{v}',s.def); },
      oninput:e=>{ params[k]=parseFloat(e.target.value);
        r.setAttribute('aria-valuetext',fmtNum(params[k],s.step));
        if (valEl.tagName==='INPUT') valEl.value=String(params[k]); else valEl.textContent=fmtNum(params[k],s.step);
        onParam(k); }});
    if (mode==='detail'){
      valEl=el('input',{type:'number',class:'num numIn',min:s.min,max:s.max,step:s.step,value:params[k],
        'aria-label':t('a11y.numIn').replace('{label}',label), inputmode:'decimal', enterkeyhint:'done',
        onwheel:e=>e.preventDefault(),
        onchange:e=>{ captureUndo(); let n=parseFloat(e.target.value);
          const _announce=(v)=>{ e.target.setAttribute('aria-invalid','true'); e.target.setAttribute('aria-errormessage','srAlert');
            showErr(t('a11y.clamped').replace('{v}',v));
            setTimeout(()=>{ e.target.removeAttribute('aria-invalid'); e.target.removeAttribute('aria-errormessage'); },1500); };
          if (!Number.isFinite(n)){ _announce(params[k]); n=params[k]; }
          const clamped=M.clamp(n,s.min,s.max);
          if (clamped!==n) _announce(clamped);
          params[k]=clamped; e.target.value=String(clamped); r.value=String(clamped); r.setAttribute('aria-valuetext',fmtNum(clamped,s.step)); onParam(k); }});
      // Prevent accidental value changes when wheel-scrolling the panel over a focused numIn
      valEl.addEventListener('wheel', e=>{ if(document.activeElement===valEl) e.preventDefault(); },{passive:false});
    } else {
      valEl=el('span',{class:'num'}, fmtNum(params[k],s.step));
    }
    return el('div',{class:'row'}, el('label',{'for':pid},label), r, valEl);
  }
  if (s.k==='enum'){
    const optLabel=o=>{ const key='enum.'+k+'.'+o; const lbl=t(key); return lbl===key?o:lbl; };
    const sel=el('select',{id:pid, 'aria-label':label, onchange:e=>{captureUndo(); params[k]=e.target.value; onParam(k);}});
    for(const o of s.opts) sel.append(el('option',{value:o, ...(params[k]===o?{selected:''}:{})}, optLabel(o)));
    return el('div',{class:'row'}, el('label',{'for':pid},label), sel);
  }
  if (s.k==='bool'){
    const cb=el('input',{id:pid, type:'checkbox','aria-label':label,
      onchange:e=>{captureUndo(); params[k]=e.target.checked; onParam(k);}});
    cb.checked=params[k];
    return el('div',{class:'row'}, el('label',{'for':pid},label), cb);
  }
  // color
  const inp=el('input',{id:pid, type:'color', value:params[k], 'aria-label':label,
    onpointerdown:()=>captureUndo(), onfocus:()=>captureUndo(),
    oninput:e=>{params[k]=e.target.value; onParam(k); updateSwPressedState();
      const ni=swBtns.findIndex(b=>b.dataset.c===e.target.value); if(ni>=0) setSwTab(ni);},
    onchange:e=>{ const sr=$('srStatus'); if(sr) sr.textContent=label+': '+((HINA.PAL_NAMES[e.target.value]||{})[lang]||e.target.value); }});
  // Roving tabindex on swatches: only one in tab order at a time (avoids N stops for N colors)
  const sw=el('div',{class:'swatches', role:'group', 'aria-label':label});
  const swBtns=[];
  const setSwTab=ni=>swBtns.forEach((b,i)=>b.setAttribute('tabindex', i===ni?'0':'-1'));
  const updateSwPressedState=()=>{
    swBtns.forEach(b=>b.setAttribute('aria-pressed', String(b.dataset.c===params[k]))); };
  for(const c of HINA.PAL[s.pal]){
    const isActive=params[k]===c;
    const cname=(HINA.PAL_NAMES[c]||{})[lang]||c;
    const btn=el('button',{type:'button', class:'sw', style:'background:'+c,
      'aria-label':label+' — '+cname, 'aria-pressed':String(isActive),
      tabindex:isActive?'0':'-1',
      title:cname+' '+c, onclick:()=>{captureUndo(); params[k]=c; inp.value=c; onParam(k);
        setSwTab(swBtns.indexOf(btn)); updateSwPressedState();}});
    btn.dataset.c=c;
    swBtns.push(btn); sw.append(btn);
  }
  // If no swatch matches current color, first swatch is the roving entry point
  if (!swBtns.some(b=>b.getAttribute('tabindex')==='0') && swBtns.length) swBtns[0].setAttribute('tabindex','0');
  sw.addEventListener('keydown',e=>{
    const ci=swBtns.indexOf(document.activeElement); if(ci<0) return;
    let ni=-1;
    if (e.key==='ArrowRight'||e.key==='ArrowDown') ni=(ci+1)%swBtns.length;
    else if (e.key==='ArrowLeft'||e.key==='ArrowUp') ni=(ci-1+swBtns.length)%swBtns.length;
    else if (e.key==='Home') ni=0;
    else if (e.key==='End') ni=swBtns.length-1;
    if (ni<0) return;
    e.preventDefault();
    setSwTab(ni); swBtns[ni].focus();
  });
  return el('div',{class:'row'}, el('label',{'for':pid},label), inp, sw);
}

function onParam(k){
  activePresetId=null;
  const s=PARAMS[k];
  if (s.k==='color'){ drawAtlas(params); uploadTexture(); saveState(); return; }
  // outline is an export-only material flag — no geometry/atlas/preview impact, so skip the
  // expensive rebuild() (unlike springOff, which does change the live preview and PB counts).
  // renderBody(false) still runs to show/hide the note.outline hint below the checkbox.
  if (k==='outline'){ saveState(); renderBody(false); const re=document.getElementById('pr-outline'); if(re) re.focus();
    // Mirror the springOff branch below: when the visual note.outline hint appears, announce it
    // to srStatus too — otherwise screen reader users never learn the Quest-incompatibility
    // caveat that sighted users see appear right below the checkbox.
    if (params.outline){ const sr=$('srStatus'); if(sr) sr.textContent=t('note.outline'); }
    return; }
  if (s.tab==='phys' && k!=='springOff'){ saveState(); return; }   // live physics
  lastGachaSeed=null; // structural change: seed no longer reproduces this avatar's geometry
  rebuild();
  // Only re-render panel when the param changes row structure (skirtLen↔outfit, spring sliders↔springOff).
  // All other params leave the panel layout unchanged — skipping renderBody() prevents the
  // panel from jumping back to scrollTop=0 on every slider tick.
  // scrollReset=false: preserve scroll position so toggling springOff doesn't snap the panel top.
  if (k==='outfit' || k==='springOff'){ renderBody(false); const re=document.getElementById('pr-'+k); if(re) re.focus();
    if (k==='springOff'){ const hasS=build&&build.springs&&build.springs.length>0;
      const sr=$('srStatus'); if(sr) sr.textContent=params.springOff?t('note.springOff'):(hasS?t('note.quest'):t('note.quest.nospring')); } }
}

// Round 479: expression editor — face tab, detail mode only. Lets users blend the 10 user-facing
// morphs (5 vowels + blink + 4 emotions) into the 4 emotion expressions; vowels/blink themselves
// stay fixed (VRChat lip-sync/auto-blink). One <details> per emotion, collapsed by default.
function renderExprEditor(bd){
  bd.append(el('div',{class:'sect', role:'heading', 'aria-level':'3'}, t('expr.edit')));
  bd.append(el('div',{class:'limit', style:'margin-bottom:8px'}, t('expr.edit.hint')));
  for (const name of HINA.EXPR_EDITABLE){
    const mix = exprMix[name];
    const keys = Object.keys(mix);
    const isDefault = keys.length===1 && mix[name]===100;
    const det = el('details',{style:'margin-top:6px', ...(exprEdOpen[name]?{open:''}:{})});
    det.addEventListener('toggle', ()=>{ exprEdOpen[name]=det.open; if (det.open) setExpr(name); });
    const summary = el('summary',{style:'font-size:12px;color:var(--text-dim);cursor:pointer'}, t('expr.'+name));
    if (!isDefault) summary.append(el('span',{
      style:'color:var(--accent);font-size:9px;vertical-align:super;margin-left:4px',
      role:'img', 'aria-label':t('expr.customized')
    }, '●'));
    det.append(summary);
    const wrap = el('div',{style:'margin-top:6px'});
    for (const morphKey of HINA.EXPR_INGREDIENTS){
      const v = mix[morphKey]||0;
      const rid = 'exprMix-'+name+'-'+morphKey;
      const rowLabel = t('a11y.exprMix').replace('{expr}',t('expr.'+name)).replace('{morph}',t('expr.'+morphKey));
      let numEl;
      // setExpr(name) does more than sync morphW — it also re-announces srStatus, rewrites the
      // hint bar, and re-highlights every expression-bar button. Calling it on every oninput tick
      // during a drag (which can fire dozens of times per second) would spam all three needlessly,
      // since the active expression itself never changes mid-drag, only its weight. Only take the
      // full setExpr() path when actually switching which expression is being previewed; otherwise
      // just resync morphW directly from the updated mix.
      const applyValue = n => {
        if (n>0) exprMix[name][morphKey]=n; else delete exprMix[name][morphKey];
        if (activeExpr!==name) setExpr(name);
        else { const mx=exprMix[name]; morphW={}; for(const m in mx) morphW[m]=mx[m]/100; morphDirty=true; }
        saveState();
      };
      const r = el('input',{id:rid, type:'range', min:0, max:100, step:1, value:v,
        'aria-label':rowLabel, 'aria-valuetext':String(v),
        onpointerdown:()=>captureUndo(),
        onkeydown:e=>{ if(RANGE_JUMP_KEYS.has(e.key)) captureUndo(); },
        oninput:e=>{ const n=Math.round(Number(e.target.value));
          r.setAttribute('aria-valuetext',String(n)); if(numEl) numEl.value=String(n);
          applyValue(n); }});
      numEl = el('input',{type:'number', class:'num numIn', min:'0', max:'100', step:'1', value:v,
        'aria-label':t('a11y.numIn').replace('{label}',rowLabel), inputmode:'numeric', enterkeyhint:'done',
        onwheel:e=>e.preventDefault(),
        onchange:e=>{ captureUndo(); let n=Math.round(Number(e.target.value));
          // Mirrors paramRow()'s numIn _announce pattern (build/20-app.js ~line 811) — that
          // sibling input announces out-of-range/non-numeric entry via aria-invalid+showErr();
          // this one silently clamped with no announcement at all until this fix.
          const _announce=(cv)=>{ e.target.setAttribute('aria-invalid','true'); e.target.setAttribute('aria-errormessage','srAlert');
            showErr(t('a11y.clamped').replace('{v}',cv));
            setTimeout(()=>{ e.target.removeAttribute('aria-invalid'); e.target.removeAttribute('aria-errormessage'); },1500); };
          if (!Number.isFinite(n)){ const cur=exprMix[name][morphKey]||0; _announce(cur); n=cur; }
          const clamped=M.clamp(n,0,100);
          if (clamped!==n) _announce(clamped);
          e.target.value=String(clamped); r.value=String(clamped); r.setAttribute('aria-valuetext',String(clamped));
          applyValue(clamped); }});
      wrap.append(el('div',{class:'row'}, el('label',{'for':rid}, t('expr.'+morphKey)), r, numEl));
    }
    det.append(wrap);
    det.append(el('button',{type:'button', id:'exprReset-'+name, class:'btn', style:'margin-top:6px;padding:4px 8px;font-size:11px',
      onclick:()=>{ captureUndo(); exprMix[name]={[name]:100}; setExpr(name); renderBody(false);
        const b=document.getElementById('exprReset-'+name); if(b) b.focus();
        saveState(); const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.exprReset').replace('{expr}',t('expr.'+name)); }
    }, t('expr.reset')));
    bd.append(det);
  }
}

function renderBody(scrollReset=true){
  const bd=$('tabBody'); if (scrollReset) bd.scrollTop=0; bd.textContent='';
  if (activeTab==='preset'){
    // role="group": preset cards use roving tabindex (ARIA: only one card in tab order at a time)
    const grid=el('div',{class:'presetGrid', role:'group', 'aria-label':t('tab.preset')});
    const _sCur = JSON.stringify(HINA.sanitize(params));
    const hasSelected = HINA.PRESETS.some(p=>p.id===activePresetId);
    let _firstCard = true;
    for(const pre of HINA.PRESETS){
      const pp=HINA.presetParams(pre);
      const isSelected = activePresetId===pre.id;
      const isModified = isSelected && JSON.stringify(pp) !== _sCur;
      const cols=el('div',{class:'cols',style:'align-items:center','aria-hidden':'true'},
        el('span',{class:'c',style:'background:'+pp.hairColor}),
        el('span',{class:'c',style:'background:'+pp.eyeColor}),
        el('span',{class:'c',style:'background:'+pp.clothMain}),
        el('span',{style:'font-size:9px;color:var(--text-faint);margin-left:auto'}, pp.height.toFixed(2)+'m'));
      const preLabel2=lang==='ja'?pre.ja:pre.en;
      const nmDiv=el('div',{class:'nm', title:preLabel2}, preLabel2);
      if (isModified) nmDiv.append(el('span',{
        style:'color:var(--accent);font-size:9px;vertical-align:super;margin-left:3px',
        title:lang==='ja'?'プリセットから変更中':'Modified from preset',
        role:'img', 'aria-label':lang==='ja'?'プリセットから変更中':'Modified from preset'
      }, '●'));
      grid.append(el('button',{type:'button', class:'preCard'+(isSelected?' selected':''),
        'aria-pressed':String(isSelected),
        tabindex: (isSelected || (!hasSelected && _firstCard)) ? '0' : '-1',
        onclick:()=>{
        captureUndo(); params=pp; activePresetId=pre.id; rebuild(); renderBody(false);
        // Restore focus to the now-selected card (WCAG 2.4.3: focus must not be lost when DOM rebuilds)
        const sel=$('tabBody').querySelector('.preCard.selected'); if(sel) sel.focus(); }},
        nmDiv, cols));
      _firstCard=false;
    }
    // Roving tabindex: arrow keys navigate among preset cards without multiple Tab stops
    grid.addEventListener('keydown',e=>{
      const cards=[...grid.querySelectorAll('.preCard')];
      const ci=cards.indexOf(document.activeElement); if(ci<0) return;
      let ni=-1;
      if (e.key==='ArrowRight'||e.key==='ArrowDown') ni=(ci+1)%cards.length;
      else if (e.key==='ArrowLeft'||e.key==='ArrowUp') ni=(ci-1+cards.length)%cards.length;
      else if (e.key==='Home') ni=0;
      else if (e.key==='End') ni=cards.length-1;
      if (ni<0) return;
      e.preventDefault();
      cards.forEach((c,i)=>c.setAttribute('tabindex', i===ni?'0':'-1'));
      cards[ni].focus();
    });
    // Show revert button when the active preset has been modified
    const activePre = activePresetId ? HINA.PRESETS.find(p=>p.id===activePresetId) : null;
    if (activePre && JSON.stringify(HINA.presetParams(activePre)) !== _sCur){
      const preLabel = lang==='ja' ? activePre.ja : activePre.en;
      bd.append(el('button',{type:'button', class:'btn wide',style:'margin-top:10px',
        onclick:()=>{ captureUndo(); params=HINA.presetParams(activePre); rebuild(); renderBody(false);
          const sel=$('tabBody').querySelector('.preCard.selected'); if(sel) sel.focus();
          const sr=$('srStatus'); if(sr) sr.textContent=t('btn.revert').replace('{p}',preLabel); }},
        t('btn.revert').replace('{p}',preLabel)));
    }
    const gDiv=el('div',{style:'margin-top:14px'});
    const runGacha=seed=>{
      captureUndo();
      const rolled=HINA.randomParams(seed);
      const anyLock=GACHA_LOCK_TABS.some(tk=>gachaLocks[tk]);
      if (anyLock) for(const k in HINA.PARAMS) if (gachaLocks[HINA.PARAMS[k].tab]) rolled[k]=params[k];
      // A locked reroll is no longer fully determined by the seed alone, so it can't be reproduced
      // by re-entering that seed — clearing it keeps the "same seed = same avatar" promise honest
      // for the seed input, Copy/Copy Link buttons, and the ?seed=N sharing feature (Rounds 474-475).
      lastGachaSeed=anyLock?null:seed;
      params=rolled;
      activePresetId=null; rebuild(); renderBody();
      const sr=$('srStatus'); if(sr) sr.textContent=anyLock?t('a11y.gachaRanPartial'):t('a11y.gachaRan').replace('{n}',seed);
      // Return focus to gacha button so keyboard users can run it again or Tab onwards
      const gb=$('gachaBtn'); if(gb) gb.focus();
    };
    gDiv.append(el('button',{type:'button', id:'gachaBtn', class:'btn wide', onclick:()=>runGacha(crypto.getRandomValues(new Uint32Array(1))[0])}, t('btn.gacha')));
    // Round 476: category locks — collapsed by default so the default 3-click flow (SPEC §2) stays
    // uncluttered; discoverable via disclosure, same pattern as the About dialog's shortcut list.
    // Round 477: renderBody() recreates this <details> on every gacha click (runGacha calls it),
    // which would otherwise snap the disclosure shut even while locks are active — auto-open it
    // whenever any lock is set so users can always see/manage their active locks without re-expanding.
    const lockDet=el('details',{style:'margin-top:8px', ...(GACHA_LOCK_TABS.some(tk=>gachaLocks[tk])?{open:''}:{})});
    lockDet.append(el('summary',{style:'font-size:12px;color:var(--text-dim);cursor:pointer'}, t('gacha.lock')));
    const lockWrap=el('div',{style:'margin-top:6px;display:flex;flex-wrap:wrap;gap:4px 12px'});
    for(const tabKey of GACHA_LOCK_TABS){
      const lid='gachaLock-'+tabKey;
      const lcb=el('input',{id:lid, type:'checkbox', ...(gachaLocks[tabKey]?{checked:''}:{}),
        onchange:e=>{ gachaLocks[tabKey]=e.target.checked; saveState(); }});
      lockWrap.append(el('label',{'for':lid, style:'display:flex;align-items:center;gap:4px;font-size:12px'}, lcb, t('tab.'+tabKey)));
    }
    lockDet.append(lockWrap, el('div',{class:'limit', style:'margin-top:4px'}, t('gacha.lock.hint')));
    gDiv.append(lockDet);
    const seedRow=el('div',{style:'display:flex;gap:6px;align-items:center;margin-top:8px'});
    const seedIn=el('input',{type:'number',class:'num numIn',style:'flex:1;min-width:0',
      placeholder:t('gacha.seed.ph'), 'aria-label':t('gacha.seed'), min:'0', max:'4294967295', step:'1', autocomplete:'off', inputmode:'numeric', enterkeyhint:'go',
      ...(lastGachaSeed!==null?{value:String(lastGachaSeed)}:{}),
      onwheel:e=>e.preventDefault(),
      // Round 546: Enter must NOT fall through to its default action. blur() below fires change,
      // which runs runGacha(typed seed) — and runGacha ends by focusing the gacha button so the
      // roll can be repeated. The same Enter keystroke then activated that freshly focused button,
      // instantly rolling a RANDOM seed over the one the user just typed. Measured 3/3: typing
      // 987654 and pressing Enter left the field showing 3872386978 / 1944695725 / 3229565579 and
      // an avatar that was not seed 987654's, silently. Tab (blur without a default action) was
      // always correct, which is what made this invisible. The field carries enterkeyhint='go', so
      // Enter is the gesture it invites — on a phone keyboard it is literally labelled "go".
      onkeydown:e=>{ if(e.key==='Enter'){ e.preventDefault(); e.target.blur(); } },
      onchange:e=>{ const n=Math.round(Number(e.target.value));
        const clamped=clampSeed(e.target.value);
        if (clamped===null){
          e.target.setAttribute('aria-invalid','true');
          e.target.setAttribute('aria-errormessage','srAlert');
          showErr(t('a11y.seedInvalid'));
          setTimeout(()=>{ e.target.removeAttribute('aria-invalid'); e.target.removeAttribute('aria-errormessage'); },1500);
          return;
        }
        e.target.removeAttribute('aria-invalid'); e.target.removeAttribute('aria-errormessage');
        if(clamped!==n){ e.target.value=String(clamped); showErr(t('a11y.clamped').replace('{v}',clamped)); }
        runGacha(clamped); }});
    const cpBtn=el('button',{type:'button', class:'btn',style:'padding:4px 8px;font-size:11px;flex:none',
      ...(lastGachaSeed===null?{disabled:''}:{}),
      'aria-label':t('btn.copySeed'), title:t('btn.copySeed'),
      onclick:()=>{
        if(lastGachaSeed===null) return;
        if (!navigator.clipboard?.writeText){ cpBtn.textContent='!'; setTimeout(()=>{ cpBtn.textContent=t('btn.copySeed'); },1500); showErr(t('btn.copySeed.err')); return; }
        const _cpBF=document.activeElement===cpBtn; cpBtn.disabled=true; cpBtn.setAttribute('aria-busy','true');
        navigator.clipboard.writeText(String(lastGachaSeed)).then(()=>{
          cpBtn.disabled=false; cpBtn.removeAttribute('aria-busy'); if(_cpBF) cpBtn.focus();
          const orig=cpBtn.textContent; cpBtn.textContent=t('btn.copied');
          setTimeout(()=>{ cpBtn.textContent=orig; },1500);
          const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.seedCopied').replace('{n}',lastGachaSeed);
        }).catch(()=>{ cpBtn.disabled=false; cpBtn.removeAttribute('aria-busy'); if(_cpBF) cpBtn.focus(); cpBtn.textContent='!'; setTimeout(()=>{ cpBtn.textContent=t('btn.copySeed'); },1500); showErr(t('btn.copySeed.err')); });
      }
    }, t('btn.copySeed'));
    // Round 475: makes the ?seed=N sharing added in Round 474 discoverable — that feature had
    // zero UI surface before this (only reachable by manually editing the address bar).
    const cpLinkBtn=el('button',{type:'button', class:'btn',style:'padding:4px 8px;font-size:11px;flex:none',
      ...(lastGachaSeed===null?{disabled:''}:{}),
      'aria-label':t('btn.copyLink'), title:t('btn.copyLink'),
      onclick:()=>{
        if(lastGachaSeed===null) return;
        const link=location.origin+location.pathname+'?seed='+lastGachaSeed;
        if (!navigator.clipboard?.writeText){ cpLinkBtn.textContent='!'; setTimeout(()=>{ cpLinkBtn.textContent=t('btn.copyLink'); },1500); showErr(t('btn.copyLink.err')); return; }
        const _cpLF=document.activeElement===cpLinkBtn; cpLinkBtn.disabled=true; cpLinkBtn.setAttribute('aria-busy','true');
        navigator.clipboard.writeText(link).then(()=>{
          cpLinkBtn.disabled=false; cpLinkBtn.removeAttribute('aria-busy'); if(_cpLF) cpLinkBtn.focus();
          const orig=cpLinkBtn.textContent; cpLinkBtn.textContent=t('btn.copied');
          setTimeout(()=>{ cpLinkBtn.textContent=orig; },1500);
          const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.linkCopied');
        }).catch(()=>{ cpLinkBtn.disabled=false; cpLinkBtn.removeAttribute('aria-busy'); if(_cpLF) cpLinkBtn.focus(); cpLinkBtn.textContent='!'; setTimeout(()=>{ cpLinkBtn.textContent=t('btn.copyLink'); },1500); showErr(t('btn.copyLink.err')); });
      }
    }, t('btn.copyLink'));
    seedIn.addEventListener('wheel',e=>{ if(document.activeElement===seedIn) e.preventDefault(); },{passive:false});
    seedRow.append(el('span',{class:'limit'},t('gacha.seed')), seedIn, cpBtn, cpLinkBtn);
    gDiv.append(seedRow);
    bd.append(grid, gDiv);
    return;
  }
  if (activeTab==='out'){ renderOut(bd); return; }
  for(const k in PARAMS){
    const s=PARAMS[k];
    if (s.tab!==activeTab) continue;
    if (mode==='easy' && s.adv) continue;
    if (k==='skirtLen' && !HINA.hasSkirt(params.outfit)) continue;
    // Round 539: no geometry samples the clothSub block unless the outfit is one that uses it,
    // so offering the picker there is a control that silently does nothing.
    if (k==='clothSub' && !HINA.usesClothSub(params.outfit)) continue;
    if (['hairStiff','hairGrav','hairDrag'].includes(k) && params.springOff) continue;
    bd.append(paramRow(k));
  }
  if (activeTab==='face' && mode==='detail') renderExprEditor(bd);
  if (activeTab==='phys'){
    const hasS = build && build.springs && build.springs.length > 0;
    if (params.springOff && hasS)
      bd.append(el('div',{class:'note'}, t('note.springOff')));
    bd.append(el('div',{class:'note'}, t(hasS ? 'note.quest' : 'note.quest.nospring')));
  }
  if (activeTab==='color' && params.outline)
    bd.append(el('div',{class:'note'}, t('note.outline')));
}

let statEls={};
// Round 548: survives renderOut(), unlike the fnPreview element itself — see updateFnPrev().
let _fnAnnounced='';
function renderOut(bd){
  // Primary action at top — the export button is why the user opened this tab
  _exportBtn = el('button',{type:'button', class:'btn primary wide', 'aria-keyshortcuts':'Control+S Meta+S', onclick:doExport}, _exporting?t('btn.exporting'):t('btn.export'));
  if (_exporting){ _exportBtn.disabled=true; _exportBtn.setAttribute('aria-busy','true'); }
  bd.append(_exportBtn);
  bd.append(el('div',{class:'limit', style:'text-align:center;margin-bottom:10px'}, t('hint.ctrlS')));

  bd.append(el('div',{class:'sect', role:'heading', 'aria-level':'3'}, t('out.meta')));
  const txt=(key,mk,ph)=>{ const id='meta-'+mk; bd.append(el('div',{class:'row'},
    el('label',{'for':id},t(key)),
    el('input',{id, type:'text', maxlength:'256', autocomplete:'off', spellcheck:'false', autocorrect:'off', autocapitalize:'none', enterkeyhint:'done', value:meta[mk]||'', placeholder:ph||'', onfocus:()=>captureUndo(), oninput:e=>{meta[mk]=e.target.value; saveState();}}))); };
  // Visible preview updates instantly; the SR announcement via srStatus is debounced so
  // typing into the title field doesn't spam the live region with per-keystroke updates.
  const fnPrev=el('div',{class:'limit', id:'fnPreview'});
  let _fnPrevTimer=null;
  // Round 548: the dedupe below used to compare against fnPrev.textContent, but renderOut() builds
  // a BRAND NEW fnPrev every time, so its textContent was always '' and the check never fired. The
  // announcement therefore fired on every Export-tab render — not just when the name changed — and
  // 500ms later it overwrote whatever the user's actual action had announced. Measured: clicking
  // "Make it Quest Excellent" wrote "Spring bones turned off — now Quest Excellent" at +2408ms and
  // then "File name: hina_custom.vrm" at +2905ms, so a screen reader user was told the wrong thing
  // about what they just did. The comparison now lives in a variable that outlives the re-render,
  // and the first render only establishes the baseline: opening a tab is not a filename change.
  const updateFnPrev=()=>{ const s=fnameStem(); const nxt=t('out.filename')+': '+s+'.vrm';
    updateTitle();
    fnPrev.textContent=nxt;
    if(_fnAnnounced===nxt) return;
    const first = _fnAnnounced==='';
    _fnAnnounced=nxt;
    if(first) return;
    clearTimeout(_fnPrevTimer);
    _fnPrevTimer=setTimeout(()=>{ const sr=$('srStatus'); if(sr) sr.textContent=nxt; }, 500);
  };
  bd.append(el('div',{class:'row'},
    el('label',{'for':'meta-title'},t('out.title')),
    el('input',{id:'meta-title', type:'text', maxlength:'256', autocomplete:'off', spellcheck:'false', autocorrect:'off', autocapitalize:'none', enterkeyhint:'done', 'aria-describedby':'fnPreview', value:meta.title||'', placeholder:t('out.title.ph'),
      onfocus:()=>captureUndo(), oninput:e=>{ meta.title=e.target.value; saveState(); updateFnPrev(); }})));
  updateFnPrev();
  bd.append(fnPrev);
  txt('out.version','version', t('out.version.ph'));
  txt('out.author','author', t('out.author.ph'));
  txt('out.contact','contact', t('out.contact.ph'));
  txt('out.reference','reference', t('out.reference.ph'));
  const selRow=(key,mk,opts,tp,onChange)=>{
    const id='sel-'+mk;
    const sel=el('select',{id, onchange:e=>{captureUndo(); meta[mk]=e.target.value; saveState(); if(onChange) onChange(e.target.value);}});
    for(const o of opts) sel.append(el('option',{value:o, ...(meta[mk]===o?{selected:''}:{})},
      tp?t(tp+'.'+o):o));
    bd.append(el('div',{class:'row'}, el('label',{'for':id},t(key)), sel));
  };
  selRow('out.allowed','allowed',HINA.META_ENUMS.allowed,'allowed');
  selRow('out.violent','violent',HINA.META_ENUMS.violent,'usage');
  selRow('out.sexual','sexual',HINA.META_ENUMS.sexual,'usage');
  selRow('out.commercial','commercial',HINA.META_ENUMS.commercial,'usage');
  const licUrlId='meta-licenseUrl';
  const licUrlRow=el('div',{class:'row', style: meta.license==='Other' ? '' : 'display:none'});
  const licUrlInp=el('input',{id:licUrlId, type:'url', maxlength:'256', autocomplete:'off', spellcheck:'false', autocorrect:'off', autocapitalize:'none', enterkeyhint:'done', value:meta.licenseUrl||'',
    ...(meta.license==='Other'?{'aria-required':'true'}:{}),
    placeholder:t('out.license.url.ph'),
    onfocus:()=>captureUndo(),
    oninput:e=>{ e.target.removeAttribute('aria-invalid'); e.target.removeAttribute('aria-errormessage'); meta.licenseUrl=e.target.value; saveState(); },
    onblur:e=>{ if(e.target.value&&!e.target.validity.valid){ e.target.setAttribute('aria-invalid','true'); e.target.setAttribute('aria-errormessage','srAlert'); showErr(t('a11y.licUrlInvalid')); } else { e.target.removeAttribute('aria-invalid'); e.target.removeAttribute('aria-errormessage'); } }});
  if (licUrlInp.value && !licUrlInp.validity.valid){ licUrlInp.setAttribute('aria-invalid','true'); licUrlInp.setAttribute('aria-errormessage','srAlert'); }
  licUrlRow.append(el('label',{'for':licUrlId}, t('out.license.url')), licUrlInp);
  selRow('out.license','license',
    HINA.META_ENUMS.license,
    'license', v=>{
      const focusWasInUrl = licUrlRow.contains(document.activeElement);
      licUrlRow.style.display=v==='Other'?'':'none';
      if (v==='Other'){ licUrlInp.setAttribute('aria-required','true'); const u=document.getElementById(licUrlId); if(u) u.focus(); const sr=$('srStatus'); if(sr) sr.textContent=t('out.license.url'); }
      else { licUrlInp.removeAttribute('aria-required'); if (focusWasInUrl){ const s=document.getElementById('sel-license'); if(s) s.focus(); } }});
  bd.append(licUrlRow);

  bd.append(el('div',{class:'sect', role:'heading', 'aria-level':'3'}, t('out.stats')));
  const tbl=el('table',{class:'statTable','aria-label':t('out.stats')}); statEls={};
  const row=(key,id)=>{ const td=el('td',{}); statEls[id]=td;
    tbl.append(el('tr',{}, el('th',{scope:'row'},t(key)), td)); };
  row('st.tris','tris'); row('st.bones','bones'); row('st.mat','mat');
  row('st.mesh','skinned'); row('st.chains','pbComp'); row('st.spring','pbTrans'); row('st.tex','texMB');
  row('st.vrm','approxBytes');
  const rkPC=el('td',{}); statEls.rkPC=rkPC;
  const rkQ=el('td',{}); statEls.rkQ=rkQ;
  tbl.append(el('tr',{}, el('th',{scope:'row'},'PC'), rkPC));
  tbl.append(el('tr',{}, el('th',{scope:'row'},'Quest'), rkQ));
  bd.append(tbl);
  bd.append(el('button',{type:'button', id:'btnSaveJson', class:'btn wide', 'aria-keyshortcuts':'Control+Shift+S Meta+Shift+S', onclick:saveJson}, t('btn.saveJson')));
  {
    const cpj=el('button',{type:'button', class:'btn wide', onclick:()=>{
      const json=HINA.serialize(params,meta,exprMix);
      const _cpjF=document.activeElement===cpj;
      const _fail=()=>{ cpj.disabled=false; cpj.removeAttribute('aria-busy'); if(_cpjF) cpj.focus(); cpj.textContent='!'; setTimeout(()=>{ cpj.textContent=t('btn.copyJson'); },1500);
        showErr(t('btn.copyJson.err')); };
      if(!navigator.clipboard?.writeText){ _fail(); return; }
      cpj.disabled=true; cpj.setAttribute('aria-busy','true');
      navigator.clipboard.writeText(json).then(()=>{
        cpj.disabled=false; cpj.removeAttribute('aria-busy'); if(_cpjF) cpj.focus();
        const orig=cpj.textContent; cpj.textContent=t('btn.copyJsonDone');
        setTimeout(()=>{ cpj.textContent=orig; },1800);
        const sr=$('srStatus'); if(sr) sr.textContent=t('btn.copyJsonDone');
      }).catch(_fail);
    }}, t('btn.copyJson'));
    bd.append(cpj);
  }
  {
    const pstj=el('button',{type:'button', class:'btn wide', onclick:()=>{
      const _pstjF=document.activeElement===pstj;
      const _pfail=(msg)=>{ pstj.disabled=false; pstj.removeAttribute('aria-busy'); if(_pstjF) pstj.focus(); pstj.textContent='!'; setTimeout(()=>{ pstj.textContent=t('btn.pasteJson'); },1500);
        showErr(msg || t('btn.pasteJson.err')); };
      // Round 553: the browser cannot read the clipboard (Firefox/Safari) — a different failure from
      // "the clipboard held something that isn't Hina JSON", and it needs a different message,
      // because the user's data is fine and the fix is to use the file button instead.
      if (typeof navigator.clipboard?.readText !== 'function'){ _pfail(t('btn.pasteJson.unsupported')); return; }
      pstj.disabled=true; pstj.setAttribute('aria-busy','true');
      navigator.clipboard.readText().then(text=>{
        pstj.disabled=false; pstj.removeAttribute('aria-busy');
        // Unlike file/drag-drop loads, clipboard text has no browser-enforced size cap — a hostile
        // page's "copy" button could place gigabytes on the clipboard and hang JSON.parse on paste.
        if (text.length > 2*1024*1024){
          pstj.textContent='!'; setTimeout(()=>{ pstj.textContent=t('btn.pasteJson'); },1500);
          if(_pstjF) pstj.focus();
          showErr(t('err.loadTooLarge'));
          return;
        }
        const d=HINA.deserialize(text);
        if(d){ captureUndo(); params=d.params; meta=Object.assign({},META_DEFAULTS,d.meta); exprMix=d.exprMix; activePresetId=null; lastGachaSeed=null;
          rebuild(); renderBody(); saveState();
          const tb=$('tabBody'); if(tb) tb.focus();
          const sr=$('srStatus'); if(sr) sr.textContent=t('btn.pasteJson.ok'); }
        else _pfail();
      }).catch(_pfail);
    }}, t('btn.pasteJson'));
    bd.append(pstj);
  }
  const file=el('input',{type:'file', accept:'.json,application/json', style:'display:none',
    onchange:e=>{ const f=e.target.files[0]; if(!f) return;
      // The accept attribute is only a picker UI hint — most OS file dialogs offer an "All Files"
      // override that bypasses it, so a non-JSON file can still reach here. Mirror the drag-drop
      // handler's type check (below) so a large non-JSON file (e.g. a photo) gets the accurate
      // "wrong format" message instead of a misleading "too large" one when size alone is checked.
      if (!f.name.endsWith('.json') && f.type!=='application/json'){ showErr(t('err.loadFailed')); e.target.value=''; return; }
      if(f.size>2*1024*1024){ showErr(t('err.loadTooLarge')); e.target.value=''; return; }
      const rd=new FileReader();
      rd.onload=()=>{
        // readAsText() replacement-decodes malformed UTF-8 to U+FFFD before validation;
        // decode the bytes strictly so a corrupted save fails loudly instead of changing text.
        let text; try{ text=decodeJsonUtf8(rd.result); }
        catch(err){ showErr(t('err.loadFailed')); return; }
        const d=HINA.deserialize(text);
        if (d){ captureUndo(); params=d.params; meta=Object.assign({},META_DEFAULTS,d.meta); exprMix=d.exprMix; activePresetId=null; lastGachaSeed=null; rebuild(); renderBody(); saveState();
          const tb=$('tabBody'); if(tb) tb.focus();
          const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.loadedJson').replace('{name}',f.name); }
        else { showErr(t('err.loadFailed')); } };
      rd.onerror=rd.onabort=()=>showErr(t('err.loadFailed'));
      rd.readAsArrayBuffer(f); e.target.value=''; }});
  bd.append(file);
  bd.append(el('button',{type:'button', class:'btn wide', onclick:()=>file.click()}, t('btn.loadJson')));
  bd.append(el('div',{class:'limit', style:'text-align:center;margin-bottom:8px'}, t('hint.dropJson')));
  {
    let _resetPending=false, _resetTimer=null;
    const resetBtn=el('button',{type:'button', class:'btn wide', onclick:()=>{
      if(_resetPending){
        clearTimeout(_resetTimer); _resetPending=false; resetBtn.textContent=t('btn.reset');
        captureUndo(); params=HINA.defaults(); meta=Object.assign({},META_DEFAULTS); exprMix=HINA.defaultExprMix(); activePresetId=null; lastGachaSeed=null; rebuild(); renderBody(); saveState();
        const tb=$('tabBody'); if(tb) tb.focus();
        const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.resetDone');
      } else {
        _resetPending=true; resetBtn.textContent=t('btn.reset.confirm');
        const sr=$('srStatus'); if(sr) sr.textContent=t('btn.reset.confirm');
        _resetTimer=setTimeout(()=>{ _resetPending=false; if(resetBtn.isConnected){ resetBtn.textContent=t('btn.reset');
          const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.resetCancelled'); } },3000);
      }
    }}, t('btn.reset'));
    bd.append(resetBtn);
  }
  bd.append(el('div',{class:'note'}, t('note.upload')));
  bd.append(el('div',{class:'sect', role:'heading','aria-level':'3'}, t('guide.t')));
  const gd=el('div',{class:'note'});
  // Round 512: the distribution artifact is a single index.html, so a user who followed the
  // README ("download index.html, open it") does NOT have docs/UPLOAD_GUIDE.md. The in-app guide
  // was five one-liners with no prerequisites, no download locations and no troubleshooting —
  // i.e. no help at all across exactly the stretch (install → convert → upload) where a
  // 3D-illiterate beginner is guaranteed to be on their own. Ported from UPLOAD_GUIDE.md.
  gd.append(el('div',{style:'font-weight:700;margin-bottom:2px'}, t('guide.pre')));
  const pul=el('ul',{style:'margin:0 0 10px 16px;line-height:1.8'});
  for(const k of ['guide.pre1','guide.pre2']) pul.append(el('li',{}, t(k)));
  gd.append(pul);
  const ol=el('ol',{style:'margin:6px 0 0 16px;line-height:1.9'});
  for(const k of ['guide.s1','guide.s2','guide.s3','guide.s4','guide.s5'])
    ol.append(el('li',{}, t(k)));
  gd.append(ol);
  // URLs are rendered as plain selectable text, never <a href> — the app deliberately contains
  // zero external navigation targets so the "fully local / auditable" posture stays unambiguous.
  gd.append(el('div',{style:'font-weight:700;margin:10px 0 2px'}, t('guide.dl')));
  const dul=el('ul',{style:'margin:0 0 0 16px;line-height:1.8'});
  for(const [lk,url] of GUIDE_URLS)
    dul.append(el('li',{}, t(lk)+': ', el('span',{style:'word-break:break-all;color:var(--text)'}, url)));
  gd.append(dul);
  const trd=el('details',{style:'margin-top:10px'});
  trd.append(el('summary',{style:'cursor:pointer'}, t('guide.tr')));
  const tul=el('ul',{style:'margin:6px 0 0 16px;line-height:1.8'});
  for(const k of ['guide.tr1','guide.tr2','guide.tr3','guide.tr4']) tul.append(el('li',{}, t(k)));
  trd.append(tul); gd.append(trd);
  gd.append(el('div',{style:'margin-top:8px;opacity:.75'}, t('guide.ver')));
  bd.append(gd);
  updateStats();
}

const RANKCOLOR=['var(--r-e)','var(--r-g)','var(--r-m)','var(--r-p)','var(--r-vp)'];
// the bottleneck categories that hold a rank back (SPEC F-010: 律速項目を明示)
function limitText(r){
  if (r.idx===0 || !r.worst || !r.worst.length) return '';
  return t('rank.limit')+': '+r.worst.map(c=>t('cat.'+c)).join(' / ');
}
// WCAG 4.1.3 — announce rank changes to assistive tech, but only when the
// label actually changes (slider ticks must not spam the live region).
let lastRankKey='';
function announceRank(pc, q){
  const sr=$('srStatus'); if (!sr) return;
  const key=pc.rank+'|'+q.rank+'|'+lang;
  if (key===lastRankKey) return;
  lastRankKey=key;
  let msg=t('a11y.rankStatus').replace('{pc}',t('rank.'+pc.rank)).replace('{q}',t('rank.'+q.rank));
  const lim=limitText(q); if (lim) msg+=' ('+lim+')';
  sr.textContent=msg;
}
function updateStats(){
  if (!build) return;
  const est=HINA.estimate(build, params);
  const pc=HINA.rank(est,'pc'), q=HINA.rank(est,'quest');
  const set=(elm,r)=>{ const lim=limitText(r);
    elm.textContent=t('rank.'+r.rank); elm.style.color=RANKCOLOR[r.idx];
    const tip=t('rank.tip.'+r.rank)+(lim?' — '+lim:'');
    elm.title=tip; elm.parentElement.title=tip;
    // Keep aria-label on rankBadge button in sync with current rank so SR reads "PC: Excellent — click…"
    const lbl=elm.parentElement.querySelector('.lbl');
    if(lbl) elm.parentElement.setAttribute('aria-label',
      (lbl.textContent+': '+t('rank.'+r.rank)+(lim?' ('+lim+')':'')+' — '+t('a11y.rankBadge'))); };
  set($('rankPC'),pc); set($('rankQ'),q);
  const qlim=$('rankQLim');
  if(qlim) qlim.textContent = (q.worst&&q.worst.length&&q.idx>0) ? '('+t('cat.'+q.worst[0])+')' : '';
  const hv=$('heightVal'); if (hv){ hv.textContent=params.height.toFixed(2)+' m';
    const hb=$('heightBadge');
    if(hb) hb.setAttribute('aria-label', t('lbl.height')+': '+params.height.toFixed(2)+' m — '+t('a11y.rankBadge')); }
  announceRank(pc, q);
  if (statEls.tris){
    // Annotate tris and bones with Quest Excellent threshold so users can see headroom at a glance
    const QE=HINA.RANKS.quest;
    const ann=(val,lim)=>val+(val>lim?' / '+lim+' ⚠':' / '+lim);
    statEls.tris.textContent=ann(est.tris,QE.tris[0]);
    statEls.bones.textContent=ann(est.bones,QE.bones[0]);
    statEls.mat.textContent=est.mat;
    statEls.skinned.textContent=est.skinned;
    statEls.pbComp.textContent=params.springOff?0:est.pbComp;
    statEls.pbTrans.textContent=params.springOff?0:est.pbTrans;
    // texMB: annotate with QE threshold (10 MB) so users see headroom — pbComp/pbTrans not annotated
    // because their QE threshold is 0 (springs off), making "/ 0 ⚠" misleading
    statEls.texMB.textContent='~'+est.texMB+(est.texMB>QE.texMB[0]?' / '+QE.texMB[0]+' ⚠':' / '+QE.texMB[0])+' MB';
    statEls.approxBytes.textContent='~'+Math.round(est.approxBytes/1024)+' KB';
    statEls.rkPC.innerHTML=''; statEls.rkQ.innerHTML='';
    const badge=r=>{ const lim=limitText(r);
      const tip=t('rank.tip.'+r.rank)+(lim?' — '+lim:'');
      const b=el('span',{class:'rk', title:tip, 'aria-label':t('rank.'+r.rank)+' — '+t('rank.tip.'+r.rank)}, t('rank.'+r.rank));
      b.style.background=RANKCOLOR[r.idx]; b.style.color='#0c1014';
      const wrap=el('span',{}, b);
      if (lim) wrap.append(el('span',{class:'limit'}, lim));
      return wrap; };
    statEls.rkPC.append(badge(pc)); statEls.rkQ.append(badge(q));
    // Round 513: the estimator diagnosed the bottleneck but offered no way to act on it. Measured
    // across all 6 presets and 300 gacha rolls, the ONLY reachable Quest limiter is the spring-bone
    // group (pbComp/pbTrans/pbCol/pbCheck) — tris/bones/mat/skinned/texMB are held clear of the
    // thresholds by design — and its sole remedy is springOff, buried on the Physics tab. With
    // springOff the Quest rank is Excellent in every one of those 306 cases. README already
    // promises a "one-tap Quest Excellent mode"; this is that tap, placed where the user actually
    // reads the bad rank. Routes through onParam('springOff') so it behaves exactly like the
    // checkbox (same rebuild, same captureUndo semantics, same activePresetId reset).
    if (q.idx>0 && !params.springOff){
      statEls.rkQ.append(el('button',{type:'button', class:'btn',
        style:'display:block;margin-top:6px;padding:3px 8px;font-size:11px',
        title:t('btn.questFix.tip'), 'aria-label':t('btn.questFix')+' — '+t('btn.questFix.tip'),
        onclick:()=>{
          captureUndo();
          params.springOff=true;
          onParam('springOff');   // rebuild + renderBody(false); destroys this button
          // renderBody() replaced the panel, so this button is gone — park focus on the panel
          // rather than letting it fall to <body> (same pattern as doUndo()).
          const tb=$('tabBody'); if(tb) tb.focus();
          // onParam announced note.springOff ("sliders are hidden"), which is the right message
          // on the Physics tab but not here — the user's intent was the rank, so say that instead.
          const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.questFixed');
        }}, t('btn.questFix')));
    }
  }
}

/* ---------- export / save / load ---------- */
function download(bytes, name, type){
  const b=new Blob([bytes],{type});
  const u=URL.createObjectURL(b);
  const a=document.createElement('a');
  a.href=u; a.download=name; a.setAttribute('aria-hidden','true'); document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(u), 8000);
}
// 100-char cap: longest suffix is '.hina.json' (10) → 110 chars total, well under OS limits (255 bytes)
// Windows reserves these device names for ANY extension (CON.vrm is blocked same as bare CON) —
// a title that sanitizes down to one of them would make the exported file unsaveable on Windows.
// Round 536: Windows reserves these device names with ANY extension - CON.txt is as unusable as
// CON - so the guard must match a reserved FIRST COMPONENT, not just a bare exact name. The old
// /^(...)$/ form missed 'CON.vrm', and appending '_' to the whole string would not have helped
// anyway (Windows reads the part before the first dot), so the underscore now goes immediately
// after the reserved word: CON -> CON_, CON.vrm -> CON_.vrm, while CONSOLE is left alone.
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i;
// Round 536: this is the single chokepoint for every exported filename (.vrm, .hina.json and the
// screenshot PNG), built from meta.title, so it was attacked directly with 20 payloads. Path
// escape was already impossible - separators become '_', so '../../../etc/passwd' collapses to
// '.._.._.._etc_passwd' - and the Windows reserved-device guard held. Three gaps did show up:
//   1. C0 control characters survived, even though the VRM writer's str() and sanitizeMeta()
//      (Round 535) both strip them. This function was the third layer still out of contract.
//   2. BIDI overrides survived, which is the classic filename display-spoof (a .vrm that reads
//      as another extension in a file manager). Reachable via a crafted .hina.json, since those
//      code points are not C0 and so pass sanitizeMeta().
//   3. A leading dot made the export a hidden file on Unix ('where did my file go?'), and a
//      trailing dot is silently dropped by Windows.
// Severity is genuinely low - output always carries a .vrm/.json/.png extension and cannot escape
// the download directory - but all three close in one function, so the three layers now agree.
function safeName(s, fb){
  let v=(s||'').trim()
    .replace(/[\u0000-\u001f\u007f]/g,'')      // C0 + DEL, matching str() and sanitizeMeta()
    .replace(/[\u202a-\u202e\u2066-\u2069]/g,'')    // BIDI overrides: filename display spoofing
    .replace(/[\\/:*?"<>|]/g,'_')   // path separators and Windows-illegal characters
    .slice(0,100)
    // Same drop-only lone-surrogate semantics as core stripLoneSurrogates(); duplicated because
    // safeName is outside HINA-CORE and is extracted standalone by tests. Applied after slice():
    // the cap itself can split a valid pair, while loaded input can carry lone surrogates anywhere.
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]?|[\uDC00-\uDFFF]/g, m => m.length===2 ? m : '')
    .replace(/^[.]+/,'')            // no hidden files, no dot-only names
    .replace(/[. ]+$/,'');          // Windows silently strips trailing dots and spaces
  v = v.replace(WIN_RESERVED, '$1_');
  return v||fb;
}
function fnameStem(){ return safeName(meta.title, lastGachaSeed!==null ? 'hina_gacha_'+lastGachaSeed : 'hina_'+(activePresetId||'custom')); }
// Round 500: single source of truth for document.title (and the navigator.share title, which
// wants the same string). Previously 3 uncoordinated sites raced: rebuild() (Round 33) set a
// localized-prefix + informative-name title; applyLang() (Round 449) set a localized-but-generic
// title on every lang/mode toggle; renderOut()'s updateFnPrev() set an informative-but-always-
// Japanese-prefix title whenever the Output tab rendered. Depending on which tab was open and
// which of the two later sites ran last, either the filename info or the localization was
// silently lost — they could never both hold at once. titledStem() is always both.
function titledStem(){ return (lang==='ja'?'雛':'Hina') + ' — ' + fnameStem(); }
function updateTitle(){ document.title = titledStem(); }
const canvasBlob = c => new Promise(res => c.toBlob(res, 'image/png'));
let _glLost = false;
const _hintDefault=()=>!GLOK?t('hint.noGL'):_glLost?t('hint.glLost'):t('hint.drag');
let _screenshotting = false;
let _exporting = false, _exportBtn = null, _exportedRevertTimer = null;
async function doExport(){
  if (_exporting){ showErr(t('btn.exporting')); return; }
  if (!build) return;
  // Cancel any pending "Exported ✓ → Export VRM" revert from a previous export so it doesn't
  // overwrite the "Exporting…" label of THIS export (Ctrl+S re-press within 2s of completion).
  clearTimeout(_exportedRevertTimer);
  _exportedRevertTimer = null;
  _exporting = true;
  // Compute fname before showSaveFilePicker so the picker can offer it as the suggested filename.
  const fname = safeName(meta.title, lastGachaSeed!==null ? 'hina_gacha_'+lastGachaSeed : 'hina_'+(activePresetId||'custom'))+'.vrm';
  // Progressive enhancement: File System Access API (Chrome/Edge) lets users choose where to save
  // instead of always sending to the default Downloads folder. Called before any other await so
  // user-activation context is still fresh. AbortError = user cancelled → abort silently.
  let _fsHandle = null;
  if (typeof window.showSaveFilePicker === 'function'){ try { _fsHandle = await window.showSaveFilePicker({ suggestedName: fname, types: [{ description: 'VRM 3D Avatar', accept: { 'application/octet-stream': ['.vrm'] } }] }); } catch(e){ if (e.name === 'AbortError'){ _exporting = false; return; } } }
  // Snapshot all mutable state so slider/meta changes during async awaits don't affect the export
  const exportBuild = build;
  const exportParams = structuredClone(params);
  const exportMeta = structuredClone(meta);
  const exportExprMix = structuredClone(exprMix);
  // Round 505: the shared `atlas` canvas (module-level, repainted in place by drawAtlas() from
  // both onParam()'s color branch and rebuild() — neither checks _exporting) was read live via
  // canvasBlob(atlas) below, AFTER the two async gaps above/below this point. A color edit (or
  // any rebuild-triggering change: gacha reroll, preset revert, undo/redo, JSON load) landing in
  // that window repainted the atlas with a DIFFERENT params state than exportParams/exportBuild,
  // producing a structurally valid but semantically corrupt GLB — colors baked into the atlas
  // wouldn't match the geometry/meta actually exported. Copying into an offscreen canvas here,
  // synchronously (no await between this line and the snapshots above), freezes it exactly like
  // the thumbnail below already does with `tc`.
  const exportAtlas = document.createElement('canvas');
  exportAtlas.width = atlas.width; exportAtlas.height = atlas.height;
  exportAtlas.getContext('2d').drawImage(atlas, 0, 0);
  // Round 510: _exportBtn is a module-level var reassigned every renderOut() (unlike btnScreenshot/
  // btnSaveJson, which are static header buttons — see doScreenshot()/saveJson()'s local `const
  // btn=$('...')`). If the user switches away from the Output tab and back while an export is
  // in-flight, renderOut() creates a brand-new button and reassigns _exportBtn to it. Without
  // pinning the exact instance here, the finally block's focus-restore below would read whatever
  // _exportBtn CURRENTLY is at that point — a fresh button the user never actually clicked — and
  // steal focus onto it from wherever the user has since moved on to (e.g. mid-typing in another
  // field), even though _exportFocusWasBtn only ever answered "was the ORIGINAL button focused?".
  const _exportBtnAtStart = _exportBtn;
  const _exportFocusWasBtn = document.activeElement === _exportBtn;
  if (_exportBtn){ _exportBtn.disabled = true; _exportBtn.setAttribute('aria-busy','true'); _exportBtn.textContent = t('btn.exporting'); }
  { const sr=$('srStatus'); if(sr) sr.textContent=t('btn.exporting'); }
  try{
    let thumbBytes = null;
    if (GLOK && !_glLost){
      renderFrame(performance.now());            // same task → buffer readable
      const sq = Math.min(cv.width, cv.height);
      const tc = document.createElement('canvas');
      tc.width = tc.height = 256;
      tc.getContext('2d').drawImage(cv, (cv.width-sq)/2, (cv.height-sq)/2, sq, sq, 0, 0, 256, 256);
      const tb = await canvasBlob(tc);
      if (tb) thumbBytes = new Uint8Array(await tb.arrayBuffer());
    }
    const atlasBlob = await canvasBlob(exportAtlas);
    if (!atlasBlob) throw new Error('atlas toBlob returned null');
    const ab = await atlasBlob.arrayBuffer();
    const {bytes} = HINA.exportVRM(exportBuild, exportParams, exportMeta, new Uint8Array(ab), thumbBytes, exportExprMix);
    // Guard: verify GLB magic (0x46546C67 = 'glTF'), version=2, and length field before download
    if (!bytes || bytes.length < 12) { showErr(t('hint.exportCorrupt')); return; }
    { const _dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      if (_dv.getUint32(0,true)!==0x46546C67||_dv.getUint32(4,true)!==2||_dv.getUint32(8,true)!==bytes.length){
        showErr(t('hint.exportCorrupt')); return; } }
    if (_fsHandle){
      // Write directly to user-chosen file via File System Access API
      const w = await _fsHandle.createWritable();
      await w.write(new Blob([bytes], { type: 'application/octet-stream' }));
      await w.close();
    } else {
      download(bytes, fname, 'application/octet-stream');
    }
    const sr=$('srStatus');
    if (sr) sr.textContent = t('a11y.exported').replace('{name}',fname).replace('{size}',Math.round(bytes.length/1024)+' KB');
    if (_exportBtn){ _exportBtn.textContent=t('btn.exported');
      _exportedRevertTimer = setTimeout(()=>{ _exportedRevertTimer=null; if(_exportBtn && !_exporting) _exportBtn.textContent=t('btn.export'); },2000); }
  }catch(e){ showErr(t('err.exportFailed')+': '+_errMsg(e)); }
  finally{
    _exporting = false;
    if (_exportBtn){ _exportBtn.disabled = false; _exportBtn.removeAttribute('aria-busy');
      // Ensure button text always resets — catch branch sets showErr but doesn't touch textContent
      if (_exportBtn.textContent===t('btn.exporting')) _exportBtn.textContent=t('btn.export');
      // Only restore focus if _exportBtn still refers to the exact button instance the user
      // clicked (not a later renderOut() replacement) — otherwise silently no-op, same as the
      // already-detached case isConnected already guards against.
      if (_exportFocusWasBtn && _exportBtn===_exportBtnAtStart && _exportBtn.isConnected) _exportBtn.focus(); }
  }
}
let _savingJson = false;
async function saveJson(){
  // Round 504: doExport()/doScreenshot() both self-guard against re-entry (_exporting/
  // _screenshotting) before doing anything — saveJson() didn't. btn.disabled only blocks a
  // second mouse click (browsers suppress click on disabled controls); it does nothing against
  // the Ctrl+Shift+S keyboard shortcut, which fires from document regardless of the button's
  // state. A user double-pressing the shortcut (or clicking then pressing it) between
  // showSaveFilePicker() resolving and w.close() resolving could launch two independent
  // serialize+write sequences targeting the same suggested filename; whichever close() resolves
  // last wins with no ordering guarantee, so a *staler* snapshot could silently overwrite a
  // newer one while the SR announcement from the later call falsely reports success.
  if (_savingJson) return;
  _savingJson = true;
  const btn=$('btnSaveJson');
  // Disabling a focused control drops focus to <body> (standard browser behavior) — btn is
  // disabled below BEFORE the async showSaveFilePicker gap even opens, so without restoring
  // focus here, keyboard/screen-reader users land on <body> after every save attempt. doExport()
  // and doScreenshot() already capture+restore focus around their own async gaps; this mirrors it.
  const _wasFocused = btn && document.activeElement===btn;
  if(btn){ btn.disabled=true; btn.setAttribute('aria-busy','true'); }
  const _done=()=>{ _savingJson=false; if(btn){ btn.disabled=false; btn.removeAttribute('aria-busy'); if(_wasFocused && btn.isConnected) btn.focus(); } };
  const fname=fnameStem()+'.hina.json';
  const bytes=new TextEncoder().encode(HINA.serialize(params,meta,exprMix));
  if (typeof window.showSaveFilePicker==='function'){ try { const h=await window.showSaveFilePicker({suggestedName:fname,types:[{description:'Hina JSON',accept:{'application/json':['.json']}}]}); const w=await h.createWritable(); await w.write(new Blob([bytes],{type:'application/json'})); await w.close(); } catch(e){ _done(); if(e.name==='AbortError') return; download(bytes,fname,'application/json'); const sr2=$('srStatus'); if(sr2) sr2.textContent=t('a11y.savedJson').replace('{name}',fname); return; } } else { download(bytes,fname,'application/json'); }
  _done();
  const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.savedJson').replace('{name}',fname);
}
function doScreenshot(){
  if (!GLOK || _glLost){ showErr(_hintDefault()); return; }
  if (_screenshotting) return;
  _screenshotting = true;
  const btn=$('btnScreenshot');
  const _scrFocusWasBtn = document.activeElement === btn;
  if (btn){ btn.disabled=true; btn.setAttribute('aria-busy','true'); }
  const _scrDone=()=>{ _screenshotting=false; if (btn){ btn.disabled=false; btn.removeAttribute('aria-busy'); if (_scrFocusWasBtn) btn.focus(); } };
  // Round 505: cv.toBlob()'s pixel capture is frozen at call time (browser spec), but
  // fnameStem()/meta.title were previously re-read live INSIDE the async callback below — an
  // undo/redo (or any rebuild-triggering edit) landing in that gap could hand out a filename/
  // share-title from a different generation than the pixels actually captured. Snapshot
  // synchronously here, mirroring how doExport() snapshots params/meta/exprMix before its own
  // async gaps.
  const scrFname = fnameStem()+'.png';
  const scrTitle = titledStem();
  const scrText = meta.title||fnameStem();
  try{
    renderFrame(performance.now()); // render into buffer before browser flushes it
    cv.toBlob(blob=>{
      _scrDone();
      if (!blob){ showErr(t('err.screenshotFailed')); return; }
      const fname = scrFname;
      // Web Share API on mobile: native share sheet (send to chat, save to photos, etc.) is more
      // useful than a Downloads-folder file. Falls back to <a download> when share unavailable or
      // user cancels. canShare check guards against browsers that have navigator.share but not file support.
      const file = (typeof File==='function') ? new File([blob], fname, {type:'image/png'}) : null;
      const _fallbackDownload = ()=>{
        const url=URL.createObjectURL(blob);
        const a=document.createElement('a');
        a.href=url; a.download=fname; a.setAttribute('aria-hidden','true');
        document.body.append(a); a.click(); a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      };
      const sr=$('srStatus');
      if (file && navigator.canShare && navigator.canShare({files:[file]}) && navigator.share){
        navigator.share({files:[file], title:scrTitle, text:scrText}).then(()=>{
          if(sr) sr.textContent=t('a11y.screenshotShared');
        }).catch(err=>{
          // AbortError = user cancelled — silently ignore. Other errors → fallback.
          if (err && err.name==='AbortError') return;
          _fallbackDownload();
          if(sr) sr.textContent=t('a11y.screenshotDone');
        });
      } else {
        _fallbackDownload();
        if(sr) sr.textContent=t('a11y.screenshotDone');
      }
    },'image/png');
  }catch(e){ _scrDone(); showErr(t('err.screenshotFailed')); }
}

/* ---------- rebuild ---------- */
function rebuild(){
  params=HINA.sanitize(params);
  try{ build=HINA.buildAvatar(params); }
  catch(e){ showErr(t('err.buildFailed')+': '+_errMsg(e)); return; }
  drawAtlas(params);
  uploadTexture();
  uploadGeometry();
  initSprings();
  morphW={}; morphDirty=true;
  activeExpr = null;
  buildExprBar();
  // Roving tabindex for exprBar: registered once here (not inside buildExprBar) to avoid listener accumulation
  const _bar=$('exprBar');
  if (_bar && !_bar.dataset.kbBound){
    _bar.dataset.kbBound='1';
    _bar.addEventListener('keydown', e=>{
      const btns=[..._bar.querySelectorAll('.eBtn')];
      const ci=btns.indexOf(document.activeElement); if(ci<0) return;
      let ni=-1;
      if (e.key==='ArrowRight'||e.key==='ArrowDown') ni=(ci+1)%btns.length;
      else if (e.key==='ArrowLeft'||e.key==='ArrowUp') ni=(ci-1+btns.length)%btns.length;
      else if (e.key==='Home') ni=0;
      else if (e.key==='End') ni=btns.length-1;
      if (ni<0) return;
      e.preventDefault();
      btns.forEach((b,i)=>b.setAttribute('tabindex', i===ni?'0':'-1'));
      btns[ni].focus();
    });
  }
  updateTitle();
  updateStats();
  saveState();
}

/* ---------- header / dialogs / boot ---------- */
// version from core — single source of truth (HINA.VERSION)
if ($('aboutVer')) $('aboutVer').textContent = 'v' + HINA.VERSION;
function applyLang(){
  document.documentElement.lang = lang;
  updateTitle();
  const mh=$('mainH1'); if(mh) mh.setAttribute('aria-label', lang==='ja' ? '雛 VRMアバターメーカー' : 'Hina — VRM Avatar Maker');
  const bl=$('btnLang'); bl.textContent=lang==='ja'?'EN':'JA';
  bl.title=t('btn.lang.tip'); bl.setAttribute('aria-label', t('btn.lang.tip'));
  const bm=$('btnMode'); bm.textContent=mode==='easy'?t('mode.easy'):t('mode.detail');
  bm.title=mode==='easy'?t('mode.easy.tip'):t('mode.detail.tip');
  bm.setAttribute('aria-label', (mode==='easy'?t('mode.easy.tip'):t('mode.detail.tip')));
  bm.setAttribute('aria-pressed', String(mode==='detail'));
  $('hint').textContent = _hintDefault();
  if (!GLOK || _glLost){ const sr=$('srStatus'); if(sr) sr.textContent=_hintDefault(); }
  cv.setAttribute('aria-label', GLOK && !_glLost ? t('a11y.canvas') : _hintDefault());
  cv.setAttribute('aria-roledescription', t('a11y.canvas.role'));
  $('tabs').setAttribute('aria-label', t('a11y.tabs'));
  $('exprBar').setAttribute('aria-label', t('a11y.exprBar'));
  $('stage').setAttribute('aria-label', t('a11y.stage'));
  $('panel').setAttribute('aria-label', t('a11y.panel'));
  $('btnAbout').setAttribute('aria-label', t('a11y.about.btn'));
  $('btnAbout').setAttribute('aria-haspopup', 'dialog');
  if (!$('aboutDlg').open) $('btnAbout').setAttribute('aria-expanded', 'false');
  $('btnAbout').setAttribute('aria-keyshortcuts', '?');
  $('btnMode').setAttribute('aria-keyshortcuts', 'M');
  $('aboutClose').setAttribute('aria-keyshortcuts', 'Escape');
  $('aboutTxt').textContent = t('about');
  if ($('aboutKeysSumm')) $('aboutKeysSumm').textContent = t('about.keys');
  if ($('aboutKeys')) $('aboutKeys').textContent = t('about.keyList');
  $('aboutClose').textContent = t('about.close');
  if ($('heightLbl')) $('heightLbl').textContent = t('lbl.height');
  // rankBadge static reset (heightBadge is excluded — it gets a dynamic label in updateStats)
  document.querySelectorAll('.rankBadge:not(#heightBadge)').forEach(b=>b.setAttribute('aria-label', t('a11y.rankBadge')));
  const sc=$('btnScreenshot'); if(sc){ sc.textContent=t('btn.screenshot'); sc.title=t('btn.screenshot.tip'); sc.setAttribute('aria-label',t('btn.screenshot.tip')); sc.setAttribute('aria-keyshortcuts','Control+Shift+P Meta+Shift+P'); sc.style.display=(GLOK&&!_glLost)?'':'none'; }
  const nov=$('noGlOverlay'); if(nov) nov.textContent=t('hint.noGL');
  const sd=$('sliderDesc'); if(sd) sd.textContent=t('hint.sliderReset');
  const sl=$('skipLink'); if(sl) sl.textContent=t('a11y.skip');
  document.documentElement.lang = lang;
  // scrollReset=false: user stays on the same tab — preserve their scroll position across lang/mode changes
  renderTabs(); renderBody(false); buildExprBar(); updateStats();
}
$('btnLang').addEventListener('click',()=>{ lang=lang==='ja'?'en':'ja'; saveState(); applyLang(); const sr=$('srStatus'); if(sr) sr.textContent=t('btn.lang.tip'); });
$('btnMode').addEventListener('click',()=>{ mode=mode==='easy'?'detail':'easy'; saveState(); applyLang(); const sr=$('srStatus'); if(sr) sr.textContent=mode==='easy'?t('mode.easy.tip'):t('mode.detail.tip'); });
$('btnScreenshot').addEventListener('click', doScreenshot);
let _dlgReturnFocus = null;
// Round 501: #skipLink is a real focusable <a href> sibling of <header>/<main> (not a descendant
// of either — see build/00-head.html body order), so it was left out of the inert scope entirely.
// Round 411's own rationale for inert ("screen readers can browse behind aria-modal dialogs on
// some AT/browser combos") applies to it exactly the same as header/main: off-screen via
// position:fixed;top:-4rem is not display:none/aria-hidden/inert, so it stayed reachable by an
// AT virtual cursor while the About dialog was modal, and activating it (href="#tabBody") would
// move focus behind the open dialog — defeating the modal boundary this feature exists to enforce.
const _dlgBg = ()=>{ const sl=$('skipLink'), h=document.querySelector('header'), m=document.querySelector('main'); return (sl&&h&&m)?[sl,h,m]:[]; };
const openAbout=()=>{ _dlgReturnFocus=document.activeElement; _dlgBg().forEach(el=>{ el.inert=true; }); $('btnAbout').setAttribute('aria-expanded','true'); $('aboutDlg').showModal(); };
$('btnAbout').addEventListener('click', openAbout);
$('aboutClose').addEventListener('click',()=>$('aboutDlg').close());
// close dialog on backdrop click (click on the dialog element itself = outside the content box)
$('aboutDlg').addEventListener('click',e=>{ if (e.target===$('aboutDlg')) $('aboutDlg').close(); });
// Restore focus to the trigger element (or btnAbout fallback) when dialog closes
$('aboutDlg').addEventListener('close',()=>{ _dlgBg().forEach(el=>{ el.inert=false; }); $('btnAbout').setAttribute('aria-expanded','false'); ((_dlgReturnFocus && _dlgReturnFocus.isConnected) ? _dlgReturnFocus : $('btnAbout')).focus(); _dlgReturnFocus=null; });

// When WebGL is unavailable, create a centered overlay on the canvas so the
// black rectangle doesn't look like a crash — hint bar text alone is easy to miss
if (!GLOK){
  const ov=document.createElement('div');
  ov.setAttribute('aria-hidden','true');
  ov.style.cssText='position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;color:var(--text-faint);font-size:13px;text-align:center;padding:24px';
  ov.id='noGlOverlay';
  $('stage').appendChild(ov);
}
loadState();
// Shareable seed link: ?seed=N reproduces the exact gacha result — no server round-trip,
// purely client-side query-string parsing (same "zero communication" posture as ?selftest).
// Overrides whatever loadState() restored, since an explicit URL seed signals deliberate intent
// to view that avatar. A malformed/missing param is silently ignored (falls back to local state).
{
  const qSeed = new URLSearchParams(location.search).get('seed');
  if (qSeed !== null){
    const clamped = clampSeed(qSeed);
    if (clamped !== null){
      lastGachaSeed = clamped;
      params = HINA.randomParams(clamped);
      activePresetId = null;
    }
  }
}
rebuild();
applyLang();
// Request durable storage so browsers don't LRU-evict auto-saved avatar state under storage pressure.
// Fire-and-forget: no UI on grant (silent win); no UI on denial (existing behaviour, warn devs only).
if (!_lsBroken) navigator.storage?.persist?.();
// Persistent warning when localStorage is broken (Safari Private mode etc.) — surfaces after
// applyLang() so the i18n key resolves correctly. Badge stays permanently; showErr() adds assertive SR.
if (_lsBroken){
  const b=$('autoSaveBadge');
  if (b){ b.removeAttribute('aria-hidden'); b.textContent=t('hint.saveFail'); b.style.color='var(--warn)'; b.style.opacity='1'; }
  showErr(t('hint.saveFail'));
}
// Rank badges are clickable shortcuts to the Stats/Export tab
document.querySelectorAll('.rankBadge').forEach(b=>{
  b.style.cursor='pointer';
  b.setAttribute('role','button');
  b.setAttribute('tabindex','0');
  const goStats=()=>{ const chg=activeTab!=='out'; activeTab='out'; renderTabs(); renderBody(chg); $('tab-out').focus(); };
  b.addEventListener('click', goStats);
  b.addEventListener('keydown', e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); goStats(); }});
});
// Keyboard shortcuts: Ctrl+S=VRM export, Ctrl+Shift+S=JSON save, Ctrl+Z=undo, Ctrl+Shift+Z=redo, ?=about, 1-8=tabs
document.addEventListener('keydown',e=>{
  const tag=document.activeElement.tagName;
  const notField = !['INPUT','SELECT','TEXTAREA'].includes(tag) && !document.activeElement.isContentEditable;
  const dlgOpen = $('aboutDlg').open;
  if (!dlgOpen){
    // Round 507: KeyboardEvent.key reflects Caps Lock state for letter keys — e.g. the 's' key
    // reports as 'S' with Caps Lock on and no Shift, and back to 's' with Caps Lock + Shift
    // together (the two invert-case effects cancel out). Comparing against a fixed-case literal
    // made every shortcut below silently no-op whenever Caps Lock was on, in EITHER Shift state,
    // since neither branch's case-sensitive key check could ever match. Lowercasing letter keys
    // and using e.shiftKey as the sole (case-independent) discriminator fixes every one of them
    // at once — the same pattern the 'm'/'M' mode-toggle shortcut a few lines below already used.
    const key = e.key.length===1 ? e.key.toLowerCase() : e.key;
    if ((e.ctrlKey||e.metaKey) && key==='s' && e.shiftKey && notField){
      e.preventDefault(); saveJson();
    } else if ((e.ctrlKey||e.metaKey) && key==='s' && !e.shiftKey && notField){
      e.preventDefault(); doExport();
    } else if ((e.ctrlKey||e.metaKey) && key==='z' && !e.shiftKey && notField){
      e.preventDefault(); doUndo();
    } else if ((e.ctrlKey||e.metaKey) && key==='z' && e.shiftKey && notField){
      e.preventDefault(); doRedo();
    } else if ((e.ctrlKey||e.metaKey) && key==='p' && e.shiftKey && notField){
      e.preventDefault(); doScreenshot();
    }
    if (e.key==='?' && !e.ctrlKey && !e.metaKey && notField){
      e.preventDefault(); openAbout();
    }
    if ((e.key==='m'||e.key==='M') && !e.ctrlKey && !e.metaKey && !e.altKey && notField){
      e.preventDefault();
      const wasInTabBody = $('tabBody').contains(document.activeElement);
      const wasOnTabNav = $('tabs').contains(document.activeElement);
      mode=mode==='easy'?'detail':'easy'; saveState(); applyLang();
      if (wasInTabBody) $('btnMode').focus();
      else if (wasOnTabNav){ const ft=$('tab-'+activeTab); if(ft) ft.focus(); }
      const sr=$('srStatus'); if(sr) sr.textContent=mode==='easy'?t('mode.easy.tip'):t('mode.detail.tip');
    }
    if (notField && !e.ctrlKey && !e.metaKey && !e.altKey && /^[1-8]$/.test(e.key)){
      const ti=parseInt(e.key)-1;
      if (ti<TABS.length){ e.preventDefault(); const chg=TABS[ti]!==activeTab; activeTab=TABS[ti]; renderTabs(); renderBody(chg); $('tab-'+TABS[ti]).focus(); }
    }
  }
  if (e.key==='Escape' && !$('aboutDlg').open){
    if (document.body.classList.contains('drag-over')){
      document.body.classList.remove('drag-over');
      const h=$('hint'); if(h){ h.style.color=''; h.textContent=activeExpr?t('expr.'+activeExpr)+' — '+t('hint.exprOff'):_hintDefault(); }
    } else if (activeExpr !== null){
      e.preventDefault(); setExpr(null);
    }
  }
});
const _emergencySave=()=>{ clearTimeout(_saveTimer); try{ localStorage.setItem(LS, JSON.stringify({params, meta, lang, mode, activeTab, activePresetId, lastGachaSeed, gachaLocks, exprMix})); }catch(e){} };
// pagehide is sufficient and does not prevent bfcache (unlike beforeunload, which blocks it).
window.addEventListener('pagehide', _emergencySave);
// Mobile browsers may kill backgrounded tabs without firing pagehide — flush on visibilitychange too.
document.addEventListener('visibilitychange', ()=>{ if(document.hidden && _saveTimer) _emergencySave(); });
// Drag-and-drop JSON loading — complement the file button; 'Files' check avoids conflicts with 3D canvas drag
document.body.addEventListener('dragover',e=>{
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault(); document.body.classList.add('drag-over');
  const h=$('hint'); if(h){ h.textContent=t('hint.dropJson'); h.style.color='var(--accent)'; }
});
document.body.addEventListener('dragleave',e=>{
  if(!e.relatedTarget){ document.body.classList.remove('drag-over');
    const h=$('hint'); if(h){ h.style.color=''; h.textContent=activeExpr?t('expr.'+activeExpr)+' — '+t('hint.exprOff'):_hintDefault(); } }
});
document.body.addEventListener('drop',e=>{
  document.body.classList.remove('drag-over');
  // Round 509: dragleave and the Escape handler both restore the activeExpr ternary (show the
  // expression-preview hint if one is active, not the generic default) — drop dropped the
  // ternary and always used _hintDefault(). Harmless on a successful load (rebuild() resets
  // activeExpr=null anyway, making _hintDefault() correct by the time anyone reads it), but a
  // dropped file with a valid .json name/type that fails deserialize() (FileReader is
  // genuinely async) briefly shows the wrong hint until showErr() supersedes it moments later.
  const h=$('hint'); if(h){ h.style.color=''; h.textContent=activeExpr?t('expr.'+activeExpr)+' — '+t('hint.exprOff'):_hintDefault(); }
  if (!e.dataTransfer.files.length) return;
  e.preventDefault();
  const f=e.dataTransfer.files[0];
  if (!f.name.endsWith('.json') && f.type!=='application/json') { showErr(t('err.loadFailed')); return; }
  if (f.size>2*1024*1024) { showErr(t('err.loadTooLarge')); return; }
  const rd=new FileReader();
  rd.onload=()=>{
    // Same strict-decode contract as the file-input path above: malformed UTF-8 is corrupt input,
    // not text that may be silently rewritten with U+FFFD.
    let text; try{ text=decodeJsonUtf8(rd.result); }
    catch(err){ showErr(t('err.loadFailed')); return; }
    const d=HINA.deserialize(text);
    if (d){ captureUndo(); params=d.params; meta=Object.assign({},META_DEFAULTS,d.meta); exprMix=d.exprMix; activePresetId=null; lastGachaSeed=null; rebuild(); renderBody(); saveState();
      const tb=$('tabBody'); if(tb) tb.focus();
      const sr=$('srStatus'); if(sr) sr.textContent=t('a11y.loadedJson').replace('{name}',f.name); }
    else { showErr(t('err.loadFailed')); } };
  rd.onerror=rd.onabort=()=>showErr(t('err.loadFailed'));
  rd.readAsArrayBuffer(f);
});
// Roving tabindex: arrow keys navigate between tabs (ARIA tablist pattern)
$('tabs').addEventListener('keydown',e=>{
  const idx=TABS.indexOf(activeTab), n=TABS.length; let ni=-1;
  if (e.key==='ArrowRight'||e.key==='ArrowDown') ni=(idx+1)%n;
  else if (e.key==='ArrowLeft'||e.key==='ArrowUp') ni=(idx-1+n)%n;
  else if (e.key==='Home') ni=0;
  else if (e.key==='End') ni=n-1;
  if (ni<0) return;
  e.preventDefault();
  activeTab=TABS[ni]; renderTabs(); renderBody(); $('tab-'+TABS[ni]).focus();
});
camDist=build.dims.H*1.85; camTarget=[0,build.dims.H*0.55,0];
cv.addEventListener('webglcontextlost', e=>{ e.preventDefault();
  _glLost = true;
  showErr(t('hint.glLost'));
  cv.setAttribute('aria-label', t('hint.glLost'));
  const sc=$('btnScreenshot'); if(sc){ sc.disabled=true; sc.style.display='none'; } });
cv.addEventListener('webglcontextrestored', ()=>{ _emergencySave(); location.reload(); });
if (location.search.indexOf('selftest')>=0){
  const st=HINA.selfTest();
  const box=$('selftestBox'); box.style.display='block';
  const pass=st.results.filter(r=>r.ok).length, total=st.results.length;
  const countStr=t('selftest.count').replace('{pass}',pass).replace('{total}',total);
  box.append(el('div',{style:'font-weight:700;margin-bottom:6px;color:'+(st.ok?'var(--ok)':'var(--err)')},
    (st.ok?t('selftest.ok'):t('selftest.ng'))+' — '+countStr));
  for(const r of st.results)
    box.append(el('div',{style:'color:'+(r.ok?'var(--text-dim)':'var(--err)')},
      (r.ok?'✓ ':'✗ ')+r.name+(r.msg?' — '+r.msg:'')));
}
window.addEventListener('unhandledrejection', e=>{ if(e.reason) showErr(t('err.unexpected')+': '+_errMsg(e.reason)); });
let _rafPaused = false;
document.addEventListener('visibilitychange', () => { _rafPaused = document.hidden; });
(function loop(t){ requestAnimationFrame(loop); if (!_rafPaused) renderFrame(t||0); })(0);
})();
</script>
</body>
</html>
