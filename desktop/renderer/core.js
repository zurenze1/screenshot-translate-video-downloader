'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const capture = new URLSearchParams(location.search).has('capture');
  const invoke = (method, args = {}) => window.toolbox.invoke(method, args);
  const message = err => String(err?.message || err || '操作失败，请重试')
    .replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
  let timer;
  function notice(value, error = false) {
    const box = $('notice');
    box.hidden = !value;
    box.classList.toggle('error', error);
    box.firstElementChild.textContent = value || '';
    clearTimeout(timer);
    if (value && !error) timer = setTimeout(() => { box.hidden = true; }, 3500);
  }
  $('notice').lastElementChild.onclick = () => notice('');
  const fail = err => notice(message(err), true);
  // Avoid racing button re-enablement with a newer selection or a page refresh.
  async function run(button, work, update) {
    if (button?.getAttribute('aria-busy') === 'true') return;
    if (button) {
      notice('');
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
    }
    try { return await work(); }
    catch (err) { fail(err); }
    finally {
      if (button) {
        button.disabled = false;
        button.removeAttribute('aria-busy');
      }
      update?.();
    }
  }
  function ask(title, detail, verb) {
    const dialog = $('confirmDialog');
    if (dialog.open) return Promise.resolve(false);
    $('question').textContent = title;
    $('explain').textContent = detail;
    $('agree').textContent = verb;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise(resolve => dialog.addEventListener('close',
      () => resolve(dialog.returnValue === 'agree'), { once: true }));
  }
  const el = (tag, text, css) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (css) node.className = css;
    return node;
  };
  const btn = (title, work, css) => {
    const b = el('button', title, css);
    b.onclick = () => run(b, work);
    return b;
  };
  const ui = window.ui = {
    $, capture, invoke, notice, fail, run, ask, el, btn, message,
    state: {}, page: 'home', enter: {}, leave: {}, events: {}, guards: [],
    action(id, fn, update) { $(id).onclick = () => run($(id), fn, update); },
    drop(id, callback) {
      const target = $(id);
      target.ondragover = e => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        target.classList.add('dragging');
      };
      target.ondragleave = e => { if (!target.contains(e.relatedTarget)) target.classList.remove('dragging'); };
      target.ondrop = e => {
        target.classList.remove('dragging');
        e.preventDefault();
        const files = [...e.dataTransfer.files];
        if (files.length) run(null, () => callback(files));
      };
    },
    paths(files) {
      return files.map(file => {
        const path = window.toolbox.filePath(file);
        if (!path) throw Error('无法读取拖入的文件，请使用文件选择器。');
        return path;
      });
    }
  };
  if (capture) return;
  // The icon geometry is local. Never render filenames or remote titles as markup.
  const symbols = {
    home:'M3 10 12 3l9 7v10H3z M9 20v-7h6v7',
    box:'M3 8h18v12H3z M8 8V4h8v4 M3 12q9 4 18 0 M12 12v4',
    relay:'M3 13 6 4h12l3 9v7H3z M3 13h5l1 3h6l1-3h5',
    scan:'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5m5-3h8',
    image:'M3 4h18v16H3z M3 17l6-6 4 4 3-3 5 5 M16 8h.1',
    translate:'M2 6h12M8 3v3M5 9l6 7 M12 6Q11 13 3 17m9 4 5-13 5 13m-8-4h6',
    download:'M12 3v12m-5-5 5 5 5-5 M4 15v5h16v-5',
    clip:'M8 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0m0 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 8l13 12M8 16 21 4',
    record:'M3 5h13v14H3z M16 10l6-4v12l-6-4z',
    stop:'M5 5h14v14H5z', plus:'M4 12h16M12 4v16',
    folder:'M3 5h7l2 3h9v12H3z M3 11h18',
    file:'M5 3h9l5 5v13H5z M14 3v6h5 M9 13h6m-6 4h5',
    right:'M4 12h16m-6-6 6 6-6 6', switch:'M3 7h17l-4-4m5 14H4l4 4',
    copy:'M8 8h12v13H8zM4 16V3h11',
    refresh:'M20 4v6h-6m-10 10v-6h6M20 10a8 8 0 0 0-15-2m-1 6a8 8 0 0 0 15 2',
    history:'M3 4v6h6 M3 10a9 9 0 1 1 1 7 M12 7v6l4 2',
    settings:'M3 6h9m5 0h4M3 12h3m5 0h10M3 18h9m5 0h4 M17 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M11 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M17 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0'
  };
  ui.icon = function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', symbols[name]);
    svg.append(path);
    return svg;
  };
  const iconBox = name => {
    const i = el('i');
    i.append(ui.icon(name));
    return i;
  };
  ui.empty = text => {
    const box = el('div', null, 'empty');
    box.append(iconBox('folder'), el('span', text));
    return box;
  };
  for (const node of document.querySelectorAll('[data-icon]')) node.prepend(ui.icon(node.dataset.icon));
  const pages = {
    home: '首页', relay:'中转站', translate:'翻译框', download:'视频素材采集', clip:'片段截取',
    record:'录屏', eagle:'存入 Eagle', tools:'自定义工具', settings:'设置与权限', jobs:'任务记录'
  };
  const cards = {
    scan:['截图','框选画面存入中转站'], translate:['翻译框','中英互译与图片识字'],
    download:['视频素材采集','选择画质或仅存音频'], clip:['片段截取','截取片段，处理字幕和水印'],
    record:['录屏','录制屏幕、窗口或区域'], eagle:['存入 Eagle','整理素材并导入本机库']
  };
  const keys = { relay:'Z', scan:'X', translate:'A', download:'V', clip:'C', record:'R' };
  const shortcuts = { Z:'中转站', A:'翻译框', D:'翻译选中文字', S:'截图翻译', X:'截图', V:pages.download, C:'片段截取', R:'录屏' };
  function keyName(k) { return (ui.state.platform === 'darwin' ? '⌥' : 'Alt+') + k; }
  function hotkeys() {
    return Object.entries(ui.state.shortcuts || ui.state.permissions?.shortcuts || {}).map(([k,v]) => [k.slice(-1).toUpperCase(),v]);
  }
  function navigation() {
    $('nav').replaceChildren();
    $('cards').replaceChildren();
    const active = new Map(hotkeys());
    for (const page of ['home','relay','translate','download','clip','record','eagle']) {
      const b = el('button', pages[page]);
      b.dataset.page = page;
      b.prepend(ui.icon(page === 'eagle' ? 'folder' : page));
      if (active.get(keys[page])) b.append(el('kbd', keyName(keys[page])));
      $('nav').append(b);
    }
    for (const [page,[title,hint]] of Object.entries(cards)) {
      const b = el('button', null, 'card');
      if (page === 'scan') b.dataset.mode = 'screenshot';
      else b.dataset.page = page;
      const top = el('div', null, 'row');
      top.append(iconBox(page === 'eagle' ? 'folder' : page));
      if (active.get(keys[page])) top.append(el('kbd',keyName(keys[page])));
      b.append(top, el('strong',title), el('small',hint));
      $('cards').append(b);
    }
    for (const b of document.querySelectorAll('aside button')) {
      b.title = pages[b.dataset.page];
      b.setAttribute('aria-label', b.title);
    }
    highlight();
  }
  function highlight() {
    for (const b of document.querySelectorAll('aside [data-page], header [data-page]')) {
      if (b.dataset.page === ui.page) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
  }
  ui.navigate = page => {
    if (!Object.hasOwn(pages,page) || $('confirmDialog').open) return false;
    if (ui.page !== page) {
      if (ui.guards.some(guard => !guard(page))) return false;
      ui.leave[ui.page]?.();
      $(ui.page).hidden = true;
      notice('');
      ui.page = page;
      $(page).hidden = false;
      $('title').textContent = pages[page];
      $('title').focus({preventScroll:true});
      document.querySelector('main').scrollTop = 0;
      highlight();
    }
    if (ui.enter[page]) run(null,ui.enter[page]);
    return true;
  };
  ui.events.navigate = e => ui.navigate(e.page);
  ui.events.error = e => fail(e.message);
  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.page) ui.navigate(b.dataset.page);
    if (b.dataset.mode) run(b, () => invoke('capture.begin',{ mode:b.dataset.mode }));
  });
  for (const event of ['dragover','drop']) window.addEventListener(event,e => e.preventDefault());
  function tools(items) {
    ui.state.tools = items;
    $('pins').replaceChildren();
    $('toolList').replaceChildren();
    for (const tool of items) {
      const open = () => invoke('tools.open',{id:tool.id});
      const pin = btn('',open,'card');
      pin.append(iconBox(tool.url ? 'right' : 'box'),el('strong',tool.name));
      $('pins').append(pin);
      const line = el('div',null,'line');
      const info = el('div',null,'grow');
      info.append(el('h3',tool.name),el('small',tool.url || tool.path || '本机应用'));
      line.append(info,btn('打开',open),btn('移除',async () => {
        if (await ask('移除“' + tool.name + '”？','只移除工具箱中的入口。','移除')) tools(await invoke('tools.remove',{id:tool.id}));
      },'danger'));
      $('toolList').append(line);
    }
    if (!items.length) $('pins').append(btn('添加常用应用或网站',() => ui.navigate('tools'),'empty'));
  }
  $('toolUrl').oninput = () => { $('addTool').lastChild.textContent = $('toolUrl').value.trim() ? '添加网站' : '选择本机应用'; };
  ui.action('addTool',async () => {
    const name = $('toolName').value.trim(), url = $('toolUrl').value.trim();
    if (url && !(/^https?:\/\//i.test(url) && URL.canParse(url))) throw Error('请填写以 http:// 或 https:// 开头的完整网址。');
    const items = await invoke('tools.add',{name,url});
    if (!Array.isArray(items) || items.length === ui.state.tools.length) return;
    tools(items);
    $('toolName').value = $('toolUrl').value = '';
    $('toolUrl').oninput();
    notice('已添加到首页');
  });
  function infoLine(parent, label, value, action) {
    const line = el('div',null,'line');
    line.append(el('span',label,'grow'),el('small',value));
    if (action) line.append(action);
    $(parent).append(line);
  }
  const components = { 'yt-dlp':'视频素材采集', ffmpeg:'音视频转换', ffprobe:'媒体信息', deno:'网页视频解析', ocr:'本机识字' };
  const grants = { granted:'已允许', denied:'已拒绝', restricted:'受限制', 'not-determined':'尚未询问', unknown:'状态未知' };
  function settings() {
    const {version,platform,arch,dataDir,permissions} = ui.state;
    $('version').textContent = '工具箱 ' + version + ' · ' + (platform === 'darwin' ? 'macOS' : 'Windows') + ' ' + arch;
    $('dataDir').textContent = '本机数据目录　' + dataDir;
    for (const key of ['alwaysOnTop','watchScreenshots']) $(key).checked = !!ui.state.settings?.[key];
    for (const id of ['components','permissions','shortcuts']) $(id).replaceChildren();
    for (const [kind,title] of Object.entries({screen:'屏幕录制',microphone:'麦克风',accessibility:'辅助功能'})) {
      const status = permissions?.[kind];
      if (status == null || status === 'unsupported') continue;
      infoLine('permissions',title,grants[status] || status,btn('打开系统设置',() => invoke('app.openPermission',{kind})));
    }
    $('permissions').append(el('p',platform === 'darwin' ? '允许工具箱访问后，按系统提示重新打开应用，再点“重新检查”。' : '在隐私设置中允许桌面应用访问麦克风。共享屏幕时请按系统提示操作。','tip'));
    for (const [key,ok] of hotkeys()) infoLine('shortcuts', shortcuts[key] || key,keyName(key) + (ok ? '' : ' · 注册失败，请检查按键冲突'));
    if (!hotkeys().length) $('shortcuts').textContent = '未检测到全局快捷键';
    for (const [component,title] of Object.entries(components)) infoLine('components',title + ' · ' + component,ui.state.components?.[component] ? '就绪' : '缺失');
    if (Object.keys(components).some(c => !ui.state.components?.[c])) $('components').append(el('p','组件缺失时，请重新安装与当前系统和处理器匹配的完整安装包。','error'));
  }
  for (const key of ['alwaysOnTop','watchScreenshots']) {
    const input = $(key);
    input.onchange = () => run(input,async () => {
      const desired = input.checked;
      notice('');
      const next = await invoke('app.settings',{[key]:desired});
      if (next[key] !== desired) throw Error('设置没有生效，请重新检查。');
      ui.state.settings[key] = next[key];
    },() => { input.checked = !!ui.state.settings?.[key]; });
  }
  async function load() {
    ui.state = await invoke('app.state');
    tools(ui.state.tools || []);
    navigation();
    settings();
    ui.showDirs?.();
  }
  ui.enter.settings = async () => {
    ui.state.permissions = await invoke('app.permissions');
    settings();
  };
  ui.action('refreshSettings',async () => { await load(); await ui.enter.settings(); notice('已重新检查'); });
  document.addEventListener('DOMContentLoaded',async () => {
    $('shell').hidden = false;
    navigation();
    if (!window.toolbox) return fail('桌面服务未连接，请从工具箱应用打开。');
    window.toolbox.onEvent(e => {
      if (Object.hasOwn(ui.events,e.type)) run(null,() => ui.events[e.type](e));
    });
    await run(null,load);
    if (hotkeys().some(([,ok]) => !ok)) notice('部分快捷键注册失败，请在“设置与权限”中检查。',true);
    run(null,ui.refreshJobs);
    run(null,ui.refreshRelay);
  });
})();
