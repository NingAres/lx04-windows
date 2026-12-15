(function () {
  const el = id => document.getElementById(id);
  const form = el('display-config'), rows = el('display-pages'), remote = el('remote-pages');
  const rotate = el('display-rotate'), follow = el('display-follow'), hold = el('display-hold');
  const autoReturn = el('display-auto-return');
  const save = el('display-save'), result = el('display-result'), focusResult = el('focus-result');
  const connection = el('device-connection'), connectionState = el('device-connection-state');
  const lastData = el('device-last-data');
  const names = {opencode:'OpenCode',codex:'Codex',claude:'Claude',deepseek:'DeepSeek',sys:'Windows 性能',media:'正在播放'};
  const statusOrigin = 'http://127.0.0.1:8477';
  let draft, remoteKey, saving = false, focusing = false;
  let legacy, legacyAvailability = {sys:true};
  let checkingConnection = false;

  const clock = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'});
  const dateAndTime = new Intl.DateTimeFormat('zh-CN', {month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23'});

  async function refreshConnection() {
    if (checkingConnection || document.hidden) return;
    checkingConnection = true;
    let state = 'unknown', label = '连接状态未知';
    try {
      const response = await fetch('/api/device/connection', {cache:'no-store', signal:AbortSignal.timeout(2800)});
      if (!response.ok) throw new Error('Connection status unavailable');
      const data = await response.json();
      state = data.online ? 'online' : 'offline';
      label = !data.online ? 'LX04 未连接' : data.transport === 'usb' ? 'LX04 已连接 · USB' : 'LX04 已连接 · Wi‑Fi';
      if (Number.isFinite(data.last_data_at)) {
        const seen = new Date(data.last_data_at * 1000);
        lastData.dateTime = seen.toISOString();
        const text = seen.toDateString() === new Date().toDateString() ? clock.format(seen) : dateAndTime.format(seen);
        window.renderTimeDigits(lastData, text);
        lastData.title = seen.toLocaleString('zh-CN');
      }
    } catch (_) {
      // Keep the last known data time when the settings server is unreachable.
    } finally {
      connection.dataset.state = state;
      if (connectionState.textContent !== label) connectionState.textContent = label;
      checkingConnection = false;
    }
  }

  refreshConnection();
  document.addEventListener('visibilitychange', refreshConnection);
  setInterval(refreshConnection, 3000);

  async function call(path, body) {
    const response = await fetch('/api/display' + path, body === undefined ? {} : {
      method:'POST', headers:{'Content-Type':'application/json','X-LX04-Action':'1'}, body:JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '请求失败。');
    return data;
  }

  function makeButton(label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    return button;
  }

  function updateRemote(saved) {
    const visible = saved.pages.filter(page => page.visibility ? page.visibility !== 'off' : page.enabled);
    const available = new Set(visible.filter(page => page.enabled && (page.visibility || legacyAvailability[page.id]))
      .map(page => page.id));
    const nextKey = visible.map(page => page.id).join(',');
    if (nextKey !== remoteKey) {
      remoteKey = nextKey;
      const previous = new Map(Array.from(remote.children, button => [button.dataset.page, button]));
      const focused = remote.contains(document.activeElement) ? document.activeElement : null;
      remote.replaceChildren(...visible.map(page => {
        if (previous.has(page.id)) return previous.get(page.id);
        const button = makeButton(names[page.id]);
        button.dataset.page = page.id;
        const icon = document.createElement('span');
        icon.className = 'remote-icon';
        icon.setAttribute('aria-hidden', 'true');
        const mark = document.createElement('span');
        mark.className = 'remote-check';
        mark.textContent = '✓';
        icon.appendChild(mark);
        button.appendChild(icon);
        return button;
      }));
      if (focused && remote.contains(focused)) focused.focus({preventScroll:true});
    }
    Array.from(remote.children).forEach(button => {
      button.disabled = !available.has(button.dataset.page);
      button.title = button.disabled ? '暂无数据，暂不能切换' : '';
      button.setAttribute('aria-pressed', String(!button.disabled && saved.focus?.page === button.dataset.page));
    });
  }

  function moveButton(page, index, direction) {
    const up = direction < 0;
    const button = makeButton(up ? '↑' : '↓');
    button.setAttribute('aria-label', (up ? '上移 ' : '下移 ') + names[page.id]);
    button.dataset.move = direction;
    const target = index + direction;
    button.disabled = target < 0 || target >= draft.length;
    button.addEventListener('click', () => {
      const displaced = draft[target];
      draft[target] = page;
      draft[index] = displaced;
      renderRows();
      const row = rows.children[target];
      const same = row.querySelector('[data-move="' + direction + '"]');
      (same.disabled ? row.querySelector('button:not(:disabled)') : same).focus();
    });
    return button;
  }

  function renderRows() {
    rows.textContent = '';
    draft.forEach((page, index) => {
      const row = document.createElement('li');
      const name = document.createElement('div');
      name.className = 'page-name';
      const availability = document.createElement('span');
      availability.className = 'binding-details';
      availability.dataset.availability = page.id;
      availability.textContent = page.has_data ? '已检测到数据' : '暂无数据';
      name.append(names[page.id], availability);
      const visibility = document.createElement('select');
      visibility.setAttribute('aria-label', names[page.id] + ' 显示方式');
      if (page.id !== 'sys') visibility.add(new Option('有数据时显示', 'auto'));
      visibility.add(new Option('始终显示', 'on'));
      visibility.add(new Option('隐藏', 'off'));
      visibility.value = page.visibility;
      visibility.addEventListener('change', () => { page.visibility = visibility.value; });

      const dwell = document.createElement('input');
      dwell.type = 'number';
      dwell.min = 5;
      dwell.max = 1800;
      dwell.step = 1;
      dwell.required = true;
      dwell.value = page.dwell;
      dwell.setAttribute('aria-label', names[page.id] + ' 停留秒数');
      dwell.addEventListener('input', () => { page.dwell = dwell.value; });
      const seconds = document.createElement('label');
      seconds.className = 'seconds';
      seconds.append('停留（秒）', dwell);

      const moves = document.createElement('div');
      moves.className = 'page-moves';
      moves.append(moveButton(page, index, -1), moveButton(page, index, 1));
      row.append(name, visibility, seconds, moves);
      rows.appendChild(row);
    });
  }

  function render(saved) {
    draft = saved.pages.map(page => ({...page}));
    rotate.checked = saved.rotate;
    follow.checked = saved.follow_working;
    autoReturn.checked = saved.auto_return_system !== false;
    hold.value = saved.pin_seconds;
    updateRemote(saved);
    renderRows();
    save.disabled = false;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if ((!draft && !legacy) || save.disabled) return;
    saving = true;
    save.disabled = true;
    save.textContent = '正在保存…';
    try {
      const saved = await call('', {
        pages: legacy ? legacy.pages :
          draft.map(page => ({id:page.id, visibility:page.visibility, dwell:Number(page.dwell)})),
        rotate:rotate.checked, follow_working:follow.checked,
        auto_return_system:autoReturn.checked, pin_seconds:hold.valueAsNumber
      });
      if (legacy) legacy = saved;
      else render(saved);
      result.textContent = '已保存，打开的状态屏会自动更新。';
    } catch (error) {
      result.textContent = error.message;
    } finally {
      saving = false;
      save.disabled = false;
      save.textContent = '保存显示设置';
    }
  });

  remote.addEventListener('click', async event => {
    const button = event.target.closest('button[data-page]');
    if (!button || button.disabled || focusing) return;
    focusing = true;
    const target = button.dataset.page;
    button.dataset.pending = 'true';
    remote.setAttribute('aria-busy', 'true');
    focusResult.textContent = '正在切换到 ' + names[target] + '…';
    try {
      const saved = await call('/focus', {page:target});
      if (legacy) legacy = saved;
      updateRemote(saved);
      focusResult.textContent = '已发送切换指令，状态屏将在下次刷新时显示' + names[target] + '。';
    } catch (error) {
      focusResult.textContent = error.message;
    } finally {
      focusing = false;
      delete button.dataset.pending;
      remote.removeAttribute('aria-busy');
    }
  });

  call('').then(saved => {
    if (!saved.pages.every(page => page.visibility)) {
      legacy = saved;
      rotate.checked = saved.rotate;
      follow.checked = saved.follow_working;
      autoReturn.checked = saved.auto_return_system !== false;
      hold.value = saved.pin_seconds;
      save.disabled = false;
      updateRemote(saved);
      focusResult.textContent = '正在检查各页面的数据…';
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.title = 'LX04 页面数据检查';
      frame.referrerPolicy = 'origin';
      window.addEventListener('message', event => {
        if (event.origin !== statusOrigin || event.source !== frame.contentWindow ||
            event.data?.type !== 'lx04-page-availability') return;
        legacyAvailability = event.data.pages;
        updateRemote(legacy);
        if (focusResult.textContent === '正在检查各页面的数据…') {
          focusResult.textContent = '可切换到当前有数据的页面。';
        }
      });
      frame.src = statusOrigin + '/settings-availability.html';
      document.body.appendChild(frame);
      return;
    }
    render(saved);
    focusResult.textContent = '可切换到已保存并启用的页面。';
  }).catch(error => { focusResult.textContent = error.message; });

  setInterval(async () => {
    if (!draft || document.hidden || saving || focusing) return;
    const current = draft;
    try {
      const saved = await call('');
      if (current !== draft || saving || focusing) return;
      updateRemote(saved);
      saved.pages.forEach(page => {
        draft.find(item => item.id === page.id).has_data = page.has_data;
        rows.querySelector('[data-availability="' + page.id + '"]').textContent =
          page.has_data ? '已检测到数据' : '暂无数据';
      });
    } catch (_) {}
  }, 5000);
}());
