'use strict';
(() => {
  const ui = window.ui;
  const { $, capture, invoke, notice, message, run, action, ask, el } = ui;
  if (capture) return;
  let files = [], visible = [], revision = 0, anchor, working = false;
  const selected = new Set();
  // Avoid opening a decoder for every video in the collection at startup.
  const thumbs = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const node = entry.target;
      if (!entry.isIntersecting || !node.isConnected) continue;
      node.src = node.dataset.src;
      thumbs.unobserve(node);
    }
  },{root:document.querySelector('main'),rootMargin:'160px'});
  const selection = () => visible.filter(file => selected.has(file.id));
  const ids = () => selection().map(file => file.id);
  const size = bytes => bytes < 1024 ? bytes + ' B' : bytes < 1048576 ?
    Math.ceil(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
  function controls() {
    const n = selected.size;
    $('count').textContent = n ? '已选 ' + n + ' 项' : '全选';
    $('selectAll').indeterminate = n > 0 && n < visible.length;
    $('selectAll').checked = n > 0 && n === visible.length;
    $('selectAll').disabled = !visible.length;
    for (const id of ['open','copy','export','sendEagle','trash']) $(id).disabled = working || !n || (id === 'open' && n !== 1);
    $('import').disabled = working;
    for (const tile of $('gallery').querySelectorAll('.tile')) tile.setAttribute('aria-pressed',String(selected.has(tile.dataset.id)));
  }
  function setAll(all) {
    selected.clear();
    if (all) for (const file of visible) selected.add(file.id);
    controls();
  }
  function draw() {
    const filter = $('filter').value.trim().toLowerCase(), kind = $('kind').value;
    visible = files.filter(f => f.name.toLowerCase().includes(filter) &&
      (!kind || kind === (['image','video'].includes(f.kind) ? f.kind : 'file')));
    const valid = new Set(visible.map(f => f.id));
    for (const id of selected) if (!valid.has(id)) selected.delete(id);
    if (!valid.has(anchor)) anchor = null;
    thumbs.disconnect();
    $('gallery').replaceChildren();
    if (ui.page !== 'relay') return;
    for (const [index,file] of visible.entries()) {
      const tile = el('button',null,'tile');
      tile.dataset.id = file.id;
      tile.title = file.name;
      tile.draggable = true;
      const preview = el('div',null,'thumb');
      if (['image','video'].includes(file.kind)) {
        const media = el(file.kind === 'image' ? 'img' : 'video');
        media.onerror = () => preview.replaceChildren(ui.icon('file'));
        media.draggable = false;
        if (file.kind === 'image') { media.alt = ''; media.loading = 'lazy'; }
        else { media.muted = true; media.preload = 'metadata'; }
        media.dataset.src = file.url;
        thumbs.observe(media);
        preview.append(media);
      } else preview.append(ui.icon('file'));
      tile.append(preview,el('span',file.name),el('small',size(file.size) + ' · ' + new Date(file.createdAt).toLocaleDateString()));
      tile.onclick = e => {
        if (e.shiftKey && anchor) {
          const start = visible.findIndex(f => f.id === anchor);
          for (const f of visible.slice(Math.min(start,index),Math.max(start,index)+1)) selected.add(f.id);
        } else {
          if (selected.has(file.id)) selected.delete(file.id);
          else selected.add(file.id);
          anchor = file.id;
        }
        controls();
      };
      tile.ondblclick = () => run(null, () => invoke('relay.open',{id:file.id}));
      tile.ondragstart = e => {
        e.preventDefault();
        run(null, () => invoke('relay.drag',{id:file.id}));
      };
      $('gallery').append(tile);
    }
    if (!visible.length) $('gallery').append(ui.empty(files.length ? '没有匹配的素材' : '把图片、视频或文件拖到这里，或点击“导入文件”'));
    $('relayHint').textContent = files.length ? '显示 ' + visible.length + ' / ' + files.length + ' 项　单击多选，双击打开，拖到其他应用即可使用' : '中转站保存副本，原文件仍在原处。';
    controls();
  }
  function replace(items) {
    if (!Array.isArray(items)) return;
    revision++;
    files = items;
    $('heroInfo').textContent = files.length ? '已收好 ' + files.length + ' 份素材' : '集中管理截图、录屏和文件';
    draw();
  }
  ui.refreshRelay = async () => {
    const ticket = ++revision, items = await invoke('relay.list');
    if (ticket === revision) replace(items);
  };
  ui.events['relay-updated'] = ui.refreshRelay;
  ui.enter.relay = ui.refreshRelay;
  ui.leave.relay = () => { thumbs.disconnect(); $('gallery').replaceChildren(); };
  window.addEventListener('focus', () => { if (ui.page === 'relay' && !working) run(null,ui.refreshRelay); });
  $('filter').oninput = $('kind').onchange = draw;
  $('selectAll').onchange = e => setAll(e.target.checked);
  document.addEventListener('keydown',e => {
    if (ui.page !== 'relay' || e.target.matches('input,textarea,select') || $('confirmDialog').open) return;
    if ((e.metaKey || e.ctrlKey) && ['a','c'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      if (e.key.toLowerCase() === 'a') setAll(true);
      else $('copy').click();
    }
    if (e.key === 'Escape') setAll(false);
    if (e.key === 'Delete' || (e.metaKey && e.key === 'Backspace')) $('trash').click();
  });
  async function relayTask(fn) {
    if (working) return;
    working = true;
    controls();
    try { await fn(ids()); }
    finally { working = false; controls(); }
  }
  const importFiles = paths => relayTask(async () => replace(await invoke('relay.import', paths ? { paths } : {})));
  ui.drop('relay',files => importFiles(ui.paths(files)));
  action('import',() => importFiles(),controls);
  action('open',() => invoke('relay.open',{id:ids()[0]}),controls);
  action('copy',() => relayTask(async ids => {
    await invoke('relay.copy',{ids});
    notice('已复制 ' + ids.length + ' 项');
  }),controls);
  action('export',() => relayTask(async ids => {
    const result = await invoke('relay.export',{ids});
    if (!result.cancelled) notice('已导出 ' + (Array.isArray(result.saved) ? result.saved.length : result.saved) + ' 项');
  }),controls);
  action('trash',() => relayTask(async ids => {
    const trash = ui.state.platform === 'darwin' ? '废纸篓' : '回收站';
    if (await ask('将 ' + ids.length + ' 项移到' + trash + '？','只移走中转站里的副本，原文件不受影响。','移到' + trash)) {
      replace(await invoke('relay.trash',{ids}));
      notice('已移到' + trash);
    }
  }),controls);

  // Maintain distinct drafts across folder refreshes and partial imports.
  const drafts = new Map();
  let batch = [], importing = false, loadingFolders = false;
  const eagleState = () => {
    $('folders').disabled = loadingFolders || importing;
    $('readFolders').disabled = loadingFolders || importing;
    $('annotation').disabled = importing;
    for (const item of batch) item.input.disabled = importing || item.done;
    $('eagleImport').disabled = !batch.some(i => !i.done) || !$('folders').value || importing || loadingFolders;
  };
  $('folders').onchange = eagleState;
  async function readFolders() {
    const previous = $('folders').value;
    loadingFolders = true;
    $('folders').replaceChildren(new Option('正在读取…',''));
    eagleState();
    try {
      const folders = await invoke('eagle.folders');
      $('folders').replaceChildren(new Option('选择目标文件夹',''));
      const append = (rows,prefix='') => {
        for (const f of rows) {
          $('folders').add(new Option(f.path || prefix + f.name,f.id));
          if (Array.isArray(f.children)) append(f.children,prefix + f.name + ' / ');
        }
      };
      append(folders);
      if (previous && [...$('folders').options].some(o => o.value === previous)) $('folders').value = previous;
      if (!folders.length) $('eagleStatus').textContent = '未找到文件夹。请在 Eagle 中建立文件夹后重新读取。';
      else $('eagleStatus').textContent = '导入后保留中转站副本。';
    } catch (err) {
      $('folders').replaceChildren(new Option('未连接',''));
      $('eagleStatus').textContent = message(err) + '。请开启本机 Eagle、载入素材库后重新读取。';
    } finally { loadingFolders = false; eagleState(); }
  }
  action('readFolders',readFolders,eagleState);
  $('sendEagle').onclick = () => ui.navigate('eagle');
  ui.enter.eagle = async () => {
    if (importing || loadingFolders) return;
    const items = selection();
    batch = [];
    $('eagleFiles').replaceChildren();
    for (const file of items) {
      const line = el('div',null,'row');
      const input = el('input',null,'grow');
      input.value = drafts.get(file.id) ?? file.name.replace(/\.[^.]+$/,'');
      input.oninput = () => drafts.set(file.id,input.value);
      input.setAttribute('aria-label',file.name + ' 的入库名称');
      const status = el('small');
      line.append(el('span',file.name,'grow'),input,status);
      $('eagleFiles').append(line);
      batch.push({file,input,status});
    }
    if (!batch.length) {
      $('eagleFiles').append(ui.empty('请先在中转站选中要导入的素材'));
      $('eagleStatus').textContent = '选好后点击“存入 Eagle”，即可逐项命名。';
      eagleState();
      return;
    }
    await readFolders();
  };
  action('eagleImport',async () => {
    const pending = batch.filter(i => !i.done);
    if (pending.some(i => !i.input.value.trim())) throw Error('请输入每项素材的名称。');
    importing = true;
    eagleState();
    $('eagleStatus').textContent = '正在导入并核对目标文件夹…';
    try {
      const result = await invoke('eagle.import',{
        ids:pending.map(i => i.file.id),folderId:$('folders').value,
        names:Object.fromEntries(pending.map(i => [i.file.id,i.input.value.trim()])),
        annotation:$('annotation').value.trim()
      });
      const errors = result.errors || [];
      const successes = Array.isArray(result.imported) ? result.imported.length : Number(result.imported);
      for (const item of pending) {
        const error = errors.find(err => err.id === item.file.id);
        item.done = !error && (Array.isArray(result.imported) ? result.imported.includes(item.file.id) :
          successes === pending.length || (successes + errors.length === pending.length && errors.every(err => err.id)));
        item.status.textContent = item.done ? '导入成功' : error?.message || error?.error || '待核对';
        item.status.classList.toggle('error',!item.done);
        if (item.done) { drafts.delete(item.file.id); selected.delete(item.file.id); }
      }
      controls();
      $('eagleStatus').textContent = '已导入 ' + successes + ' 项，失败 ' + errors.length + ' 项。' +
        errors.map(e => e.message || e.error || String(e)).join('　');
    } catch (err) { $('eagleStatus').textContent = message(err) + '。请检查 Eagle 后重试。'; }
    finally { importing = false; }
  },eagleState);
  let target = 'zh-CN', manual = false, request = 0, debounce, captureRequest;
  const source = $('original'), output = $('translated');
  function direction(text) {
    if (!manual) target = /[\u3400-\u9fff]/.test(text) ? 'en' : 'zh-CN';
    $('direction').lastChild.textContent = target === 'en' ? '中文 → 英文' : '英文 → 中文';
  }
  function resultStatus(text, error = false) {
    $('translationStatus').textContent = text;
    $('translationStatus').classList.toggle('error',error);
    $('characters').textContent = source.value.length + ' 字';
    $('copyText').disabled = !output.value;
  }
  function invalidate() {
    clearTimeout(debounce);
    output.value = '';
    resultStatus('');
    return ++request;
  }
  function accept(value) {
    if (value.original != null) {
      source.value = value.original;
      direction(value.original);
    }
    output.value = value.text || '';
    resultStatus(output.value ? value.engine || '翻译完成' : '没有获取到译文，请重试。',!output.value);
  }
  async function translate(ticket, image) {
    const text = source.value.trim();
    if (!text && !image) return;
    resultStatus(image ? '正在本机识字并翻译…' : '正在翻译…');
    try {
      let value;
      if (image) {
        if (image.size > 50 * 1024 * 1024) throw Error('图片过大，请选择小于 50 MB 的图片。');
        const imageData = await dataUrl(image);
        if (ticket !== request) return;
        value = await invoke('translate.image',{imageData,target:manual ? target : undefined});
      } else value = await invoke('translate.text',{text,target});
      if (ticket === request) accept(value);
    } catch (err) { if (ticket === request) resultStatus(message(err),true); }
  }
  function dataUrl(file) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error('读取图片失败，请换一张图。'));
      reader.readAsDataURL(file);
    });
  }
  function typing(e) {
    const ticket = invalidate();
    if (!source.value) manual = false;
    direction(source.value);
    if (!e?.isComposing && source.value.trim()) debounce = setTimeout(() => translate(ticket),360);
  }
  source.oninput = typing;
  source.oncompositionend = () => typing();
  $('clearText').onclick = () => { source.value = ''; typing(); source.focus(); };
  $('direction').onclick = () => {
    manual = true;
    target = target === 'en' ? 'zh-CN' : 'en';
    direction(source.value);
    translate(invalidate());
  };
  $('translateNow').onclick = () => translate(invalidate());
  $('imagePick').onclick = () => $('ocrFile').click();
  $('ocrFile').onchange = e => {
    const file = e.target.files[0];
    if (file) translate(invalidate(),file);
    e.target.value = '';
  };
  window.addEventListener('paste',e => {
    if (ui.page !== 'translate') return;
    const image = [...e.clipboardData.files].find(file => file.type.startsWith('image/'));
    if (image) {
      e.preventDefault();
      translate(invalidate(),image);
    } else if (e.target !== source && e.clipboardData.getData('text/plain')) {
      e.preventDefault();
      source.value = e.clipboardData.getData('text/plain');
      typing();
    }
  });
  action('copyText',async () => {
    await navigator.clipboard.writeText(output.value);
    notice('已复制译文');
  },() => { $('copyText').disabled = !output.value; });
  ui.enter.translate = () => source.focus();
  action('captureTranslate',async () => {
    await invoke('capture.begin',{mode:'translate',target:manual ? target : undefined});
  });
  const navigate = ui.events.navigate;
  ui.events.navigate = e => {
    // The host navigates here when the overlay closes, before OCR starts.
    // New edits made during recognition have priority over its late result.
    if (e.page === 'translate') captureRequest = request;
    navigate(e);
  };
  ui.events['capture-translated'] = e => {
    const outdated = captureRequest != null && captureRequest !== request;
    captureRequest = null;
    if (outdated) return;
    invalidate();
    accept(e);
    ui.navigate('translate');
  };
})();
