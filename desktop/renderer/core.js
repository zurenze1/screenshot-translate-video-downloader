'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const capture = new URLSearchParams(location.search).has('capture');
  const invoke = (method, args = {}) => window.toolbox.invoke(method, args);
  const message = err => String(err?.message || err || '操作失败，请重试')
    .replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '');
  let timer;
  function notice(value, error = false) {
    if (window.ui?.page === 'floating') {
      const b = $('floatingEntry');
      b.title = value || '点击打开工具箱，拖动调整位置，右键查看更多';
      b.classList.toggle('warning',!!error);
      clearTimeout(timer);
      if (value) timer = setTimeout(() => notice(''),6000);
      return;
    }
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
    state: {}, page: null, enter: {}, leave: {}, events: {},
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
    relay:'M7 7H6l-3 7v6h18v-6l-3-7h-1 M3 14h5l1.5 3h5l1.5-3h5 M12 2v10m-4-4 4 4 4-4',
    scan:'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5m5-3h8',
    image:'M3 4h18v16H3z M3 17l6-6 4 4 3-3 5 5 M16 8h.1',
    translate:'M2 6h12M8 3v3M5 9l6 7 M12 6Q11 13 3 17m9 4 5-13 5 13m-8-4h6',
    download:'M12 3v12m-5-5 5 5 5-5 M4 15v5h16v-5',
    clip:'M8 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0m0 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 8l13 12M8 16 21 4',
    record:'M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0 M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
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
  // Swift tool panels use a small heading, a serif title and a one-line hint.
  const headers = {
    translate:['01 / 即时翻译','看懂，再继续。','粘贴文字或拖入图片，自动中英互译。'],
    relay:['RELAY / 素材中转站','先放这里，等会儿接着用。','截图自动收集 · 文件与视频拖入 · 保存副本，原件不动'],
    download:['03 / 视频素材采集','把灵感，存到手边。','粘贴作品链接，选择画质和保存位置。'],
    clip:['04 / 片段截取','好动效，只留那几秒。','预览后选起止点，字幕、水印和保存位置由你决定。'],
    record:['CAPTURE / 录屏','把需要的画面，留在手边。','本机录制 · 区域、屏幕或窗口 · 声音独立选择'],
    eagle:['COLLECT / EAGLE','选好位置，再收进素材库。','本机连接 Eagle · 可逐项命名 · 中转站原件保留'],
    tools:['工具箱','添加工具','选择常用的应用和网页，放在工具箱里。'],
    settings:['工具箱','设置与权限','管理截图收集、系统权限、快捷键与内置组件。'],
    jobs:['工具箱','任务记录','查看下载与导出进度，打开已保存的文件。']
  };
  const shortcuts = { Z:'中转站', A:'翻译框', D:'翻译选中文字', S:'截图翻译', E:'输入框转英文',
    X:'截图', V:'视频素材采集', C:'片段截取', R:'录屏' };
  function hotkeys() {
    return Object.entries(ui.state.shortcuts || ui.state.permissions?.shortcuts || {}).map(([k,v]) => [k.slice(-1).toUpperCase(),v]);
  }
  function keyName(key) { return (ui.state.platform === 'darwin' ? '⌥ ' : 'Alt+') + key; }
  function card(title,detail,symbol,key) {
    const b = el('button',null,'card');
    const top = el('div',null,'row');
    top.append(ui.icon(symbol),el('kbd',key));
    b.append(top,el('strong',title),el('small',detail));
    return b;
  }
  function navigation() {
    const active = new Map(hotkeys());
    const hint = key => active.get(key) ? keyName(key) : '';
    $('cards').replaceChildren();
    const cards = [
      ['translate','翻译框','文字、截图，中英互译','translate','A'],
      ['download','视频素材采集','解析链接，选择画质','download','V'],
      ['clip','片段截取','只留需要的几秒','clip','C'],
      ['record','录屏','区域录制，声音独立选择','record','R'],
      ['eagle','存入 Eagle','从中转站选择素材并归档','relay','']
    ];
    for (const [page,title,detail,symbol,key] of cards) {
      const b = card(title,detail,symbol,hint(key) || (page === 'eagle' ? '中转站' : '打开'));
      b.dataset.tool = page;
      $('cards').append(b);
    }
    $('relayKey').textContent = (hint('Z') + '　↗').trim();
    $('shotKey').textContent = hint('X');
    $('fieldKey').textContent = hint('E');
  }
  ui.navigate = (page,payload={}) => invoke('app.openTool',{page,...payload});
  ui.events.navigate = () => {};
  ui.events.error = e => fail(e.message);
  document.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.tool) run(b,() => ui.navigate(b.dataset.tool === 'eagle' ? 'relay' : b.dataset.tool));
    if (b.dataset.mode) run(b,() => invoke('capture.begin',{mode:b.dataset.mode}));
  });
  for (const event of ['dragover','drop']) window.addEventListener(event,e => e.preventDefault());
  function tools(items) {
    ui.state.tools = items;
    $('pins').replaceChildren();
    $('toolList').replaceChildren();
    for (const tool of items) {
      const open = () => invoke('tools.open',{id:tool.id});
      if (ui.page === 'home') {
        const pin = card(tool.name,tool.url ? '常用网页' : '我的应用',tool.url ? 'right' : 'box','打开');
        pin.title = tool.name;
        pin.onclick = () => run(pin,open);
        $('pins').append(pin);
      } else if (ui.page === 'tools') {
        const line = el('div',null,'line');
        const info = el('div',null,'grow');
        info.append(el('h3',tool.name),el('small',tool.url || tool.path || '本机应用'));
        line.append(info,btn('打开',open),btn('移除',async () => {
          if (await ask('移除“' + tool.name + '”？','只移除工具箱中的入口。','移除')) tools(await invoke('tools.remove',{id:tool.id}));
        },'danger'));
        $('toolList').append(line);
      }
    }
  }
  $('toolUrl').oninput = () => { $('addTool').lastChild.textContent = $('toolUrl').value.trim() ? '添加网站' : '选择本机应用'; };
  ui.action('addTool',async () => {
    const name = $('toolName').value.trim(), url = $('toolUrl').value.trim();
    if (url && !(/^https?:\/\//i.test(url) && URL.canParse(url))) throw Error('请填写以 http:// 或 https:// 开头的完整网址。');
    const before = ui.state.tools.length;
    const items = await invoke('tools.add',{name,url});
    if (!Array.isArray(items) || items.length === before) return;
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
    },() => {
      input.checked = !!ui.state.settings?.[key];
      if (key === 'alwaysOnTop') input.nextElementSibling.textContent = input.checked ? '已固定' : '固定';
    });
  }
  function renderAvatar(url) {
    ui.state.avatarUrl = url || '';
    document.documentElement.classList.toggle('customAvatar',!!url);
    for (const art of document.querySelectorAll('#floatingEntry .art')) {
      art.replaceChildren($('mark').content.cloneNode(true));
      if (!url) continue;
      const img = el('img');
      img.draggable = false;
      img.alt = '';
      img.onload = () => { if (ui.state.avatarUrl === url) art.replaceChildren(img); };
      img.src = url;
    }
  }
  function updateClock() {
    const now = new Date();
    const parts = Object.fromEntries(new Intl.DateTimeFormat('zh-CN',{
      timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',weekday:'long',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    }).formatToParts(now).map(({type,value}) => [type,value]));
    $('beijingClock').textContent = '北京时间 · ' + [parts.year,parts.month,parts.day].join('.') + ' ' +
      parts.weekday + ' ' + parts.hour + ':' + parts.minute;
    $('beijingClock').dateTime = now.toISOString();
  }
  let clockTimer;
  ui.enter.home = () => {
    clearInterval(clockTimer);
    updateClock();
    clockTimer = setInterval(updateClock,10000);
    return ui.refreshRelay();
  };
  ui.leave.home = () => clearInterval(clockTimer);
  ui.action('moreButton',() => invoke('app.showMenu',{kind:'more'}));
  ui.action('chooseAvatar',async () => {
    const result = await invoke('app.chooseAvatar',{reset:false});
    if (!result.cancelled) renderAvatar(result.avatarUrl);
  });
  ui.action('quickEnglish',() => invoke('translate.field'));
  function wireFloating() {
    const b = $('floatingEntry');
    let start, dragged, opening = false;
    const move = phase => invoke('app.moveFloating',{phase}).catch(fail);
    b.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      start = { x:e.screenX, y:e.screenY, pointer:e.pointerId };
      dragged = false;
      b.setPointerCapture(e.pointerId);
      move('start');
    };
    b.onpointermove = e => {
      if (!start || e.pointerId !== start.pointer) return;
      if (!dragged && Math.hypot(e.screenX-start.x,e.screenY-start.y) < 4) return;
      dragged = true;
      move('move');
    };
    b.onpointercancel = b.onlostpointercapture = b.onpointerup = e => {
      if (!start || e.pointerId !== start.pointer) return;
      if (e.type !== 'pointerup') dragged = true;
      start = null;
      move('end');
    };
    b.onclick = () => {
      if (dragged || opening) return;
      opening = true;
      invoke('app.toggleToolbox').catch(fail).finally(() => { opening = false; });
    };
    b.oncontextmenu = e => {
      e.preventDefault();
      run(null,() => invoke('app.showMenu',{kind:'floating'}));
    };
    b.hidden = false;
  }
  function renderSettings(value) {
    ui.state.settings = value || {};
    for (const key of ['alwaysOnTop','watchScreenshots']) $(key).checked = !!ui.state.settings[key];
    $('alwaysOnTop').nextElementSibling.textContent = $('alwaysOnTop').checked ? '已固定' : '固定';
    ui.showDirs?.();
  }
  ui.action('refreshSettings',async () => {
    ui.state = await invoke('app.state');
    settings();
    notice('已重新检查');
  });
  ui.enter.settings = async () => {
    ui.state.permissions = await invoke('app.permissions');
    settings();
  };
  const jobPages = new Set(['jobs','download','clip']);
  let visible = false;
  function show(e) {
    if (e.page !== ui.page) return;
    const wasVisible = visible;
    visible = true;
    if (wasVisible && !e.ids && !e.url && !e.target && ui.page !== 'translate') return;
    if (ui.enter[ui.page]) run(null,() => ui.enter[ui.page](e));
    if (jobPages.has(ui.page) && ui.page !== 'jobs') run(null,ui.refreshJobs);
  }
  ui.events['window-shown'] = show;
  ui.events['window-hidden'] = e => {
    if (e.page !== ui.page) return;
    visible = false;
    ui.leave[e.page]?.();
  };
  ui.events['avatar-updated'] = e => { if (ui.page === 'floating') renderAvatar(e.avatarUrl); };
  ui.events['tools-updated'] = e => {
    if (['home','tools'].includes(ui.page)) tools(e.tools);
  };
  ui.events['settings-updated'] = e => renderSettings(e.settings);
  function dispatch(e) {
    if (!Object.hasOwn(ui.events,e.type)) return;
    if (e.type === 'relay-updated' && (!['home','relay','floating'].includes(ui.page) || (ui.page === 'relay' && !visible))) return;
    if (e.type === 'job-updated' && !jobPages.has(ui.page)) return;
    if (e.type === 'capture-region' && ui.page !== 'record') return;
    if (e.type === 'capture-translated' && ui.page !== 'translate') return;
    run(null,() => ui.events[e.type](e));
  }
  function mount(state) {
    ui.state = state;
    const page = ui.page = state.windowMode;
    if (!['floating','home'].includes(page) && !Object.hasOwn(headers,page)) throw Error('无法确定窗口类型，请重新启动工具箱。');
    document.documentElement.dataset.window = page;
    if (page === 'floating') renderAvatar(state.avatarUrl);
    else for (const art of document.querySelectorAll('main .art')) art.replaceChildren($('leaf').content.cloneNode(true));
    if (page === 'floating') {
      wireFloating();
      run(null,ui.refreshRelay);
      return;
    }
    renderSettings(state.settings);
    if (page === 'relay') {
      $('reveal').textContent = state.platform === 'darwin' ? '在访达中显示' : '在文件夹中显示';
      if (new Map(hotkeys()).get('X')) $('relayShot').querySelector('kbd').textContent = keyName('X');
    }
    if (page === 'home') navigation();
    else {
      if (page === 'translate' && new Map(hotkeys()).get('S')) $('captureTranslate').title = '截图翻译 ' + keyName('S');
      const [heading,title,hint] = headers[page];
      $('heading').textContent = heading;
      $('title').textContent = title;
      $('subtitleText').textContent = hint;
      $('history').hidden = !['download','clip'].includes(page);
      $('toolHeader').hidden = false;
    }
    if (['tools','home'].includes(page)) tools(state.tools || []);
    if (page === 'settings') settings();
    $(page).hidden = false;
    $('shell').hidden = false;
  }
  document.addEventListener('keydown',e => {
    if (e.key !== 'Escape' || e.isComposing || $('confirmDialog').open || ui.page === 'floating') return;
    if (e.target.type === 'search' && e.target.value) return;
    e.preventDefault();
    run(null,() => invoke('app.hideWindow'));
  });
  // The host can show a new tool as soon as loadFile completes. Capture payloads
  // before awaiting state so the first clip link or Eagle selection isn't lost.
  const queue = [];
  let mounted = false;
  if (!window.toolbox) return fail('桌面服务未连接，请从工具箱应用打开。');
  window.toolbox.onEvent(e => mounted ? dispatch(e) : queue.push(e));
  document.addEventListener('DOMContentLoaded',() => run(null,async () => {
    mount(await invoke('app.state'));
    mounted = true;
    if (!queue.some(e => e.type === 'window-shown')) show({page:ui.page});
    queue.splice(0).forEach(dispatch);
  }));
})();
