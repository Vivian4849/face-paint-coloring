#!/usr/bin/env python3
"""
生成一个「单文件演示版 HTML」：把线稿与 mask 以 base64 内嵌，
无需 npm / 服务器，双击即可在浏览器打开涂色。

针对手机端做过三处特别处理：
1. 线稿重编码为「纯黑 + alpha」的 LA 灰度 PNG，1.65MB -> 约 90KB。
   白底合成后与原图平均色差 0.05/255，肉眼不可区分。
   体积下降后手机 WebView 不再因超大 data URI 解码失败而白屏。
2. 加载增加超时兜底（12 秒）+ 全局错误捕获，任何异常都会在页面上
   显示可读原因，不会一直停在「正在加载」。
3. 没有 PointerEvent 的老浏览器自动降级到 touch 事件。

用法：
    python scripts/make-standalone-demo.py
输出：
    脸谱涂色_演示版.html（项目根目录）
"""
import base64
import io
import os

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LINE = os.path.join(ROOT, "public", "assets", "patterns", "p1-line.png")
MASK = os.path.join(ROOT, "public", "assets", "patterns", "p1-mask.png")
OUT = os.path.join(ROOT, "脸谱涂色_演示版.html")


def line_b64(path):
    """线稿：纯黑 RGB + 等效 alpha，存为 LA PNG（体积约为原 RGBA 的 1/18）。"""
    im = Image.open(path).convert("RGBA")
    arr = np.asarray(im).astype(np.float32)
    g = arr[:, :, :3].mean(2)
    a = arr[:, :, 3]
    # 白底等价换算：黑线在 alpha' 下与 原灰度在 alpha 下合成结果相同
    a2 = np.clip(a * (255.0 - g) / 255.0, 0, 255).astype(np.uint8)
    la = Image.merge("LA", [Image.new("L", im.size, 0), Image.fromarray(a2, "L")])
    buf = io.BytesIO()
    la.save(buf, "PNG", optimize=True)
    raw = buf.getvalue()
    print("线稿重编码: %.1f KB -> %.1f KB"
          % (os.path.getsize(path) / 1024, len(raw) / 1024))
    return "data:image/png;base64," + base64.b64encode(raw).decode("ascii")


def plain_b64(path):
    with open(path, "rb") as f:
        raw = f.read()
    print("mask 内嵌: %.1f KB" % (len(raw) / 1024))
    return "data:image/png;base64," + base64.b64encode(raw).decode("ascii")


