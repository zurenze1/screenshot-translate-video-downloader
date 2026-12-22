'use strict';
(() => {
  const ui = window.ui;
  const { $, el, btn, invoke, run, action, notice, message } = ui;
  if (ui.capture) return;
  const jobs = new Map(), cancelling = new Set();
  const labels = {running:'进行中',done:'已完成',failed:'失败',cancelled:'已取消'};
  const time = seconds => {
    const t = Math.floor(seconds || 0);
    return [Math.floor(t/3600), Math.floor(t/60)%60,t%60].map(n => String(n).padStart(2,'0')).join(':');
  };
  function drawJobs() {
    const active = [...jobs.values()].filter(job => job.status === 'running').length;
    $('taskCount').hidden = !active;
    $('taskCount').textContent = active;
    const rows = [...jobs.values()].sort((a,b) => b.createdAt - a.createdAt);
    for (const [parent,type] of [['jobList',''],['downloads','download'],['clipJobs','clip']]) {
      const list = $(parent), focused = list.contains(document.activeElement) ? document.activeElement.dataset.action : null;
      list.replaceChildren();
      for (const job of rows.filter(j => !type || j.type === type)) {
        const id = job.jobId || job.id;
        const line = el('div',null,'line');
        const body = el('div',null,'grow');
        const percent = Math.round(Math.max(0,Math.min(1,job.progress || 0))*100);
        body.append(el('h3',job.title),el('small', [labels[job.status],job.status === 'running' && percent + '%',
          job.message,job.path].filter(Boolean).join(' · '),job.status === 'failed' ? 'error' : ''));
        line.append(body);
        if (job.status === 'running') {
          const progress = el('progress');
          progress.setAttribute('aria-label',job.title);
          progress.max = 100;
          progress.value = percent;
          body.append(progress);
          const cancel = btn('取消',async () => {
            cancelling.add(id);
            try { await invoke('download.cancel',{jobId:id}); }
            catch (err) { cancelling.delete(id); drawJobs(); throw err; }
          });
          cancel.dataset.action = id + 'cancel';
          cancel.disabled = cancelling.has(id);
          line.append(cancel);
        } else if (job.status === 'done' && job.path) {
          for (const [method,label] of [['open','打开'],['reveal','显示位置']]) {
            const b = btn(label,() => invoke('jobs.' + method,{jobId:id}));
            b.dataset.action = id + method;
            line.append(b);
          }
        }
        list.append(line);
      }
      if (!list.children.length && type === 'download') {
        list.append(el('p','还没有下载任务。\n\n把作品的分享链接粘进来，选好保存位置再下载。\n支持抖音、B站、YouTube、小红书等，具体支持随网站变化。\n\n只想要其中几秒？打开「片段截取」，预览后选择起止点。\n去水印采用周围画面填平，复杂背景可能留痕。','downloadHint'));
      } else if (!list.children.length && !type) list.append(ui.empty('还没有任务记录'));
      if (focused) [...list.querySelectorAll('button')].find(b => b.dataset.action === focused)?.focus({preventScroll:true});
    }
  }
  let jobsRequest = 0;
  ui.refreshJobs = async () => {
    const ticket = ++jobsRequest;
    const result = await invoke('jobs.list');
    if (jobsRequest !== ticket) return;
    jobs.clear();
    for (const job of result) jobs.set(job.jobId || job.id,job);
    drawJobs();
  };
  ui.enter.jobs = ui.refreshJobs;
  ui.events['job-updated'] = ({job}) => {
    jobsRequest++;
    const id = job.jobId || job.id;
    jobs.set(id,job);
    if (job.status !== 'running') cancelling.delete(id);
    drawJobs();
  };
  ui.showDirs = () => {
    for (const id of ['downloadDir','clipDir']) {
      const path = ui.state.settings?.[id] || '系统下载目录';
      $(id).textContent = '存到：' + path + ' ▾';
      $(id).title = path;
    }
  };
  for (const b of document.querySelectorAll('[data-choose]')) b.onclick = () => run(b,async () => {
    const kind = b.dataset.choose;
    const result = await invoke('download.chooseFolder',{kind});
    if (!result.cancelled && result.path) {
      ui.state.settings[kind + 'Dir'] = result.path;
      ui.showDirs();
    }
  });
  async function startJob(method,args) {
    const result = await invoke(method,args);
    if (result?.cancelled) return;
    if (!result?.jobId) throw Error('未能建立任务，请检查保存目录。');
    notice(result.message || '已开始处理，可在任务记录中查看进度。');
    await ui.refreshJobs();
  }
  const downloadLink = $('downloadLink'), quality = $('quality');
  let inspected, generation = 0, resolving = false, starting = false;
  const defaultQuality = [['best','原画质（最高）'],['1080p','1080p 以内'],['audio','只要声音（MP3）']];
  function formats(rows = []) {
    const selected = quality.value, choices = new Map(defaultQuality);
    for (const f of rows) {
      const id = f.formatId || f.id;
      if (!choices.has(id)) choices.set(id,f.label);
    }
    quality.replaceChildren(...Array.from(choices,([value,label]) => new Option(label,value)));
    if (choices.has(selected)) quality.value = selected;
  }
  function downloadControls() {
    $('removeMark').disabled = quality.value === 'audio';
    $('toClip').disabled = !inspected || starting;
    $('downloadStart').disabled = $('pasteDownload').disabled = starting;
    $('inspect').disabled = resolving || starting;
    $('inspect').textContent = resolving ? '解析中…' : '解析链接';
  }
  downloadLink.oninput = () => {
    generation++;
    inspected = null;
    resolving = false;
    $('mediaInfo').hidden = true;
    formats();
    downloadControls();
  };
  quality.onchange = downloadControls;
  downloadLink.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('downloadStart').click(); };
  $('inspect').onclick = async () => {
    const url = downloadLink.value.trim();
    if (!url) return ui.fail('请粘贴视频链接。');
    const ticket = ++generation;
    inspected = null;
    resolving = true;
    $('mediaInfo').hidden = true;
    downloadControls();
    notice('');
    try {
      const info = await invoke('download.inspect',{url});
      if (ticket !== generation) return;
      $('mediaTitle').textContent = info.title;
      $('mediaDuration').textContent = info.duration ? time(info.duration) : '';
      $('cover').hidden = !info.thumbnail;
      $('cover').onerror = () => { $('cover').hidden = true; };
      if (info.thumbnail) $('cover').src = info.thumbnail;
      $('mediaInfo').hidden = false;
      formats(info.formats);
      inspected = info;
    } catch (err) { if (ticket === generation) ui.fail(err); }
    finally { if (ticket === generation) { resolving = false; downloadControls(); } }
  };
  async function download(paste) {
    if (starting) return;
    starting = true;
    try {
      // Trigger the one-shot native clipboard read in the trusted click itself.
      const link = paste ? invoke('download.paste') : null;
      downloadControls();
      if (link) {
        downloadLink.value = (await link).url;
        downloadLink.oninput();
      }
      const url = inspected?.url || downloadLink.value.trim();
      if (!url) throw Error('请粘贴视频链接。');
      const audioOnly = quality.value === 'audio';
      await startJob('download.start',{url,formatId:audioOnly ? 'best' : quality.value,
        audioOnly,removeWatermark:!audioOnly && $('removeMark').checked});
    } finally {
      starting = false;
      downloadControls();
    }
  }
  $('pasteDownload').onclick = () => run(null,() => download(true));
  $('downloadStart').onclick = () => run(null,() => download(false));
  for (const b of document.querySelectorAll('[data-open]')) b.onclick = () => run(b,() => invoke('download.openFolder',{kind:b.dataset.open}));
  const player = $('player'), marks = $('marks'), seek = $('seek');
  let source, pending = false, previewEnd, origin, draft, history = [];
  let edits = {watermarks:[],subtitleMode:'keep',subtitle:null};
  function showClock() {
    const t = player.currentTime || 0;
    seek.value = t;
    $('clock').textContent = time(t) + ' / ' + time(source?.duration);
    if (previewEnd != null && t >= previewEnd) {
      const end = previewEnd;
      previewEnd = null;
      player.pause();
      player.currentTime = end;
    }
  }
  function previewTick() {
    if (previewEnd == null || player.paused) return;
    showClock();
    requestAnimationFrame(previewTick);
  }
  player.ontimeupdate = showClock;
  player.onpause = () => { $('play').textContent = '播放'; previewEnd = null; };
  player.onplaying = () => { $('play').textContent = '暂停'; };
  player.onerror = () => {
    if (source) ui.fail('视频无法播放，请重新载入或换用支持的视频格式。');
  };
  ui.leave.clip = () => player.pause();
  seek.oninput = () => { previewEnd = null; player.currentTime = +seek.value; showClock(); };
  action('play',async () => {
    if (player.paused) { previewEnd = null; await player.play(); }
    else player.pause();
  });
  function parseTime(input) {
    const parts = input.trim().replace(/：/g,':').split(':');
    if (parts.length > 3 || parts.some((p,i) => !/^\d+(?:\.\d+)?$/.test(p) || (i && +p >= 60))) return NaN;
    return parts.reduce((t,p) => t*60 + Number(p),0);
  }
  function timeField(seconds) {
    const ms = Math.round(seconds*1000);
    return Math.floor(ms/60000) + ':' + (ms%60000/1000).toFixed(3).padStart(6,'0');
  }
  function range() {
    const start = parseTime($('start').value), end = parseTime($('end').value);
    if (!source || !(start >= 0 && end <= source.duration + .001 && end - start >= .01)) throw Error('请检查起止时间，可输入秒数或 1:23.5，片段须在影片范围内且至少 0.01 秒。');
    return {start,end};
  }
  function updateTime() {
    $('start').value = timeField(edits.start);
    $('end').value = timeField(edits.end);
    $('length').textContent = '共 ' + (edits.end-edits.start).toFixed(2) + ' 秒';
  }
  for (const [id,input] of [['setStart','start'],['setEnd','end']]) {
    $(id).onclick = () => {
      const t = Math.min(player.currentTime,source.duration);
      const changes = {[input]:t};
      if (input === 'start' && t >= edits.end) changes.end = source.duration;
      if (input === 'end' && t <= edits.start) changes.start = 0;
      edit(changes);
      updateTime();
    };
    $(input).onchange = () => {
      const t = parseTime($(input).value);
      if (!(source && t >= 0 && t <= source.duration + .001)) return ui.fail('请输入视频范围内的时间，例如 1:23.5。');
      if (t !== edits[input]) edit({[input]:t});
      $(input).value = timeField(t);
      $('length').textContent = edits.end > edits.start ? '共 ' + (edits.end-edits.start).toFixed(2) + ' 秒' : '终点须晚于起点';
      player.pause();
      player.currentTime = t;
    };
    $(input).onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $(input).blur(); };
  }
  document.addEventListener('keydown',e => {
    if (ui.page !== 'clip' || !source || pending || e.isComposing || e.target.closest('input,textarea,select,dialog')) return;
    const key = e.key.toLowerCase();
    const id = e.ctrlKey || e.metaKey ? key === 'z' && !e.shiftKey && 'undo' : !e.altKey && ({i:'setStart',o:'setEnd'})[key];
    if (id) { e.preventDefault(); $(id).click(); }
  });
  action('preview',async () => {
    const {start,end} = range();
    player.currentTime = start;
    previewEnd = end;
    await player.play();
    previewTick();
  });
  function placeMarks() {
    if (!source || marks.hidden) return;
    const scale = Math.min(player.clientWidth / source.width,player.clientHeight / source.height);
    const width = scale * source.width, height = scale * source.height;
    Object.assign(marks.style,{left:(player.clientWidth-width)/2+'px',top:(player.clientHeight-height)/2+'px',
      width:width+'px',height:height+'px'});
  }
  new ResizeObserver(placeMarks).observe($('clipStage'));
  player.onloadedmetadata = placeMarks;
  function drawBox(box, label, subtitle) {
    const span = el('span',null,subtitle ? 'subtitle' : '');
    span.append(el('b',label));
    Object.assign(span.style,{left:box.x*100/source.width+'%',top:box.y*100/source.height+'%',
      width:box.width*100/source.width+'%',height:box.height*100/source.height+'%'});
    marks.append(span);
  }
  let drawing = '';
  function draw() {
    marks.replaceChildren();
    const subtitles = edits.subtitleMode !== 'keep';
    $('subtitle').value = edits.subtitleMode;
    $('eraseMarks').checked = edits.erase;
    marks.classList.toggle('selecting',!!drawing);
    $('drawMode').setAttribute('aria-pressed',drawing === 'watermark');
    $('drawSubtitle').setAttribute('aria-pressed',drawing === 'subtitle');
    $('drawMode').textContent = drawing === 'watermark' ? '✓ 完成框选' : '框选水印';
    edits.watermarks.forEach((b,index) => drawBox(b,index+1,false));
    if (subtitles && edits.subtitle) drawBox(edits.subtitle,'字幕',true);
    if (draft) drawBox(draft,'',drawing === 'subtitle');
    $('markCount').textContent = edits.watermarks.length ? '水印 ' + edits.watermarks.length + ' 处' : '';
    $('undo').disabled = !history.length;
    $('clearMarks').disabled = !edits.watermarks.length;
    $('markHint').textContent = drawing === 'watermark' ? '可连续框选多个水印，单击已有水印框删除。' :
      drawing === 'subtitle' || subtitles && !edits.subtitle ? '在画面上拖动框选字幕。' : '';
  }
  function edit(changes) {
    history.push(edits);
    edits = {...edits,...changes};
    draw();
  }
  function selectMode(mode) {
    player.pause();
    drawing = drawing === mode ? '' : mode;
    draw();
  }
  $('drawMode').onclick = () => selectMode('watermark');
  $('drawSubtitle').onclick = () => selectMode('subtitle');
  $('subtitle').onchange = e => {
    const subtitleMode = e.target.value;
    drawing = subtitleMode !== 'keep' && !edits.subtitle ? 'subtitle' : '';
    edit({subtitleMode});
  };
  $('eraseMarks').onchange = e => edit({erase:e.target.checked});
  $('undo').onclick = () => {
    if (history.length) edits = history.pop();
    updateTime();
    draw();
  };
  $('clearMarks').onclick = () => edit({watermarks:[],erase:false});
  action('detectMarks',async () => {
    const current = source;
    notice('正在找水印…');
    const result = await invoke('clip.detect',{source});
    if (source !== current) return;
    const watermarks = [...edits.watermarks];
    for (const a of result.watermarks) {
      if (!watermarks.some(b => a.x < b.x+b.width && b.x < a.x+a.width && a.y < b.y+b.height && b.y < a.y+a.height)) watermarks.push(a);
    }
    const added = watermarks.length - edits.watermarks.length;
    if (added) edit({watermarks,erase:true});
    notice(added ? '找到 ' + added + ' 处水印。' : '没找到新的固定水印。可以用「框选水印」自己框一下。');
  });
  function pixel(e) {
    const r = marks.getBoundingClientRect();
    return {x: Math.round(Math.min(1, Math.max(0,(e.clientX-r.left)/r.width))*source.width),
      y: Math.round(Math.min(1, Math.max(0,(e.clientY-r.top)/r.height))*source.height)};
  }
  marks.onpointerdown = e => {
    if (!source || pending || !drawing || e.button !== 0 || origin) return;
    player.pause();
    marks.setPointerCapture(e.pointerId);
    origin = pixel(e);
  };
  marks.onpointermove = e => {
    if (!origin) return;
    const point = pixel(e);
    draft = {x:Math.min(point.x,origin.x),y:Math.min(point.y,origin.y),
      width:Math.abs(point.x-origin.x),height:Math.abs(point.y-origin.y)};
    draw();
  };
  marks.onpointercancel = () => { origin = draft = null; draw(); };
  marks.onpointerup = e => {
    if (!origin) return;
    marks.onpointermove(e);
    const box = draft;
    origin = draft = null;
    if (drawing === 'watermark' && box.width < 3 && box.height < 3) {
      const remaining = edits.watermarks.filter(b => !(b.x <= box.x && b.y <= box.y && b.x+b.width >= box.x && b.y+b.height >= box.y));
      if (remaining.length !== edits.watermarks.length) return edit({watermarks:remaining,erase:remaining.length > 0 && edits.erase});
    }
    if (box.width < 3 || box.height < 3) { draw(); return ui.fail('选区太小，请拖动框选。'); }
    if (drawing === 'subtitle') {
      drawing = '';
      edit({subtitle:box,subtitleMode:edits.subtitleMode === 'keep' ? 'erase' : edits.subtitleMode});
    } else edit({watermarks:[...edits.watermarks,box],erase:true});
  };
  function loadState() {
    $('clipPick').disabled = $('clipLoad').disabled = $('clipLink').disabled = pending;
    $('clipLoad').textContent = pending ? '正在载入…' : '载入';
    $('clipControls').disabled = $('seek').disabled = $('play').disabled = pending || !source;
    $('clipPrompt').hidden = !!source;
    player.hidden = marks.hidden = !source;
  }
  async function loadClip(args) {
    if (pending) return;
    if (args && !args.url && !args.path) throw Error('请粘贴视频链接。');
    player.pause();
    pending = true;
    loadState();
    notice('');
    try {
      const next = args ? await invoke('clip.inspect',args) : await invoke('clip.pick');
      if (!next || next.cancelled) return;
      if (!next.url || !(next.duration > 0 && next.width > 0 && next.height > 0)) throw Error('视频信息不完整，请换一个来源。');
      source = next;
      player.src = source.url;
      if (!args?.url) $('clipLink').value = '';
      $('clipTitle').hidden = false;
      $('clipTitle').textContent = (source.title || '视频预览') + ' · ' + source.width + ' × ' + source.height;
      seek.max = source.duration;
      seek.value = 0;
      drawing = '';
      edits = {start:0,end:source.duration,watermarks:[],erase:false,subtitleMode:'keep',subtitle:null};
      updateTime();
      history = [];
      origin = draft = null;
      draw();
      showClock();
    } catch (err) { throw Error((source ? '载入失败，仍显示上一个视频。' : '') + message(err)); }
    finally { pending = false; loadState(); placeMarks(); }
  }
  $('clipLoad').onclick = () => run(null,() => loadClip({url:$('clipLink').value.trim()}));
  $('clipPick').onclick = () => run(null,() => loadClip());
  $('clipLink').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('clipLoad').click(); };
  ui.drop('clip',files => loadClip({path:ui.paths(files)[0]}));
  action('toClip',() => ui.navigate('clip',{url:inspected.url}),downloadControls);
  ui.enter.clip = async ({url} = {}) => {
    if (!url || pending) return;
    if (source && !await ui.ask('载入另一个视频？','当前起止点和选区将被替换。','载入')) return;
    $('clipLink').value = url;
    await loadClip({url});
  };
  action('clipExport',async () => {
    if (edits.subtitleMode !== 'keep' && !edits.subtitle) throw Error('请先在画面上框选字幕区域。');
    await startJob('clip.export',{source,...range(),subtitleMode:edits.subtitleMode,subtitle:edits.subtitle,
      watermarks:edits.erase ? edits.watermarks : [],audio:$('clipAudio').checked,format:$('clipFormat').value});
  });
})();
