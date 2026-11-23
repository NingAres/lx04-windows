(function () {
  const el = id => document.getElementById(id);
  const form = el('config'), model = el('model'), key = el('key'), loadStatus = el('model-load');
  const details = el('model-details'), voiceFields = el('voice-fields'), codexDetails = el('codex-details');
  const autoplay = el('autoplay'), result = el('result'), preview = el('preview'), test = el('test');
  const cards = el('voice-providers'), history = el('binding-history');
  const conversations = el('conversation-list'), conversationStatus = el('conversation-status');
  const refreshConversations = el('conversation-refresh');
  const refreshIcon = refreshConversations.querySelector('.refresh-icon');
  const names = {codex:'ChatGPT / Codex', deepseek:'DeepSeek', claude:'Claude', doubao:'豆包'};
  const actions = {saved:'已保存凭据', verified:'接口验证通过', failed:'接口验证失败'};
  const errors = {
    auth:'接口拒绝了请求。请检查 Key 和权限。',
    model:'未找到模型或接入点。请核对模型 ID。',
    quota:'请检查余额和请求频率。',
    network:'未能连接服务商。请检查网络。',
    service:'服务商未返回可用回复。'
  };
  let config, selected, wavUrl, recordsKey, historyKey, busy = false;
  let conversationIds = '', newestConversation, loadingConversations = false, manualRefresh = false;
  let refreshTimer, panelFade;

  async function call(path, payload) {
    const response = await fetch('/api/voice' + path, payload === undefined ? {} : {
      method:'POST', headers:{'Content-Type':'application/json','X-LX04-Action':'1'}, body:JSON.stringify(payload)
    });
    if (response.ok && path === '/speak') return response.blob();
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '请求失败。');
    return data;
  }

  function element(tag, text, className) {
    const item = document.createElement(tag);
    if (text) item.textContent = text;
    if (className) item.className = className;
    return item;
  }

  const format = new Intl.DateTimeFormat('zh-CN', {dateStyle:'short', timeStyle:'medium'});
  function timestamp(at) {
    const date = new Date(at * 1000);
    const time = element('time', format.format(date));
    time.dateTime = date.toISOString();
    return time;
  }

  function renderConversations(entries) {
    const ids = entries.map(entry => entry.id).join(',');
    if (ids === conversationIds) return;
    const open = new Set(Array.from(conversations.querySelectorAll('details[open]')).map(item => item.dataset.id));
    const first = entries[0];
    if (first && first.id !== newestConversation) open.add(first.id);
    newestConversation = first && first.id;
    conversationIds = ids;
    conversations.replaceChildren();
    entries.forEach(entry => {
      const block = element('details');
      block.dataset.id = entry.id;
      block.open = open.has(entry.id);
      const summary = element('summary');
      const meta = element('span', '', 'conversation-meta');
      meta.append(timestamp(entry.at), ' · ' + (names[entry.provider] || entry.provider),
                  entry.model ? ' · ' + entry.model : '');
      summary.append(meta, element('span', entry.question.trim(), 'conversation-question-preview'));
      const turn = element('div', '', 'conversation-turn');
      turn.append(element('b', '回复'), element('p', entry.reply));
      block.append(summary, turn);
      conversations.appendChild(block);
    });
  }

  async function loadConversations(manual = false) {
    if (manual && !manualRefresh) {
      manualRefresh = true;
      clearTimeout(refreshTimer);
      refreshConversations.dataset.state = 'loading';
      refreshConversations.setAttribute('aria-disabled', 'true');
      refreshIcon.textContent = '↻';
      conversationStatus.textContent = '正在刷新对话…';
    }
    if (loadingConversations) return;
    loadingConversations = true;
    let outcome = 'error';
    try {
      const state = await call('/history');
      renderConversations(state.entries);
      const message = state.read_error ? '暂时无法读取已保存的对话。' :
        state.write_error ? '最近一轮未能写入本机记录。' :
        state.entries.length ? '最多保留最近 ' + state.limit + ' 轮对话。' :
        '还没有对话记录。在状态屏对话后会出现在这里。';
      outcome = state.read_error ? 'error' : 'done';
      const feedback = manualRefresh && outcome === 'done' ? '已刷新。' + message : message;
      if (manualRefresh || (!refreshConversations.dataset.state && conversationStatus.textContent !== feedback)) {
        conversationStatus.textContent = feedback;
      }
    } catch (_) {
      conversationStatus.textContent = '暂时连不上对话记录服务，请刷新重试。';
    } finally {
      loadingConversations = false;
      if (manualRefresh) {
        manualRefresh = false;
        refreshConversations.removeAttribute('aria-disabled');
        refreshConversations.dataset.state = outcome;
        refreshIcon.textContent = outcome === 'done' ? '✓' : '!';
        refreshTimer = setTimeout(() => {
          delete refreshConversations.dataset.state;
          refreshIcon.textContent = '↻';
        }, 1200);
      }
    }
  }

  function renderRecords() {
    const nextKey = JSON.stringify([config.preferences, config.providers, config.codex]);
    if (nextKey !== recordsKey) {
      recordsKey = nextKey;
      renderCards();
    }
    Array.from(cards.children).forEach(card => {
      card.disabled = busy;
      card.setAttribute('aria-expanded', String(card.dataset.provider === selected));
    });
    const retention = config.history_days || 3;
    const cutoff = Date.now() / 1000 - retention * 86400;
    const entries = config.history.filter(entry => entry.at >= cutoff);
    const nextHistory = JSON.stringify(entries);
    if (nextHistory === historyKey) return;
    historyKey = nextHistory;
    history.replaceChildren();
    entries.forEach(entry => {
      const row = element('li');
      row.append(element('span', names[entry.provider] + ' · ' + actions[entry.action]), timestamp(entry.at));
      history.appendChild(row);
    });
    el('binding-empty').hidden = entries.length > 0;
    el('binding-retention').textContent = config.history_days ?
      '加密保存在本机，保留最近 ' + retention + ' 天。' : '加密保存在本机，当前显示最近 3 天。';
  }

  function renderCards() {
    const codex = config.codex || {};
    Object.entries(names).forEach(([id, name]) => {
      const data = config.providers[id];
      const active = id === config.preferences.provider;
      let card = cards.querySelector('[data-provider="' + id + '"]');
      if (!card) {
        card = element('button');
        card.type = 'button';
        card.dataset.provider = id;
        card.setAttribute('aria-controls', id === 'codex' ? 'codex-details' : 'voice-fields');
        cards.appendChild(card);
      }
      const label = element('span', name + (active ? ' · 当前语音' : ''), 'provider-name');
      const chevron = element('span', '', 'card-chevron');
      chevron.setAttribute('aria-hidden', 'true');
      label.appendChild(chevron);
      card.replaceChildren(label);
      if (id === 'codex') {
        const badge = element('span', '本机会话', 'binding-badge');
        if (codex.has_data) badge.dataset.state = 'verified';
        card.appendChild(badge);
        return;
      }
      const badge = element('span', data.has_key ? '已绑定' : '未绑定', 'binding-badge');
      badge.dataset.state = data.has_key ? 'verified' : 'missing';
      card.appendChild(badge);
      const connectedAt = Math.max(data.test === 'verified' ? data.tested_at || 0 : 0,
        data.balance_check?.state === 'ready' ? data.balance_check.checked_at || 0 : 0);
      if (connectedAt) card.title = '最近连接 ' + format.format(new Date(connectedAt * 1000));
      else card.removeAttribute('title');
    });
    el('codex-route').textContent = !config.codex ? '重启 LX04 Windows 服务后会显示当前额度来源。' :
      codex.usage_source === 'account' ?
      '当前额度来源：本机 Codex CLI → app-server → account/rateLimits/read。' :
      codex.usage_source === 'session' ? '当前额度来源：本机 Codex 会话日志中的 rate_limits。' :
      '暂无额度读数。优先读取本机 Codex 的账户额度，备用来源是 Codex 会话日志。';
    el('codex-session').textContent = '任务来源：本机 Codex 会话日志。' +
      (codex.session_provider ? '最近会话的模型提供商：' + codex.session_provider + '。' : '');
  }

  function feedback(text, tone) {
    result.textContent = text;
    result.dataset.tone = tone || '';
  }

  function current() {
    return (config && config.providers[selected]) || {};
  }

  function syncTest() {
    const changed = !!key.value.trim() || model.value.trim() !== (current().model || '');
    test.disabled = busy || !current().ready || changed;
    test.title = changed ? '请先保存修改，再测试。' : !current().ready ? '请先保存 API Key 和模型 ID。' : '';
  }

  function renderSelected() {
    details.toggleAttribute('data-open', !!selected);
    details.inert = !selected;
    details.setAttribute('aria-hidden', String(!selected));
    key.value = '';
    preview.hidden = true;
    preview.pause();
    if (!selected) return;
    codexDetails.hidden = selected !== 'codex';
    voiceFields.hidden = !config.providers[selected];
    if (voiceFields.hidden) return;
    const choice = current();
    el('model-title').textContent = names[selected] + ' 配置';
    model.value = choice.model || '';
    model.placeholder = selected === 'doubao' ? '火山方舟模型或接入点 ID' :
      selected === 'claude' ? 'Anthropic API 模型 ID' : 'deepseek-flash';
    autoplay.checked = config.preferences.speak;
    key.placeholder = choice.has_key ? '留空会保留已保存的 API Key' : '输入服务商 API Key';
    const balance = choice.balance_check?.state === 'ready' ? '余额接口已连接。' : '';
    const chat = choice.test === 'verified' ? '对话接口已验证。' :
      choice.test === 'failed' ? '对话测试失败。' + (errors[choice.error_code] || '请重试。') :
      choice.ready ? '点「测试对话」检查所选模型能否回复。' :
      choice.has_key ? '请补填模型 ID。' : '还没有绑定 API Key。';
    feedback(balance + chat, choice.test === 'failed' ? 'error' : choice.has_key ? 'saved' : '');
    syncTest();
  }

  async function run(action) {
    if (busy) return;
    const controls = Array.from(voiceFields.querySelectorAll('button,input'));
    busy = true;
    if (config) renderRecords();
    controls.forEach(item => { item.disabled = true; });
    preview.hidden = true;
    preview.pause();
    try { await action(); } catch (error) { feedback(error.message, 'error'); }
    finally {
      busy = false;
      controls.forEach(item => { item.disabled = false; });
      syncTest();
      if (config) renderRecords();
    }
  }

  cards.addEventListener('click', event => {
    const card = event.target.closest('[data-provider]');
    if (!card || busy) return;
    const wasOpen = !!selected;
    selected = selected === card.dataset.provider ? undefined : card.dataset.provider;
    if (panelFade) panelFade.cancel();
    renderSelected();
    renderRecords();
    if (wasOpen && selected) {
      const panel = selected === 'codex' ? codexDetails : voiceFields;
      panelFade = panel.animate([{opacity:.4}, {opacity:1}], {duration:140, easing:'ease-out'});
    }
  });
  key.addEventListener('input', syncTest);
  model.addEventListener('input', syncTest);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!config || !config.providers[selected]) return;
    run(async () => {
      feedback('正在保存…');
      config = await call('/config', {provider:selected, model:model.value.trim(),
        key:key.value.trim(), speak:autoplay.checked});
      renderSelected();
      renderRecords();
      if (current().ready) {
        feedback(names[selected] + ' 的 API Key 和模型已保存，并设为当前语音模型。' +
          (current().test === 'verified' ? '接口已验证通过。' : '点「测试对话」可以验证接口。'), 'saved');
      } else if (current().has_key) {
        feedback(names[selected] + ' 的 API Key 已保存，还需要模型 ID。', 'saved');
      } else {
        feedback('语音设置已保存，此服务仍未绑定 API Key。');
      }
    });
  });
  test.addEventListener('click', () => run(async () => {
    feedback('正在向 ' + names[selected] + ' 发送测试请求…');
    const checked = await call('/test', {provider:selected});
    config = checked;
    renderRecords();
    if (checked.error) {
      feedback('接口验证失败，结果已记录。\n' + checked.error, 'error');
      return;
    }
    feedback('接口验证通过，结果已记录。\n' + checked.reply, 'pass');
    if (!autoplay.checked) return;
    try {
      const wav = await call('/speak', {text:checked.reply.slice(0, 3000)});
      if (wavUrl) URL.revokeObjectURL(wavUrl);
      wavUrl = URL.createObjectURL(wav);
      preview.src = wavUrl;
      preview.hidden = false;
      await preview.play().catch(() => {});
    } catch (_) {
      feedback('接口验证通过，结果已记录。Windows 语音朗读暂不可用。\n' + checked.reply, 'pass');
    }
  }));

  call('').then(saved => {
    config = saved;
    renderRecords();
    loadStatus.hidden = true;
  }).catch(error => { loadStatus.textContent = error.message; });
  loadConversations();
  refreshConversations.addEventListener('click', () => loadConversations(true));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadConversations(); });
  setInterval(() => { if (!document.hidden) loadConversations(); }, 5000);

  setInterval(async () => {
    if (document.hidden || busy || !config) return;
    const before = config;
    try {
      const refreshed = await call('');
      if (config !== before || busy) return;
      config = refreshed;
      renderRecords();
    } catch (_) {}
  }, 5000);
}());
