'use strict';
(() => {
  const { $, capture, invoke, message } = window.ui;
  if (!capture) return;
  const surface = $('capture'), frame = $('frame'), box = $('selection'), hint = $('captureTip');
  surface.hidden = false;
  let spec, ready = false, busy = false, origin;
  function position(e) {
    const rect = frame.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    };
  }
  function select(e) {
    const point = position(e);
    const screenWidth = frame.naturalWidth, screenHeight = frame.naturalHeight;
    const x = Math.round(Math.min(point.x,origin.x) * screenWidth);
    const y = Math.round(Math.min(point.y,origin.y) * screenHeight);
    const width = Math.round(Math.max(point.x,origin.x) * screenWidth) - x;
    const height = Math.round(Math.max(point.y,origin.y) * screenHeight) - y;
    Object.assign(box.style,{
      left: x * 100 / screenWidth + '%', top: y * 100 / screenHeight + '%',
      width: width * 100 / screenWidth + '%', height: height * 100 / screenHeight + '%'
    });
    const label = box.firstElementChild;
    label.textContent = width + ' × ' + height;
    label.style.left = Math.max(0,Math.min(innerWidth - 140,e.clientX + 12)) + 'px';
    label.style.top = Math.max(0,Math.min(innerHeight - 32,e.clientY + 18)) + 'px';
    return { bounds:{ x, y, width, height }, screenWidth, screenHeight };
  }
  async function finish(cancel, selection) {
    if (busy) return;
    busy = true;
    hint.hidden = false;
    hint.textContent = cancel ? '正在退出…' : '正在处理…';
    try {
      if (cancel) await invoke('capture.cancel');
      else await invoke('capture.finish',{ mode:spec.mode,displayId:spec.displayId,...selection });
    } catch (err) {
      busy = false;
      hint.textContent = message(err) + '　按 Esc 退出';
    }
  }
  document.addEventListener('keydown',e => { if (e.key === 'Escape') finish(true); });
  surface.onpointerdown = e => {
    if (e.button === 2) return finish(true);
    if (e.button !== 0 || busy || !ready || origin) return;
    origin = position(e);
    surface.setPointerCapture(e.pointerId);
    hint.hidden = true;
    box.hidden = false;
    select(e);
  };
  surface.onpointermove = e => { if (origin && !busy) select(e); };
  surface.onpointercancel = () => { origin = null; box.hidden = true; hint.hidden = false; };
  surface.onpointerup = e => {
    if (!origin || busy) return;
    const data = select(e);
    origin = null;
    if (data.bounds.width < 2 || data.bounds.height < 2) {
      box.hidden = true;
      hint.hidden = false;
      hint.textContent = '选区过小，请重新拖动框选　Esc 取消';
      return;
    }
    finish(false,data);
  };
  (async () => {
    try {
      spec = await invoke('capture.current');
      frame.src = spec.dataUrl;
      await frame.decode();
      ready = true;
      hint.textContent = '拖动框选' + ({ region:'录制范围',translate:'翻译区域',screenshot:'截图区域' }[spec.mode] || '区域') + '　Esc 取消';
    } catch (err) { hint.textContent = '无法读取屏幕 · ' + message(err) + '　按 Esc 退出'; }
  })();
})();