HTML = r'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,minimum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="format-detection" content="telephone=no">
<title>脸谱数字涂色 · Face Painting by Numbers</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Ccircle cx='32' cy='32' r='30' fill='%23c62828'/%3E%3C/svg%3E">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;overscroll-behavior:none;touch-action:none;user-select:none;-webkit-user-select:none;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;background:#faf7f2;color:#222}
.app{display:flex;flex-direction:column;height:100%;height:-webkit-fill-available;height:100dvh;padding-top:env(safe-area-inset-top)}
.topbar{flex:0 0 auto;display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:8px 14px 4px}
.brand{font-size:16px;font-weight:700;line-height:1.15}.brand small{font-size:11px;font-weight:400;color:#999;margin-left:6px}
.meta{font-size:12px;color:#666;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:right;line-height:1.3}
.meta .en{display:block;font-size:10.5px;color:#8d8d8d}
/* 中英双语：中文一行，英文小一号一行 */
.bi{display:inline-flex;flex-direction:column;line-height:1.18;align-items:center}
.bi .en{font-size:.68em;font-weight:500;opacity:.65;letter-spacing:.01em}
.colorbar{flex:0 0 auto;display:flex;gap:10px;overflow-x:auto;touch-action:pan-x;padding:8px 14px 10px;scrollbar-width:none}
.colorbar::-webkit-scrollbar{display:none}
.swatch{flex:0 0 auto;width:46px;height:46px;border-radius:50%;border:3px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.25);cursor:pointer;outline:3px solid transparent;outline-offset:1px;padding:0}
.swatch.active{transform:scale(1.1);outline-color:#333}
.stage{position:relative;flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center;touch-action:none;overflow:hidden}
.canvas-stack{position:relative;flex:0 0 auto;width:0;height:0;max-width:100%;max-height:100%}
.canvas-stack canvas{position:absolute;inset:0;display:block;width:100%;height:100%;touch-action:none}
.paint-canvas{z-index:1;background:#fff}.line-canvas{z-index:2;pointer-events:none}
.overlay-box{position:absolute;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(250,247,242,.96);text-align:center;color:#888;font-size:14px;line-height:1.7}
.overlay-box.error-box{color:#b71c1c;background:#ffebee;border:1px solid #ffcdd2;font-size:13px;text-align:left;display:block;padding:18px}
.overlay-box.error-box b{display:block;margin-bottom:8px;font-size:14px}
.congrats{position:absolute;top:8px;left:50%;transform:translateX(-50%);z-index:6;background:rgba(46,125,50,.92);color:#fff;padding:6px 14px;border-radius:20px;font-size:13px;text-align:center;line-height:1.2;pointer-events:none}
.congrats .en{opacity:.85}
.brush-row{flex:0 0 auto;display:flex;align-items:center;gap:12px;padding:4px 16px 6px;font-size:13px;color:#666}
.brush-row input{flex:1;accent-color:#c62828;touch-action:auto}
.toolbar{flex:0 0 auto;display:flex;gap:8px;padding:8px 12px calc(10px + env(safe-area-inset-bottom));border-top:1px solid #e8e2d9;background:#fffdf9}
.toolbar button,.modal-actions button{flex:1;min-height:52px;display:flex;align-items:center;justify-content:center;flex-direction:column;border:1px solid #d8d2c8;border-radius:10px;background:#fff;color:#222;font-size:15px;font-family:inherit;line-height:1.15;cursor:pointer;padding:5px 2px}
.toolbar button:disabled{opacity:.45}
.toolbar button.primary,.modal-actions button.primary{background:#c62828;border-color:#c62828;color:#fff;font-weight:600}
.mask{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.45);touch-action:none}
.modal{width:100%;max-width:380px;background:#fff;border-radius:16px;padding:22px;touch-action:auto}
.modal h2{margin:0 0 18px;font-size:19px}
.field{display:block;margin-bottom:14px}.field>span{display:block;margin-bottom:6px;font-size:14px}.field em{color:#c62828;font-style:normal;font-size:12px}
.field input{width:100%;height:46px;padding:0 12px;border:1px solid #ccc;border-radius:8px;font-size:16px;font-family:inherit;touch-action:auto;-webkit-user-select:auto;user-select:auto}
.field input.readonly{background:#f4f4f4;color:#666}
.err{color:#c62828;font-size:13px;margin:-6px 0 10px}.hint{font-size:12px;color:#888;line-height:1.5}
.modal-actions{display:flex;gap:10px;margin-top:20px}
.toast{position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:200;background:rgba(0,0,0,.82);color:#fff;padding:10px 18px;border-radius:22px;font-size:14px;pointer-events:none;max-width:80vw;text-align:center}
</style>
</head>
<body>
<div class="app">
  <header class="topbar"><div class="brand">脸谱数字涂色<small>演示版 Demo</small><span style="display:block;font-size:11px;font-weight:500;color:#8d8d8d;letter-spacing:.2px">Face Painting by Numbers</span></div><div class="meta" id="meta">脸谱1 · 完成 0/5 区 · 0%<span class="en">Pattern 1 · 0/5 regions · 0%</span></div></header>
  <div class="colorbar" id="colorbar"></div>
  <div class="stage" id="stage">
    <div class="canvas-stack" id="stack">
      <canvas id="paint" class="paint-canvas"></canvas>
      <canvas id="line" class="line-canvas"></canvas>
    </div>
    <div class="overlay-box" id="loading"><span class="bi">正在加载脸谱…<span class="en">Loading pattern…</span></span></div>
    <div class="congrats" id="congrats" style="display:none"><span class="bi">全部完成！可以下载啦<span class="en">All done — you can download</span></span></div>
  </div>
  <div class="brush-row"><span>笔刷 Brush</span><input type="range" id="brush" min="10" max="64" value="26"></div>
  <footer class="toolbar">
    <button id="prev"><span class="bi">上一张<span class="en">Prev</span></span></button><button id="next"><span class="bi">下一张<span class="en">Next</span></span></button>
    <button id="undo"><span class="bi">撤销<span class="en">Undo</span></span></button><button id="reset"><span class="bi">重置<span class="en">Reset</span></span></button>
    <button id="download" class="primary"><span class="bi">下载<span class="en">Download</span></span></button>
  </footer>
</div>
<div id="modalRoot"></div><div id="toastRoot"></div>
<script>
var CONFIG={
  completionThreshold:0.9,
  colors:[
    {id:'c4',name:'黑',nameEn:'Black',hex:'#081730'},{id:'c3',name:'蓝',nameEn:'Blue',hex:'#0362b9'},
    {id:'c2',name:'黄',nameEn:'Yellow',hex:'#f2c90f'},{id:'c5',name:'绿',nameEn:'Green',hex:'#09a449'},
    {id:'c1',name:'红',nameEn:'Red',hex:'#da2f25'}
  ],
  patterns:[{
    id:'p1',title:'脸谱1',titleEn:'Pattern 1',
    lineArt:'__LINE_B64__',
    mask:'__MASK_B64__'
  }]
};
var $=function(id){return document.getElementById(id)};
var paintC=$('paint'),lineC=$('line'),stack=$('stack'),stage=$('stage');
var painter=null,lineImg=null,sel=0,brush=26,drawing=false,activeRegion=0,lastPt=null,strokePx=[],undoStack=[],ready=false,coverage=null;
var saveTimer=null,toastTimer=null,watchdog=null;

/* ---------- 错误可见化：任何异常都显示在加载层，不留白屏 ---------- */
function fail(title,detail){
  if(ready)return;
  var box=$('loading');
  box.className='overlay-box error-box';
  box.innerHTML='<b>'+title+'</b>'+(detail?String(detail).replace(/</g,'&lt;'):'')+
    '<br><br>请改用手机自带浏览器（Safari / Chrome）打开；<br>若通过微信打开出现空白，请点右上角「···」→「在浏览器中打开」。'+
    '<br><br>Please open this file in Safari or Chrome. If you opened it inside WeChat, tap the “···” menu and choose “Open in browser”.';
}
window.onerror=function(msg,src,line,col,err){fail('运行出错 / Error',(err&&err.message)||msg);return false};
window.onunhandledrejection=function(e){fail('运行出错 / Error',(e.reason&&e.reason.message)||e.reason)};

function hexRgb(h){var n=parseInt(h.replace('#',''),16);return [(n>>16)&255,(n>>8)&255,n&255]}
function loadImg(src){
  return new Promise(function(res,rej){
    var i=new Image();
    var done=false;
    i.onload=function(){if(done)return;done=true;res(i)};
    i.onerror=function(){if(done)return;done=true;rej(new Error('图片解码失败'))};
    i.src=src;
    if(i.complete&&i.naturalWidth>0&&!done){done=true;res(i)}
  })
}
function toast(msg){$('toastRoot').innerHTML='<div class="toast">'+msg+'</div>';if(toastTimer)clearTimeout(toastTimer);toastTimer=setTimeout(function(){$('toastRoot').innerHTML=''},2200)}

/* ---------- mask 解析：用 Uint32 一次读全像素，比逐字节快 3~4 倍 ---------- */
function parseMask(img){
  var w=img.naturalWidth,h=img.naturalHeight;
  var c=document.createElement('canvas');c.width=w;c.height=h;
  var ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(img,0,0);
  var d=ctx.getImageData(0,0,w,h).data;
  var u32=new Uint32Array(d.buffer,d.byteOffset,w*h);   /* little-endian: ABGR */
  var map=new Uint16Array(w*h),totals=[0],ids={},n=1;
  for(var i=0;i<w*h;i++){
    var v=u32[i];
    if((v>>>24)<128)continue;                 /* 透明 */
    if(v===0)continue;
    var id=ids[v];
    if(id===undefined){id=n++;ids[v]=id;totals.push(0)}
    map[i]=id;totals[id]++;
  }
  if(n<3)throw new Error('mask 里只识别到 '+(n-1)+' 个区域，素材可能不对。 Only '+(n-1)+' region(s) found in mask.');
  c.width=0;c.height=0;
  return {w:w,h:h,map:map,totals:totals};
}
function Painter(mask){this.w=mask.w;this.h=mask.h;this.map=mask.map;this.totals=mask.totals;this.img=new ImageData(this.w,this.h);this.painted=new Array(this.totals.length).fill(0)}
Painter.prototype.regionAt=function(x,y){var ix=Math.floor(x),iy=Math.floor(y);if(ix<0||iy<0||ix>=this.w||iy>=this.h)return 0;return this.map[iy*this.w+ix]};
Painter.prototype.stamp=function(cx,cy,r,rgb,rid,newPx,dirty){
  var r2=r*r,x0=Math.max(0,Math.floor(cx-r)),x1=Math.min(this.w-1,Math.ceil(cx+r)),y0=Math.max(0,Math.floor(cy-r)),y1=Math.min(this.h-1,Math.ceil(cy+r)),data=this.img.data;
  for(var y=y0;y<=y1;y++)for(var x=x0;x<=x1;x++){var dx=x-cx,dy=y-cy,d2=dx*dx+dy*dy;if(d2>r2)continue;
    var idx=y*this.w+x;if(this.map[idx]!==rid)continue;var p=idx*4,oldA=data[p+3];
    if(oldA===0){this.painted[rid]++;newPx.push(idx)}
    var edge=r-Math.sqrt(d2),na=edge>=1?255:Math.max(0,Math.round(255*edge));
    data[p]=rgb[0];data[p+1]=rgb[1];data[p+2]=rgb[2];data[p+3]=Math.max(oldA,na)}
  if(x0<=x1&&y0<=y1){dirty.x0=Math.min(dirty.x0,x0);dirty.y0=Math.min(dirty.y0,y0);dirty.x1=Math.max(dirty.x1,x1);dirty.y1=Math.max(dirty.y1,y1)}
};
Painter.prototype.stroke=function(x0,y0,x1,y1,r,rgb,rid,newPx){
  var dirty={x0:this.w,y0:this.h,x1:-1,y1:-1},dist=Math.hypot(x1-x0,y1-y0),step=Math.max(1,r*0.34),n=Math.max(1,Math.ceil(dist/step));
  for(var i=0;i<=n;i++){var t=i/n;this.stamp(x0+(x1-x0)*t,y0+(y1-y0)*t,r,rgb,rid,newPx,dirty)}
  return dirty.x1<0?null:dirty;
};
Painter.prototype.undo=function(px){var d=this.img.data;for(var i=0;i<px.length;i++){var idx=px[i],rid=this.map[idx];if(rid>0&&this.painted[rid]>0)this.painted[rid]--;var p=idx*4;d[p]=0;d[p+1]=0;d[p+2]=0;d[p+3]=0}};
Painter.prototype.clear=function(){this.img.data.fill(0);this.painted.fill(0)};
Painter.prototype.restore=function(dataUrl){var self=this;return loadImg(dataUrl).then(function(img){var c=document.createElement('canvas');c.width=self.w;c.height=self.h;var x=c.getContext('2d',{willReadFrequently:true});x.drawImage(img,0,0,self.w,self.h);var d=x.getImageData(0,0,self.w,self.h).data;self.img.data.set(d);self.painted.fill(0);for(var i=0;i<self.w*self.h;i++){if(d[i*4+3]>0){var r=self.map[i];if(r>0)self.painted[r]++}}c.width=0;c.height=0})};
Painter.prototype.coverage=function(th){var painted=0,total=0,done=0,per=[false];for(var id=1;id<this.totals.length;id++){var t=this.totals[id];total+=t;painted+=this.painted[id];var ok=t>0&&this.painted[id]/t>=th;per.push(ok);if(ok)done++}return {done:done,total:this.totals.length-1,percent:total===0?0:Math.round(painted/total*100),per:per}};

function saveKey(){return 'facedraw_demo_'+CONFIG.patterns[0].id}
function save(){
  if(!painter||!ready)return;
  if(saveTimer){clearTimeout(saveTimer);saveTimer=null}
  try{
    paintC.getContext('2d').putImageData(painter.img,0,0);
    localStorage.setItem(saveKey(),paintC.toDataURL('image/png'));
  }catch(e){
    /* 配额不足时降级为半分辨率快照，保证刷新还能恢复个大概 */
    try{
      var s=Math.floor(painter.w/2),c=document.createElement('canvas');c.width=s;c.height=s;
      c.getContext('2d').drawImage(paintC,0,0,s,s);
      localStorage.setItem(saveKey(),c.toDataURL('image/png'));
    }catch(e2){}
  }
}
function scheduleSave(){if(saveTimer)clearTimeout(saveTimer);saveTimer=setTimeout(function(){saveTimer=null;save()},1200)}
function refresh(){if(!painter)return;coverage=painter.coverage(CONFIG.completionThreshold);var p=CONFIG.patterns[0];$('meta').innerHTML=p.title+' · 完成 '+coverage.done+'/'+coverage.total+' 区 · '+coverage.percent+'%<span class="en">'+(p.titleEn||p.title)+' · '+coverage.done+'/'+coverage.total+' regions · '+coverage.percent+'%</span>';$('congrats').style.display=(coverage.total>0&&coverage.done===coverage.total)?'block':'none'}
function applyDirty(d){if(!d||!painter)return;var ctx=paintC.getContext('2d'),w=d.x1-d.x0+1,h=d.y1-d.y0+1;if(w>0&&h>0)ctx.putImageData(painter.img,0,0,d.x0,d.y0,w,h)}
function point(e){var r=paintC.getBoundingClientRect();return {x:(e.clientX-r.left)*paintC.width/r.width,y:(e.clientY-r.top)*paintC.height/r.height}}
function resize(){var s=Math.floor(Math.min(stage.clientWidth,stage.clientHeight));if(s<40)return;stack.style.width=s+'px';stack.style.height=s+'px'}

function loadPattern(){
  ready=false;
  $('loading').style.display='flex';$('loading').className='overlay-box';$('loading').innerHTML='<span class="bi">正在加载脸谱…<span class="en">Loading pattern…</span></span>';
  save();
  /* 超时兜底：12 秒还没准备好就明说卡在哪一步 */
  if(watchdog)clearTimeout(watchdog);
  watchdog=setTimeout(function(){fail('加载超时（12 秒）/ Loading timeout (12s)','脸谱素材没能解码完成。 Image could not be decoded.')},12000);
  var p=CONFIG.patterns[0];
  var stage_='解码素材 Decoding';
  Promise.all([loadImg(p.lineArt),loadImg(p.mask)]).then(function(arr){
    lineImg=arr[0];
    stage_='解析区域 Parsing mask';
    var mask=parseMask(arr[1]);
    painter=new Painter(mask);
    paintC.width=mask.w;paintC.height=mask.h;lineC.width=mask.w;lineC.height=mask.h;
    var old=null;try{old=localStorage.getItem(saveKey())}catch(e){}
    stage_='恢复进度 Restoring';
    return (old?painter.restore(old):Promise.resolve()).then(function(){
      paintC.getContext('2d').putImageData(painter.img,0,0);
      lineC.getContext('2d').drawImage(lineImg,0,0,mask.w,mask.h);
      undoStack=[];refresh();ready=true;
      if(watchdog){clearTimeout(watchdog);watchdog=null}
      $('loading').style.display='none';
      resize();setTimeout(resize,60);
    });
  }).catch(function(e){
    if(watchdog){clearTimeout(watchdog);watchdog=null}
    fail('加载失败 / Failed to load（'+stage_+'）',(e&&e.message)||e);
  });
}

/* ---------- 颜色条 ---------- */
$('colorbar').innerHTML=CONFIG.colors.map(function(c,i){return '<button class="swatch'+(i===0?' active':'')+'" data-i="'+i+'" style="background:'+c.hex+'" aria-label="'+c.name+(c.nameEn?' '+c.nameEn:'')+'"></button>'}).join('');
$('colorbar').addEventListener('click',function(e){var b=e.target.closest('.swatch');if(!b)return;sel=Number(b.dataset.i);Array.prototype.forEach.call(this.children,function(x,i){x.className='swatch'+(i===sel?' active':'')})});
$('brush').addEventListener('input',function(e){brush=Number(e.target.value)});

/* ---------- 涂色交互：优先 pointer，老浏览器降级 touch ---------- */
function beginAt(pt,e){
  var rid=painter.regionAt(pt.x,pt.y);
  activeRegion=rid;lastPt=pt;strokePx=[];
  if(rid===0)return;
  applyDirty(painter.stroke(pt.x,pt.y,pt.x,pt.y,brush,hexRgb(CONFIG.colors[sel].hex),rid,strokePx));
  refresh();scheduleSave();
}
function moveTo(pt){
  if(activeRegion===0)return;
  if(painter.regionAt(pt.x,pt.y)!==activeRegion)return;
  var last=lastPt||pt;
  applyDirty(painter.stroke(last.x,last.y,pt.x,pt.y,brush,hexRgb(CONFIG.colors[sel].hex),activeRegion,strokePx));
  lastPt=pt;refresh();scheduleSave();
}
function endStroke(){
  if(!drawing)return;drawing=false;
  if(strokePx.length>0){undoStack.push(strokePx);if(undoStack.length>20)undoStack.shift()}
  strokePx=[];save();
}
if(window.PointerEvent){
  paintC.addEventListener('pointerdown',function(e){
    if(!ready||!painter)return;if(e.pointerType==='mouse'&&e.button!==0)return;
    e.preventDefault();try{paintC.setPointerCapture(e.pointerId)}catch(err){}
    drawing=true;beginAt(point(e),e);
  });
  paintC.addEventListener('pointermove',function(e){
    if(!drawing||!painter)return;e.preventDefault();moveTo(point(e));
  });
  paintC.addEventListener('pointerup',function(e){endStroke()});
  paintC.addEventListener('pointercancel',function(e){endStroke()});
}else{
  var touchHandler=function(e){
    if(!ready||!painter)return;e.preventDefault();
    var t=e.changedTouches[0];if(!t)return;
    var pt=point(t);
    if(e.type==='touchstart'){drawing=true;beginAt(pt,e)}
    else if(drawing){moveTo(pt)}
  };
  paintC.addEventListener('touchstart',touchHandler,{passive:false});
  paintC.addEventListener('touchmove',touchHandler,{passive:false});
  paintC.addEventListener('touchend',function(e){e.preventDefault();endStroke()},{passive:false});
  paintC.addEventListener('touchcancel',function(e){e.preventDefault();endStroke()},{passive:false});
}
document.addEventListener('gesturestart',function(e){e.preventDefault()},{passive:false});
document.addEventListener('touchmove',function(e){if(e.target.closest&&e.target.closest('.modal'))return;e.preventDefault()},{passive:false});

$('undo').onclick=function(){if(!painter||!undoStack.length)return;painter.undo(undoStack.pop());paintC.getContext('2d').putImageData(painter.img,0,0);refresh();save()};
$('reset').onclick=function(){if(!painter||!window.confirm('确定清空当前图的涂色吗？\nClear all painting? This cannot be undone.'))return;painter.clear();undoStack=[];paintC.getContext('2d').clearRect(0,0,painter.w,painter.h);try{localStorage.removeItem(saveKey())}catch(e){}refresh();toast('已清空当前图 / Cleared')};
$('prev').onclick=function(){toast('演示版只放入了图 1 / Demo has only Pattern 1')};
$('next').onclick=function(){toast('演示版只放入了图 1 / Demo has only Pattern 1')};
function today(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}

$('download').onclick=function(){
  if(!ready){toast('还没加载完，稍等一下 / Not ready yet');return}
  $('modalRoot').innerHTML='<div class="mask"><div class="modal"><h2><span class="bi" style="align-items:flex-start">下载涂色图<span class="en">Download your painting</span></span></h2>'+
    '<label class="field"><span>姓名 Name <em>必填 Required</em></span><input id="dname" placeholder="请输入姓名 / Enter your name"></label>'+
    '<label class="field"><span>日期 Date</span><input id="ddate" class="readonly" value="'+today()+'" readonly></label>'+
    '<div id="derr" class="err" style="display:none">请先填写姓名 / Please enter your name</div>'+
    '<p class="hint">部分区域未完成也可以下载，进度会保留在本机。<br>You can download even if some areas are unfinished.</p>'+
    '<div class="modal-actions"><button id="dcancel"><span class="bi">取消<span class="en">Cancel</span></span></button><button id="dgo" class="primary"><span class="bi">下载 PNG<span class="en">Download PNG</span></span></button></div></div></div>';
  $('dname').addEventListener('input',function(){$('derr').style.display='none'});
  $('dcancel').onclick=function(){$('modalRoot').innerHTML=''};
  $('dgo').onclick=function(){var name=$('dname').value.trim();if(!name){$('derr').style.display='block';$('dname').focus();return}doDownload(name)};
};
function doDownload(name){
  if(!painter)return;
  var date=today(),scale=Math.max(1,1600/Math.max(painter.w,painter.h)),W=Math.round(painter.w*scale),H=Math.round(painter.h*scale),footer=Math.round(W*0.09);
  var out=document.createElement('canvas');out.width=W;out.height=H+footer;
  var ctx=out.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H+footer);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  paintC.getContext('2d').putImageData(painter.img,0,0);
  ctx.drawImage(paintC,0,0,W,H);ctx.drawImage(lineImg,0,0,W,H);
  var label=name+'　'+date,fs=Math.round(W*0.036);
  ctx.font='600 '+fs+'px -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';ctx.lineWidth=Math.max(3,fs*0.16);ctx.strokeStyle='#fff';
  var ty=H+footer/2;ctx.strokeText(label,W/2,ty);ctx.fillStyle='#1a1a1a';ctx.fillText(label,W/2,ty);
  out.toBlob(function(blob){
    if(!blob){toast('导出失败，请用电脑下载 / Export failed');return}
    var u=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=u;a.download='脸谱涂色_'+name.replace(/[\\/:*?"<>|]/g,'_')+'_'+date+'.png';
    a.rel='noopener';document.body.appendChild(a);a.click();a.remove();
    setTimeout(function(){URL.revokeObjectURL(u)},4000);
    $('modalRoot').innerHTML='';toast('已下载，进度保留 / Downloaded');
  },'image/png');
}
window.addEventListener('resize',function(){resize()});
window.addEventListener('orientationchange',function(){setTimeout(resize,220)});
document.addEventListener('visibilitychange',function(){if(document.visibilityState==='hidden')save()});
loadPattern();
</script>
</body>
</html>
'''

html = HTML.replace("__LINE_B64__", line_b64(LINE)).replace("__MASK_B64__", plain_b64(MASK))
with open(OUT, "w", encoding="utf-8") as f:
    f.write(html)

print("已生成:", OUT)
print("文件大小: %.2f MB" % (os.path.getsize(OUT) / 1024 / 1024))
