'use strict';
(() => {
  const ui = window.ui;
  const { $, el, invoke, notice, message, run, action, ask } = ui;
  if (ui.capture) return;
  const fps = 30;
  let mode = 'screen', sources = [], selected = null, region = null, sourceVersion = 0;
  let phase = 'idle', current = null, loading = false;
  const status = (value, error = false) => {
    $('recordStatus').textContent = value;
    $('recordStatus').classList.toggle('error',error);
  };
  function update() {
    const idle = phase === 'idle', preview = ['preview','saving'].includes(phase);
    $('recordSetup').disabled = !idle;
    $('recordSetup').hidden = !idle;
    $('recordPreview').hidden = !preview;
    $('recoveries').inert = !idle;
    $('record').classList.toggle('busy',!idle);
    $('record').classList.toggle('preview',preview);
    $('openRecordings').hidden = !idle;
    $('elapsed').hidden = phase !== 'recording';
    $('recordName').disabled = phase !== 'preview';
    $('saveRecording').disabled = $('discardRecording').disabled = $('anotherRecording').disabled = phase !== 'preview';
    $('startRecording').hidden = !idle;
    $('startRecording').disabled = loading || !selected || (mode === 'region' && !region);
    $('stopRecording').hidden = phase !== 'recording';
    $('elapsed').classList.toggle('live',phase === 'recording');
    $('refreshSources').disabled = loading;
    $('regionInfo').textContent = mode === 'region' && region ?
      region.bounds.width + ' × ' + region.bounds.height + ' 像素' : '';
    $('setRegion').disabled = loading || !sources.some(s => s.type === 'screen' || s.id.startsWith('screen:'));
    for (const b of $('recordMode').children) {
      const active = b.value === (mode === 'window' ? 'window' : 'screen');
      const name = b.value === 'screen' ? '屏幕' : '窗口';
      b.textContent = (active && selected ? selected.name : name) + ' ▾';
      b.title = active && selected ? selected.name : name;
      b.setAttribute('aria-pressed',String(active));
      b.setAttribute('aria-expanded',String(active && !$('sources').hidden));
    }
    for (const b of $('sources').querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.id === selected?.id));
  }
  function transition(next, text, error) {
    if (phase === 'recording' || next === 'idle') notice('');
    const wasPreview = !$('recordPreview').hidden;
    phase = next;
    status(text,error);
    update();
    const preview = !$('recordPreview').hidden;
    if (wasPreview !== preview) {
      $('toolHeader').hidden = preview;
      run(null,() => invoke('app.recordPreview',{preview}));
    }
    if (next === 'recording') $('stopRecording').focus();
    if (next === 'preview') $('recordName').focus({preventScroll:true});
  }
  function guard() {
    if (phase === 'idle') return true;
    status(phase === 'preview' ? '请先保存录制，或点“保留暂存，录下一段”保留暂存。' : '录屏尚未结束，请先完成录制和保存。',true);
    return false;
  }
  window.addEventListener('beforeunload',event => {
    if (!guard()) { event.preventDefault(); event.returnValue = false; }
  });
  function renderSources() {
    const list = sources.filter(s => (s.type || s.id.split(':')[0]) === (mode === 'window' ? 'window' : 'screen'));
    if (mode === 'region' && region) selected = list.find(s => String(s.displayId) === String(region.displayId));
    else selected = list.find(s => s.id === selected?.id) || list[0];
    $('sources').replaceChildren();
    if (!list.length) $('sources').append(ui.empty('没有可用来源，请检查屏幕录制权限后刷新。'));
    for (const source of list) {
      const b = el('button',source.name);
      b.dataset.id = source.id;
      b.title = source.name;
      b.onclick = () => {
        if (mode === 'region' && region && String(source.displayId) !== String(region.displayId)) region = null;
        selected = source;
        $('sources').hidden = true;
        status(mode === 'window' ? '将录制所选窗口。' : '将录制所选整个屏幕。');
        update();
      };
      $('sources').append(b);
    }
    if (phase === 'idle') status(!list.length ? '无法获取录制来源' :
      mode === 'window' ? '请选择要录制的窗口。' :
      mode === 'region' && region ? (selected ? '已选区域，点击开始录制。' : '原屏幕不可用，请重新框选。') :
      '请选择区域或使用整个屏幕。',!list.length || !selected);
    update();
  }
  async function refresh() {
    const ticket = ++sourceVersion;
    loading = true;
    status('正在读取来源…');
    update();
    try {
      const rows = await invoke('record.sources');
      if (ticket === sourceVersion) { sources = rows.map(({id,name,type,displayId}) => ({id,name,type,displayId})); renderSources(); }
    } catch (err) {
      if (ticket !== sourceVersion) return;
      sources = [];
      renderSources();
      status(message(err),true);
    } finally {
      if (ticket === sourceVersion) { loading = false; update(); }
    }
  }
  let listVersion = 0;
  const titles = new Map();
  async function recoveries() {
    const ticket = ++listVersion;
    const records = await invoke('record.list');
    if (ticket !== listVersion || phase !== 'idle') return;
    const list = $('recoveries');
    list.replaceChildren(el('h3','未保存的录屏'));
    for (const r of records.filter(r => !r.active && !r.saving && r.size > 0)) {
      const row = el('div',null,'line');
      const title = titles.get(r.recordingId) || r.name || ('录屏 ' + r.recordingId.slice(0,8));
      row.append(el('span',title,'grow'),el('small',Math.ceil(r.size/1024) + ' KB'),
        ui.btn('预览与保存',async () => {
          if (phase !== 'idle') return;
          transition('recovering','正在读取录屏…');
          try {
            const result = await invoke('record.preview',{recordingId:r.recordingId});
            current = {id:r.recordingId,url:result.url};
            $('recordName').value = title;
            $('elapsed').textContent = '暂存';
            transition('preview',result.incomplete ? '此段可能不完整，请检查后保存。' : '已找回，保存前可修改名称。',result.incomplete);
            previewMedia();
          } catch (err) { transition('idle','读取暂存失败 · ' + message(err),true); }
        }));
      list.append(row);
    }
    list.hidden = list.children.length === 1;
  }
  ui.enter.record = () => {
    if (phase === 'idle') return Promise.all([refresh(),recoveries()]);
  };
  ui.leave.record = () => {
    $('recording').pause();
    $('sources').hidden = true;
    if (phase !== 'idle') return;
    sourceVersion++;
    sources = [];
    $('sources').replaceChildren();
  };
  $('recordMode').onclick = e => {
    const button = e.target.closest('button');
    if (!button || phase !== 'idle') return;
    const close = button.getAttribute('aria-expanded') === 'true';
    $('sources').hidden = close;
    if (!close) {
      if (mode !== button.value) region = null;
      mode = button.value;
      renderSources();
    }
    update();
  };
  document.addEventListener('pointerdown',e => {
    if (!$('sources').hidden && !e.target.closest('#sourceChooser')) {
      $('sources').hidden = true;
      update();
    }
  });
  document.addEventListener('keydown',e => {
    if (e.key === 'Escape' && !$('sources').hidden) {
      e.preventDefault();
      e.stopPropagation();
      $('sources').hidden = true;
      update();
    }
  },true);
  $('fullScreen').onclick = () => {
    mode = 'screen';
    region = null;
    renderSources();
    if (selected) status('将录制所选整个屏幕。');
  };
  action('openRecordings',() => invoke('download.openFolder',{kind:'record'}));
  action('refreshSources',refresh,update);
  action('setRegion',() => invoke('capture.begin',{mode:'region',displayId: mode === 'window' ? undefined : selected?.displayId}));
  ui.events['capture-region'] = async e => {
    if (phase !== 'idle') return;
    const {bounds:b,screenWidth:w,screenHeight:h} = e;
    if (!b || !(w > 0 && h > 0 && b.x >= 0 && b.y >= 0 && b.width >= 2 && b.height >= 2 &&
      b.x + b.width <= w && b.y + b.height <= h)) throw Error('录制范围无效，请重新框选。');
    mode = 'region';
    region = e;
    if (ui.page === 'record') await refresh();
    else ui.navigate('record');
  };

  function release(session) {
    if (session.released) return;
    session.released = true;
    clearInterval(session.paintTimer);
    clearInterval(session.clock);
    if (session.video) { session.video.pause(); session.video.srcObject = null; }
    for (const track of session.tracks) track.stop();
    session.audio?.close().catch(() => {});
    session.tracks.clear();
    session.video = session.audio = session.recorder = null;
  }
  function own(session,stream) {
    for (const track of stream.getTracks()) session.tracks.add(track);
    return stream;
  }
  function requireTrack(stream,kind,error) {
    const track = stream.getTracks().find(t => t.kind === kind && t.readyState === 'live');
    if (!track) throw Error(error);
    return track;
  }
  function timeout(promise,ms,text) {
    let timer;
    return Promise.race([promise,new Promise((_,reject) => {
      timer = setTimeout(() => reject(Error(text)),ms);
    })]).finally(() => clearTimeout(timer));
  }
  async function videoTrack(session, stream, area) {
    const track = requireTrack(stream,'video','没有可用画面，请重新选择录制来源。');
    const video = session.video = el('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([track]);
    await timeout(video.play(),8000,'未收到屏幕画面，请检查录屏权限或更换窗口。');
    const {videoWidth:w,videoHeight:h} = video;
    if (!w || !h) throw Error('录制画面为空，请刷新来源。');
    if (!area) return track;
    const {bounds:b,screenWidth:sw,screenHeight:sh} = area;
    if (Math.abs(w / h - sw / sh) > 0.02) throw Error('屏幕比例已改变，请重新框选。');
    // Map both edges from native screenshot pixels into this actual stream.
    const x = Math.round(b.x * w / sw), y = Math.round(b.y * h / sh);
    const width = Math.round((b.x + b.width) * w / sw) - x;
    const height = Math.round((b.y + b.height) * h / sh) - y;
    if (width < 2 || height < 2) throw Error('选区过小，请重新框选。');
    const canvas = el('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d',{alpha:false});
    if (!ctx) throw Error('无法创建画布，请缩小录制区域。');
    const paint = () => {
      if (video.videoWidth !== w || video.videoHeight !== h) {
        stop(session,'画面尺寸发生变化，已停止录制，请重新框选。');
      } else if (video.readyState >= 2) ctx.drawImage(video,x,y,width,height,0,0,width,height);
    };
    const cropped = own(session,canvas.captureStream(fps));
    paint();
    session.paintTimer = setInterval(paint,1000/fps);
    return requireTrack(cropped,'video','无法获取裁切画面，请重试。');
  }
  async function audioTrack(session,tracks) {
    if (tracks.length <= 1) return tracks[0];
    const context = session.audio = new AudioContext({sampleRate:48000});
    const destination = context.createMediaStreamDestination();
    own(session,destination.stream);
    // Mix only into the recording, never back into the speakers.
    for (const track of tracks) {
      const gain = context.createGain();
      gain.gain.value = 1 / tracks.length;
      context.createMediaStreamSource(new MediaStream([track])).connect(gain).connect(destination);
    }
    await timeout(context.resume(),5000,'无法启动混音，请检查声音设备。');
    return requireTrack(destination.stream,'audio','未能获取混合声音。');
  }
  async function inputs(session) {
    const systemAudio = $('systemAudio').checked, mic = $('microphone').checked;
    const area = mode === 'region' ? region : null;
    const options = {video:{ frameRate:{ideal:fps,max:fps} },audio:systemAudio};
    session.device = '屏幕录制';
    if (!navigator.mediaDevices?.getDisplayMedia) throw Error('当前环境不支持屏幕录制。');
    await invoke('record.prepare',{sourceId:selected.id,systemAudio});
    const display = own(session,await navigator.mediaDevices.getDisplayMedia(options));
    const screen = requireTrack(display,'video','未收到画面，请刷新来源后重试。');
    const sounds = [];
    if (systemAudio) sounds.push(requireTrack(display,'audio','没有收到系统声音。请检查系统权限，或关闭“系统声音”重试。'));
    if (mic) {
      session.device = '麦克风';
      const input = own(session,await navigator.mediaDevices.getUserMedia({audio:true,video:false}));
      sounds.push(requireTrack(input,'audio','麦克风不可用，请检查设备或关闭麦克风。'));
    }
    session.device = '屏幕录制';
    const video = await videoTrack(session,display,area), audio = await audioTrack(session,sounds);
    const tracks = [screen,...sounds];
    for (const t of tracks) {
      if (t.readyState !== 'live') throw Error('录制来源已断开，请重新选择。');
      t.addEventListener('ended',() => stop(session,'录制来源已断开，已停止录制。'),{once:true});
    }
    return new MediaStream(audio ? [video,audio] : [video]);
  }
  // Serialize conversion as well as IPC. A slow or full disk must not turn this
  // into a memory-backed recording, or permit later chunks to skip a failed one.
  function append(s,blob) {
    if (!blob.size || s.writeError) return;
    s.pending += blob.size;
    if (s.pending > 64 * 1024 * 1024) {
      stop(s,'写盘速度过慢，已停止录制。');
    }
    s.tail = s.tail.then(async () => {
      if (s.writeError) return;
      const buffer = await blob.arrayBuffer();
      await invoke('record.append',{recordingId:s.id,buffer});
      s.written += buffer.byteLength;
    }).catch(err => {
      s.writeError = message(err);
      stop(s,'临时文件写入失败 · ' + s.writeError);
    }).finally(() => { s.pending -= blob.size; });
  }
  function stop(session,reason) {
    if (session !== current || session.released) return;
    if (reason) session.problem = reason;
    if (phase !== 'recording') return;
    transition('stopping','正在写入最后一段…');
    if (session.recorder.state !== 'inactive') session.recorder.stop();
  }
  function time(ms) {
    const seconds = Math.floor(ms/1000);
    return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n => String(n).padStart(2,'0')).join(':');
  }
  function nameNow() {
    const d = new Date();
    return '录屏 ' + [d.getFullYear(), d.getMonth()+1, d.getDate()].map(n => String(n).padStart(2,'0')).join('-') + ' ' +
      d.toTimeString().slice(0,8).replaceAll(':','-');
  }
  async function start() {
    if (phase !== 'idle' || !selected || loading) return;
    notice('');
    const s = current = {tracks:new Set(),tail:Promise.resolve(),pending:0,written:0,quick:$('quick').checked};
    $('elapsed').textContent = '00:00:00';
    $('recordName').value = nameNow();
    transition('starting','正在连接录制来源…');
    try {
      const stream = await inputs(s);
      const codec = ['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(type => MediaRecorder.isTypeSupported(type));
      if (!codec) throw Error('当前系统没有可用的录制编码器。');
      const recorder = s.recorder = new MediaRecorder(stream,{mimeType:codec,videoBitsPerSecond:8000000});
      const {recordingId} = await invoke('record.begin',{name:$('recordName').value,mimeType:recorder.mimeType});
      s.id = recordingId;
      if (s.problem || !stream.active) throw Error(s.problem || '录制来源已关闭。');
      recorder.ondataavailable = e => append(s,e.data);
      recorder.onerror = e => stop(s,'录制异常 · ' + message(e.error));
      recorder.onstop = () => run(null,() => stopped(s));
      recorder.start(1000);
      const startTime = performance.now();
      s.clock = setInterval(() => { $('elapsed').textContent = time(performance.now()-startTime); },250);
      transition('recording','正在录制 · ' + selected.name);
    } catch (err) {
      release(s);
      const detail = err.name === 'NotAllowedError' ? s.device + '未获允许。请检查系统权限，或重新选择来源。' :
        err.name === 'NotFoundError' ? '未找到' + s.device + '设备，请检查来源。' :
        ['NotReadableError','AbortError'].includes(err.name) ? '无法读取' + s.device + '，请检查权限和设备后重新选择来源。' : message(err);
      if (s.id) return dispose(detail);
      current = null;
      transition('idle',detail,true);
    }
  }
  function clearPreview() {
    $('recording').onerror = null;
    $('recording').pause();
    $('recording').removeAttribute('src');
    $('recording').load();
  }
  async function dispose(reason = '') {
    if (!current) return;
    transition('disposing','正在清理暂存…');
    clearPreview();
    try {
      await invoke('record.discard',{recordingId:current.id});
      titles.delete(current.id);
      current = null;
      transition('idle',reason || '已放弃本次录制',!!reason);
      run(null,recoveries);
    } catch (err) {
      transition('preview','未能清理录屏 · ' + message(err),true);
      previewMedia();
    }
  }
  function previewMedia() {
    if (!current.url) return;
    $('recording').onerror = () => {
      if (phase === 'preview') status('暂存片无法播放，可尝试保存并转换。',true);
    };
    $('recording').src = current.url;
  }
  async function stopped(s) {
    if (current !== s || s.released) return;
    release(s);
    transition('stopping','正在检查录制文件…');
    await s.tail;
    if (!s.written) return dispose(s.writeError || '未录到有效数据，请检查权限或重新录制。');
    try {
      const result = await invoke('record.preview',{recordingId:s.id});
      s.url = result.url;
      if (result.incomplete || s.writeError) s.problem = '录制可能不完整，请检查后保存。' + (s.writeError || '');
    } catch (err) { s.problem = '读取预览失败，可尝试保存 · ' + message(err); }
    if (s.quick && !s.problem) return save(true);
    transition('preview',s.problem || '录制完成，请预览并命名。',!!s.problem);
    previewMedia();
  }
  async function save(quick) {
    if (!current || !['preview','stopping'].includes(phase)) return;
    const name = $('recordName').value.trim();
    if (!name && !quick) { $('recordName').focus(); return status('请先填写录屏名称。',true); }
    transition('saving','正在转换并保存，请勿退出…');
    clearPreview();
    try {
      const result = await invoke('record.finish',{recordingId:current.id,name,quick});
      if (result.cancelled || !result.saved) {
        transition('preview',result.cancelled ? '已取消保存，录制仍保留。' : '保存未完成，请重试。',!result.cancelled);
        return previewMedia();
      }
      titles.delete(current.id);
      current = null;
      transition('idle',(result.incomplete ? '已保存可恢复的部分 · ' : '已保存到中转站 · ') + (result.name || name),!!result.incomplete);
      run(null,recoveries);
      run(null,ui.refreshRelay);
    } catch (err) {
      const reason = message(err);
      transition('preview',reason.startsWith('保存失败') ? reason : '保存失败，录制仍保留 · ' + reason,true);
      previewMedia();
    }
  }
  $('startRecording').onclick = start;
  $('stopRecording').onclick = () => stop(current);
  $('saveRecording').onclick = () => save(false);
  $('anotherRecording').onclick = () => {
    if (phase !== 'preview') return;
    titles.set(current.id,$('recordName').value.trim());
    clearPreview();
    current = null;
    $('elapsed').textContent = '00:00:00';
    transition('idle','已保留暂存，下一次录制会生成新片段。');
    run(null,recoveries);
  };
  action('discardRecording',async () => {
    if (await ask('放弃本次录制？','未保存的片段将从录屏预览中移走。','放弃录制')) await dispose();
  },update);
  update();
})();
