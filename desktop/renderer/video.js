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
      if (!list.children.length && type !== 'clip') list.append(ui.empty('还没有' + (type ? '下载' : '任务') + '记录'));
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
    for (const id of ['downloadDir','clipDir']) $(id).textContent = ui.state.settings?.[id] || '系统下载目录';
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
    notice('已开始处理，可在任务记录中查看进度。');
    await ui.refreshJobs();
  }
  const downloadLink = $('downloadLink'), quality = $('quality');
  let inspected, generation = 0, resolving = false;
  function downloadControls() {
    const audio = $('audioOnly').checked;
    $('removeMark').disabled = audio;
    quality.disabled = audio || !inspected;
    $('downloadStart').disabled = $('toClip').disabled = !inspected;
    $('inspect').disabled = resolving;
    $('inspect').textContent = resolving ? '解析中…' : '解析链接';
  }
  downloadLink.oninput = () => {
    generation++;
    inspected = null;
    resolving = false;
    $('mediaInfo').hidden = true;
    quality.replaceChildren(new Option('请先解析链接',''));
    downloadControls();
  };
  $('audioOnly').onchange = downloadControls;
  downloadLink.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('inspect').click(); };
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
      $('mediaDuration').textContent = info.duration ? time(info.duration) : '时长未知';
      $('cover').hidden = !info.thumbnail;
      $('cover').onerror = () => { $('cover').hidden = true; };
      if (info.thumbnail) $('cover').src = info.thumbnail;
      $('mediaInfo').hidden = false;
      quality.replaceChildren(...info.formats.map(f => new Option(f.label,f.formatId || f.id)));
      if (!quality.options.length) quality.add(new Option('最佳画质','best'));
      inspected = info;
    } catch (err) { if (ticket === generation) ui.fail(err); }
    finally { if (ticket === generation) { resolving = false; downloadControls(); } }
  };
  action('downloadStart',() => startJob('download.start',{
    url:inspected.url,formatId:quality.value,audioOnly:$('audioOnly').checked,
    removeWatermark:!$('audioOnly').checked && $('removeMark').checked
  }),downloadControls);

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
  function range() {
    const start = $('start').valueAsNumber, end = $('end').valueAsNumber;
    if (!source || !(start >= 0 && end <= source.duration + .001 && end - start >= .01)) throw Error('请检查起止时间，片段须在影片范围内且至少 0.01 秒。');
    return {start,end};
  }
  for (const [id,input] of [['setStart','start'],['setEnd','end']]) {
    $(id).onclick = () => { $(input).value = player.currentTime.toFixed(3); };
    $(input).onchange = () => {
      const t = $(input).valueAsNumber;
      if (source && t >= 0 && t <= source.duration) {
        player.pause();
        player.currentTime = t;
      }
    };
  }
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
  function draw() {
    marks.replaceChildren();
    const subtitles = edits.subtitleMode !== 'keep';
    $('subtitle').value = edits.subtitleMode;
    $('drawMode').options[1].disabled = !subtitles;
    if (!subtitles) $('drawMode').value = 'watermark';
    edits.watermarks.forEach((b,index) => drawBox(b,index+1,false));
    if (subtitles && edits.subtitle) drawBox(edits.subtitle,'字幕',true);
    if (draft) drawBox(draft,'', $('drawMode').value === 'subtitle');
    $('markCount').textContent = '水印 ' + edits.watermarks.length + ' 处' + (subtitles ? (edits.subtitle ? ' · 字幕已框选' : ' · 请框选字幕') : '');
    $('undo').disabled = !history.length;
    $('clearMarks').disabled = !edits.watermarks.length && !edits.subtitle;
    $('markHint').textContent = $('drawMode').value === 'watermark' ? '拖动框选多个水印。预览播放原片，抹除效果在导出后生效。' :
      edits.subtitleMode === 'crop' ? '框选字幕，导出时将从靠近的上沿或下沿裁掉整条画面。' : '框选要抹除的字幕区域，再次框选可替换。';
  }
  function edit(changes) {
    history.push(edits);
    edits = {...edits,...changes};
    draw();
  }
  $('drawMode').onchange = draw;
  $('subtitle').onchange = e => {
    const subtitleMode = e.target.value;
    $('drawMode').value = subtitleMode === 'keep' ? 'watermark' : 'subtitle';
    edit({subtitleMode,subtitle:subtitleMode === 'keep' ? null : edits.subtitle});
  };
  $('undo').onclick = () => { if (history.length) edits = history.pop(); draw(); };
  $('clearMarks').onclick = () => edit({watermarks:[],subtitle:null});
  function pixel(e) {
    const r = marks.getBoundingClientRect();
    return {x: Math.round(Math.min(1, Math.max(0,(e.clientX-r.left)/r.width))*source.width),
      y: Math.round(Math.min(1, Math.max(0,(e.clientY-r.top)/r.height))*source.height)};
  }
  marks.onpointerdown = e => {
    if (!source || pending || e.button !== 0 || origin) return;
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
    if (box.width < 3 || box.height < 3) { draw(); return ui.fail('选区太小，请拖动框选。'); }
    if ($('drawMode').value === 'subtitle') edit({subtitle:box});
    else edit({watermarks:[...edits.watermarks,box]});
  };
  function loadState() {
    $('clipPick').disabled = $('clipLoad').disabled = $('clipLink').disabled = pending;
    $('clipLoad').textContent = pending ? '正在载入…' : '载入链接';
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
      $('start').value = 0;
      $('end').value = source.duration.toFixed(3);
      $('start').max = $('end').max = seek.max = source.duration;
      seek.value = 0;
      edits = {watermarks:[],subtitleMode:'keep',subtitle:null};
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
  action('toClip',async () => {
    if (pending || !ui.navigate('clip')) return;
    $('clipLink').value = inspected.url;
    await loadClip({url:inspected.url});
  },downloadControls);
  action('clipExport',async () => {
    if (edits.subtitleMode !== 'keep' && !edits.subtitle) throw Error('请先在画面上框选字幕区域。');
    await startJob('clip.export',{source,...range(),...edits});
  });
})();
