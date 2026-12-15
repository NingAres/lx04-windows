(function () {
  const picker = document.getElementById('usage-model');
  const modelOptions = Array.from(picker.options);
  const nav = document.getElementById('windows-nav');
  const empty = document.getElementById('windows-empty');
  const aiNav = nav.querySelector('[data-page="codex"]');
  const sysNav = nav.querySelector('[data-page="sys"]');
  const mediaNav = nav.querySelector('[data-page="media"]');
  const button = document.getElementById('screen-voice');
  const status = document.getElementById('screen-voice-status');
  const audio = document.getElementById('screen-audio');
  const page = PAGES.codex;
  page.highlightDone = false;
  const tiles = page.el.querySelectorAll('.u');
  const resetCountdowns = Array.from(tiles, function (tile) {
    const reset = tile.querySelector('.frac');
    const summary = document.createElement('div');
    summary.className = 'reset-summary';
    const countdown = document.createElement('div');
    countdown.className = 'reset-countdown';
    countdown.hidden = true;
    tile.insertBefore(summary, reset);
    summary.appendChild(reset);
    summary.appendChild(countdown);
    return countdown;
  });
  const modelName = page.el.querySelector('.head .nm');
  const mascotActions = {
    codex:['wave', 'curtsy', 'think', 'dance', 'celebrate'],
    claude:['book', 'stretch', 'peek', 'hum', 'violin'],
    deepseek:['wave', 'bounce', 'shy', 'giggle', 'nap', 'cube']
  };
  const localCodexArt = '/ai-mascots/codex-actions/idle.webp';
  const publicCodexArt = '/ai-mascots/gpt.webp';
  const mascotNames = {codex:'白龙娘', claude:'Claude 橙发娘', deepseek:'大肥鱼'};
  const mascotReturnMs = 360;
  const mascotFrame = document.createElement('div');
  mascotFrame.className = 'usage-mascot';
  mascotFrame.style.setProperty('--mascot-return-duration', mascotReturnMs + 'ms');
  const mascot = document.createElement('img');
  mascot.alt = '';
  const mascotTrigger = document.createElement('button');
  mascotTrigger.type = 'button';
  mascotTrigger.className = 'mascot-trigger';
  const mascotVideo = document.createElement('video');
  mascotVideo.muted = true;
  mascotVideo.playsInline = true;
  mascotVideo.preload = 'auto';
  mascotVideo.setAttribute('aria-hidden', 'true');
  mascotFrame.append(mascot, mascotVideo, mascotTrigger);
  const motto = page.el.querySelector('.motto');
  motto.parentNode.insertBefore(mascotFrame, motto);
  mascotFrame.style.display = 'none';
  mascot.addEventListener('load', function () {
    mascotFrame.style.display = '';
    motto.hidden = true;
    prepareMascotAction();
  });
  mascot.addEventListener('error', function () {
    stopMascotAction();
    mascotFrame.style.display = 'none';
    motto.hidden = false;
    if (mascot.getAttribute('src') === localCodexArt) {
      mascotTrigger.hidden = true;
      mascot.src = publicCodexArt;
    }
  });
  [page.el, PAGES.claude.el].forEach(function (modelPage) {
    const video = modelPage.querySelector('.vid');
    if (!video) return;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.parentNode.removeChild(video);
  });
  const note = document.createElement('p');
  note.className = 'usage-note';
  const dialogue = document.createElement('div');
  dialogue.className = 'deepseek-dialogue';
  dialogue.hidden = true;
  dialogue.innerHTML = '<div class="deepseek-copy"><div class="deepseek-caption deepseek-question-heading">' +
    '<span>最近提问</span><time hidden></time></div>' +
    '<p id="usage-source"></p><p id="usage-details"></p></div>' +
    '<div class="deepseek-usage"><div class="deepseek-caption">Tokens</div><dl></dl></div>';
  const question = dialogue.querySelector('#usage-source');
  const questionTime = dialogue.querySelector('time');
  const dialogueUsage = dialogue.querySelector('.deepseek-usage');
  const answer = dialogue.querySelector('#usage-details');
  const usageTitle = dialogue.querySelector('.deepseek-usage .deepseek-caption');
  const usageList = dialogue.querySelector('dl');
  const metrics = [['prompt_tokens', '输入'], ['completion_tokens', '输出'],
    ['prompt_cache_hit_tokens', '缓存命中'], ['total_tokens', '合计']].map(function ([key, label]) {
    const metric = document.createElement('div');
    const term = document.createElement('dt');
    const value = document.createElement('dd');
    term.textContent = label;
    metric.append(term, value);
    usageList.appendChild(metric);
    return {key, metric, value};
  });
  const recent = page.el.querySelector('.recent');
  const jobs = recent.querySelector('.jobs');
  recent.prepend(note, dialogue);
  const history = [];
  let latest, timeout, audioUrl, lastView, voiceProvider, replay = false;
  let screenConfig, enabledPages = [], screenPage, shownAt = 0, holdUntil = 0;
  let focusToken, previousWorking, configKey;
  const aiIdleMs = 60 * 1000;
  let aiContent, aiLastChangedAt;
  let lastMascotAction, mascotFadeTimer, mascotActionBusy = false;
  const displayParams = new URLSearchParams(location.search);
  let requestedPage = displayParams.get('page');
  try {
    requestedPage = sessionStorage.getItem(resumeDisplayPageKey) || requestedPage;
    sessionStorage.removeItem(resumeDisplayPageKey);
  } catch (_) {}
  nav.hidden = displayParams.get('controls') !== '1';

  function enterFullscreen() {
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    const root = document.documentElement;
    const request = root.requestFullscreen || root.webkitRequestFullscreen || root.webkitRequestFullScreen;
    if (!request) return;
    const result = request.call(root);
    if (result && result.catch) result.catch(function () {});
  }

  document.querySelector('.stage').addEventListener('click', function (event) {
    if (!event.target.closest('.head .when')) return;
    event.stopPropagation();
    enterFullscreen();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key.toLowerCase() !== 'f' || event.ctrlKey || event.altKey || event.metaKey ||
        event.target.closest('input, textarea, select, [contenteditable]')) return;
    event.preventDefault();
    enterFullscreen();
  });
  try {
    const saved = localStorage.getItem('lx04-usage-service');
    if (['codex', 'opencode', 'claude', 'deepseek'].indexOf(saved) >= 0) picker.value = saved;
  } catch (_) {}

  function stopMascotAction() {
    clearTimeout(mascotFadeTimer);
    mascotActionBusy = false;
    mascotFrame.classList.remove('playing', 'returning');
    if (!mascotVideo.hasAttribute('src')) return;
    mascotVideo.pause();
    mascotVideo.removeAttribute('src');
    mascotVideo.load();
  }

  function prepareMascotAction() {
    if (document.hidden || !mascot.naturalWidth || !page.el.classList.contains('active') || mascotVideo.hasAttribute('src')) return;
    if (mascotTrigger.hidden) return;
    const service = page.el.dataset.service;
    const folder = '/ai-mascots/' + service + '-actions/';
    const paths = mascotActions[service].map(function (action) { return folder + action + '.webm'; });
    const available = paths.filter(function (path) { return path !== lastMascotAction; });
    mascotVideo.src = available[Math.floor(Math.random() * available.length)];
  }

  mascotVideo.addEventListener('ended', function () {
    mascotFrame.classList.add('returning');
    mascotFrame.classList.remove('playing');
    mascotFadeTimer = setTimeout(function () {
      stopMascotAction();
      prepareMascotAction();
    }, mascotReturnMs);
  });
  mascotVideo.addEventListener('error', stopMascotAction);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stopMascotAction();
    else prepareMascotAction();
  });
  mascotTrigger.addEventListener('click', function (event) {
    event.stopPropagation();
    if (mascotActionBusy) return;
    prepareMascotAction();
    const path = mascotVideo.getAttribute('src');
    if (!path) return;
    mascotActionBusy = true;
    lastMascotAction = path;
    mascotVideo.play().then(function () {
      if (mascotVideo.getAttribute('src') === path) mascotFrame.classList.add('playing');
    }).catch(function () {
      if (mascotVideo.getAttribute('src') === path) stopMascotAction();
    });
  });

  function selectMascot(service) {
    if (service === 'opencode') service = 'codex';
    if (page.el.dataset.service === service) return;
    stopMascotAction();
    mascotTrigger.hidden = false;
    mascot.src = service === 'codex' ? localCodexArt : '/ai-mascots/' + service + '-actions/idle.webp';
    mascotTrigger.setAttribute('aria-label', '播放' + mascotNames[service] + '随机动作');
    page.el.dataset.service = service;
    prepareMascotAction();
  }
  selectMascot(picker.value);

  function windowLabel(tile, label) {
    tile.querySelector('.lb').textContent = label;
  }

  function amount(tile, label, values, description, compact) {
    tile.className = 'u window-balance';
    tile.classList.toggle('no-usage', !values.length);
    tile.classList.toggle('balance-compact', compact);
    windowLabel(tile, label);
    const figure = tile.querySelector('.big');
    figure.textContent = values.length ? '' : '—';
    values.forEach(function (value, index) {
      if (index) figure.append(' / ');
      const symbol = document.createElement('span');
      symbol.className = 'balance-symbol';
      symbol.textContent = value.symbol;
      const number = document.createElement('span');
      number.textContent = value.number;
      figure.append(symbol, ' ', number);
    });
    tile.querySelector('.frac').textContent = description;
  }

  function formatCost(cost) {
    // The host records costs in units of 0.00000001 yuan.
    const units = Math.round((cost || 0) * 100000000);
    const cents = Math.ceil(units / 1000000);
    return (cents / 100).toLocaleString('zh-CN', {minimumFractionDigits:2, maximumFractionDigits:2});
  }

  function showSource(message, tasks) {
    note.textContent = message;
    note.hidden = !message;
    dialogue.hidden = true;
    recent.classList.toggle('with-source', !!message);
    jobs.hidden = !!message && !tasks.length;
  }

  function renderDeepSeekDialogue(deepseek) {
    const last = deepseek.last_exchange;
    const asked = last && Number.isFinite(last.at) ? new Date(last.at * 1000) : null;
    const exchange = asked && asked.toDateString() === new Date().toDateString() ? last : null;
    const counts = exchange && exchange.usage || {};
    const hasTurnUsage = metrics.some(item => Number.isFinite(counts[item.key]));
    dialogue.classList.toggle('no-question', !exchange);
    question.textContent = exchange && exchange.question || '今天还没有提问哦';
    questionTime.hidden = !exchange;
    dialogueUsage.hidden = !exchange;
    if (exchange) {
      questionTime.dateTime = asked.toISOString();
      questionTime.textContent = pad(asked.getHours()) + ':' + pad(asked.getMinutes());
    }
    answer.textContent = exchange && exchange.reply_preview || '';
    answer.hidden = !answer.textContent;
    usageTitle.textContent = hasTurnUsage ? 'Tokens' : '本次启动 Tokens';
    metrics.forEach(function (item) {
      const total = item.key === 'total_tokens';
      const count = hasTurnUsage ? counts[item.key] : deepseek.local_tokens || 0;
      item.metric.hidden = !hasTurnUsage && !total;
      item.value.textContent = Number.isFinite(count) ? count.toLocaleString('zh-CN') : '—';
    });
    note.hidden = true;
    jobs.hidden = true;
    dialogue.hidden = false;
    recent.classList.remove('with-source');
  }

  function formatResetCountdown(remaining, limit) {
    if (!Number.isFinite(remaining) || remaining <= 0 || remaining >= limit) return '';
    const seconds = Math.max(1, Math.floor(remaining / 1000));
    const minutes = Math.floor(seconds / 60);
    if (minutes >= 60) return Math.floor(minutes / 60) + 'h' + (minutes % 60) + 'min';
    return (minutes ? minutes + 'min' : '') + (seconds % 60) + 's';
  }

  function updateResetCountdowns(codex) {
    const usage = codex && codex.usage || {};
    const now = Date.now();
    [usage.primary, usage.secondary].forEach(function (quota, index) {
      const field = resetCountdowns[index];
      const limit = index === 0 && picker.value !== 'opencode' ? 3600000 : 86400000;
      const text = quota && quota.remaining !== undefined && Number.isFinite(quota.resets_at)
        ? formatResetCountdown(quota.resets_at * 1000 - now, limit) : '';
      if (field.textContent !== text) {
        field.textContent = '';
        for (const part of text.split(/([0-9]+)/)) {
          if (!part) continue;
          if (/^[0-9]+$/.test(part)) {
            const number = document.createElement('span');
            number.className = 'reset-countdown-number';
            number.textContent = part;
            field.appendChild(number);
          } else {
            field.appendChild(document.createTextNode(part));
          }
        }
      }
      field.hidden = !text;
    });
  }

  setInterval(function () {
    if (latest && !document.hidden && page.el.classList.contains('active')) {
      if (picker.value === 'codex') updateResetCountdowns(latest.agents.codex);
      if (picker.value === 'opencode') updateResetCountdowns(latest.model_usage.opencode);
    }
  }, 1000);

  function renderUsage(data) {
    const service = picker.value;
    if (!mascotActions[service] && service !== 'opencode') return;
    const usage = data.model_usage || {};
    modelName.classList.toggle('last-sync', service === 'opencode' &&
      !!(usage.opencode && usage.opencode.usage && usage.opencode.usage.stale));
    if (lastView !== service) {
      // OpenCode shares one weekly reset across both quotas.
      resetCountdowns[0].parentElement.style.display = service === 'opencode' ? 'none' : '';
      modelName.textContent = picker.options[picker.selectedIndex].text;
      selectMascot(service);
      page.key = undefined;
      lastView = service;
    }
    if (service === 'codex' || service === 'opencode') {
      const open = service === 'opencode';
      const agent = open ? usage.opencode || {} : data.agents.codex;
      windowLabel(tiles[0], open ? 'OpenCode 可用' : '5 小时剩余');
      windowLabel(tiles[1], open ? '账号本周剩余' : '本周剩余');
      showSource('', []);
      renderPage(page, agent);
      updateResetCountdowns(agent);
      return;
    }
    if (service === 'claude') {
      const windows = usage.claude || {};
      windowLabel(tiles[0], '5 小时已用');
      windowLabel(tiles[1], '7 天已用');
      quota(tiles[0], windows.primary, true);
      quota(tiles[1], windows.secondary, true);
      const tasks = usage.claude_tasks || [];
      showSource(usage.claude ? 'Claude Code 最近会话' : '等待本机 claude-hud 提供 Claude Code 用量', tasks);
      renderJobs(page, tasks);
      return;
    }
    const deepseek = usage.deepseek || {};
    const balance = (deepseek.accounts || []).slice(0, 2).map(function (account) {
      return {symbol:account.currency === 'CNY' ? '¥' : '$', number:account.amount};
    });
    const notes = {unconfigured:'请在 Windows 设置页配置 API Key',pending:'正在读取账户余额',unavailable:'暂时无法获取账户余额'};
    const cost = formatCost(deepseek.local_cost_cny);
    const compact = balance.length > 1 || balance.some(value => value.number.length > 4) || cost.length > 4;
    amount(tiles[0], 'API 余额', balance, notes[deepseek.state] || '', compact);
    const unpriced = deepseek.unpriced_requests || 0;
    amount(tiles[1], '本次消费金额', [{symbol:'¥', number:cost}],
      unpriced ? '估算 · ' + unpriced + ' 笔缺少计价数据' : '', compact);
    renderDeepSeekDialogue(deepseek);
  }

  const slideWidth = 800;
  const slideMs = 300;
  const slideTransition = 'transform ' + slideMs + 'ms cubic-bezier(.22,.68,.25,1)';
  const mediaViews = ['media-sources', 'media', 'media-lyrics'];
  let slide = null;
  let lastPlayingId;
  deck.classList.add('windows-slides');

  function configuredPage(id) {
    return mediaViews.indexOf(id) >= 0 ? 'media' : id;
  }

  function paintPage(id) {
    const base = configuredPage(id);
    const ai = base !== 'sys' && base !== 'media';
    if (!ai) stopMascotAction();
    if (ai) {
      picker.value = id;
      if (latest) renderUsage(latest);
    }
    if (base === 'media' && window.showWindowsMediaView) window.showWindowsMediaView(id);
    show(ai ? 'codex' : base);
    if (ai) prepareMascotAction();
  }

  function markPage(id, holdMs) {
    const changed = screenPage !== id;
    screenPage = id;
    shownAt = Date.now();
    holdUntil = shownAt + (holdMs || 0);
    aiContent = undefined;
    aiLastChangedAt = shownAt;
    const media = configuredPage(id) === 'media';
    aiNav.setAttribute('aria-pressed', String(id !== 'sys' && !media));
    sysNav.setAttribute('aria-pressed', String(id === 'sys'));
    mediaNav.setAttribute('aria-pressed', String(media));
    if (changed && window.commitWindowsMediaView) window.commitWindowsMediaView(id);
  }

  function beginSlide() {
    const source = ALL_PAGES[view];
    const copy = source.cloneNode(true);
    copy.classList.add('windows-outgoing');
    copy.style.left = '0';
    copy.setAttribute('aria-hidden', 'true');
    copy.querySelectorAll('[id], video').forEach(function (node) {
      if (node.tagName === 'VIDEO') node.remove();
      else node.removeAttribute('id');
    });
    const frozenMascot = copy.querySelector('.usage-mascot');
    if (frozenMascot) frozenMascot.classList.remove('playing', 'returning');
    deck.parentNode.appendChild(copy);
    deck.classList.add('dragging');
    slide = {outgoing:copy, target:null, direction:1, settling:false};
  }

  function placeSlide(offset) {
    slide.outgoing.style.transform = 'translate3d(' + offset + 'px,0,0)';
    deck.style.transform = 'translate3d(' +
      (-slideWidth * ORDER.indexOf(view) + slide.direction * slideWidth + offset) + 'px,0,0)';
  }

  function previewSlide(id, direction, offset) {
    if (slide.target !== id) {
      slide.target = id;
      paintPage(id);
    }
    slide.direction = direction;
    placeSlide(offset);
  }

  function settleSlide(commit, holdMs) {
    const current = slide;
    current.settling = true;
    current.outgoing.getBoundingClientRect();
    current.outgoing.style.transition = deck.style.transition = slideTransition;
    const finish = function () {
      clearTimeout(fallback);
      if (commit) markPage(current.target, holdMs);
      else paintPage(screenPage);
      deck.style.transition = deck.style.transform = '';
      current.outgoing.remove();
      deck.classList.remove('dragging');
      slide = null;
    };
    const fallback = setTimeout(finish, slideMs + 80);
    current.outgoing.addEventListener('transitionend', function (event) {
      if (event.target === current.outgoing && event.propertyName === 'transform') finish();
    });
    placeSlide(commit ? -current.direction * slideWidth : 0);
  }

  function goTo(id, holdMs, direction) {
    if (slide || (screenConfig && !enabledPages.some(function (item) { return item.id === configuredPage(id); }))) return;
    if (!screenPage || id === screenPage) {
      paintPage(id);
      markPage(id, holdMs);
      return;
    }
    beginSlide();
    previewSlide(id, direction || 1, 0);
    settleSlide(true, holdMs);
  }

  function manualPage(id) {
    goTo(id, (screenConfig ? screenConfig.pin_seconds : 60) * 1000);
  }

  window.openWindowsMediaView = function (id) {
    if (mediaViews.indexOf(id) < 0) return;
    const direction = mediaViews.indexOf(id) < mediaViews.indexOf(screenPage) ? -1 : 1;
    goTo(id, (screenConfig ? screenConfig.pin_seconds : 60) * 1000, direction);
  };

  function updateNavigation() {
    const ids = enabledPages.map(function (item) { return item.id; });
    const ai = ids.filter(function (id) { return id !== 'sys' && id !== 'media'; });
    aiNav.hidden = picker.hidden = !ai.length;
    sysNav.hidden = ids.indexOf('sys') < 0;
    mediaNav.hidden = ids.indexOf('media') < 0;
    const selected = picker.value;
    picker.textContent = '';
    modelOptions.forEach(function (option) {
      if (ai.indexOf(option.value) >= 0) picker.appendChild(option);
    });
    if (ai.length) picker.value = ai.indexOf(selected) >= 0 ? selected : ai[0];
  }

  function aiPageContent(id, codex, usage, deepseek, tasks) {
    // Countdown labels, poll timestamps, and running durations tick without new activity.
    const taskState = function (task) {
      return [task.id, task.project, task.title, task.state,
        task.state === 'Working' ? null : task.total_ms];
    };
    if (id === 'deepseek') {
      return JSON.stringify([deepseek.state, deepseek.accounts, deepseek.local_tokens,
        deepseek.local_cost_cny, deepseek.unpriced_requests, deepseek.last_exchange,
        tasks.map(taskState)]);
    }
    const windows = (id === 'opencode' ? (usage.opencode || {}).usage :
      id === 'codex' ? codex.usage : usage.claude) || {};
    const limits = ['primary', 'secondary'].map(function (key) {
      const window = windows[key];
      return window && [window.remaining, window.resets_at, window.window_minutes];
    });
    return JSON.stringify([limits, tasks.map(taskState)]);
  }

  function newestWorkingPage(tasks) {
    const current = {};
    let newest;
    enabledPages.forEach(function (item) {
      (tasks[item.id] || []).forEach(function (task) {
        if (task.state !== 'Working') return;
        const key = item.id + ':' + (task.id || task.project);
        current[key] = true;
        if (previousWorking && !previousWorking[key] && (!newest || task.age_seconds < newest.age)) {
          newest = {id:item.id, age:task.age_seconds};
        }
      });
    });
    previousWorking = current;
    return newest && newest.id;
  }

  const requestsKey = 'lx04-seen-model-requests';
  let seenRequests = {};
  try { seenRequests = JSON.parse(sessionStorage.getItem(requestsKey)) || {}; } catch (_) {}

  function newestModelPage(requests) {
    const checked = new Set();
    let page;
    (requests || []).slice().reverse().forEach(function (request) {
      if (checked.has(request.page)) return;
      checked.add(request.page);
      if (seenRequests[request.page] !== request.token &&
          enabledPages.some(function (item) { return item.id === request.page; })) {
        seenRequests[request.page] = request.token;
        if (!page) page = request.page;
      }
    });
    if (page) {
      try { sessionStorage.setItem(requestsKey, JSON.stringify(seenRequests)); } catch (_) {}
    }
    return page;
  }

  window.getWindowsDisplayPage = function () { return screenPage; };

  window.updateWindowsUsage = function (data) {
    latest = data;
    if (slide) return true;
    const media = data.media || [];
    const playing = media.find(function (row) { return row.status === 'Playing'; });
    const justStarted = playing && playing.id !== lastPlayingId;
    lastPlayingId = playing && playing.id;
    if (window.updateWindowsMedia) window.updateWindowsMedia(media);
    if (!data.display) {
      renderUsage(data);
      return false;
    }
    const config = data.display;
    const usage = data.model_usage || {};
    const codex = data.agents.codex || {};
    const deepseek = usage.deepseek || {};
    const available = {sys:true, codex:!!(codex.usage || (codex.tasks || []).length),
      claude:!!(usage.claude || (usage.claude_tasks || []).length),
      deepseek:!!((deepseek.accounts || []).length || (deepseek.tasks || []).length || deepseek.last_exchange)};
    const pages = config.pages.filter(function (item) {
      return item.enabled && (item.visibility || available[item.id]);
    });
    const firstLoad = !screenConfig;
    const openingRequested = firstLoad && pages.some(function (item) { return item.id === configuredPage(requestedPage); });
    const mediaFocus = justStarted && !openingRequested && configuredPage(screenPage) !== 'media' &&
      pages.some(function (item) { return item.id === 'media'; });
    const key = JSON.stringify([pages, config.rotate, config.follow_working, config.pin_seconds]);
    if (key !== configKey) {
      screenConfig = config;
      configKey = key;
      enabledPages = pages;
      updateNavigation();
      empty.hidden = !!pages.length;
      document.body.classList.toggle('windows-empty', !pages.length);
      const valid = function (id) {
        return enabledPages.some(function (item) { return item.id === configuredPage(id); });
      };
      if (openingRequested) manualPage(requestedPage);
      else if (!pages.length) {
        screenPage = undefined;
        stopMascotAction();
      } else if (!screenPage && mediaFocus) {
        if (window.followWindowsPlayback) window.followWindowsPlayback(playing.id);
        manualPage('media');
      } else if (!valid(screenPage)) goTo(pages[0].id);
    }
    if (!enabledPages.length) return true;
    const tasks = {codex:codex.tasks || [], opencode:(usage.opencode || {}).tasks || [],
      claude:usage.claude_tasks || [], deepseek:deepseek.tasks || []};
    const taskPage = newestWorkingPage(tasks);
    const focus = config.focus;
    const newFocus = focus && focus.token !== focusToken;
    const modelPage = !newFocus && !slide && config.follow_working && !mascotActionBusy &&
      newestModelPage(config.model_requests);
    const now = Date.now();
    if (tasks[screenPage]) {
      const currentTasks = tasks[screenPage];
      const content = aiPageContent(screenPage, codex, usage, deepseek, currentTasks);
      // A quiet task can still be running or waiting for the user.
      if (currentTasks.some(function (task) {
        return task.state === 'Working' || task.state === 'NeedsApproval';
      })) aiLastChangedAt = now;
      if (content !== aiContent) {
        if (aiContent !== undefined) aiLastChangedAt = now;
        aiContent = content;
      }
    }
    if (newFocus) {
      focusToken = focus.token;
      goTo(focus.page, focus.remaining * 1000);
    } else if (mediaFocus && configuredPage(screenPage) !== 'media') {
      if (window.followWindowsPlayback) window.followWindowsPlayback(playing.id);
      manualPage('media');
    } else if (modelPage) {
      goTo(modelPage);
    } else if (now >= holdUntil && Q_ROTATE !== 0 && !mascotActionBusy) {
      if (config.follow_working && taskPage && taskPage !== screenPage) {
        goTo(taskPage);
      } else if (config.auto_return_system !== false && tasks[screenPage] &&
                 now - aiLastChangedAt >= aiIdleMs &&
                 enabledPages.some(function (item) { return item.id === 'sys'; })) {
        goTo('sys');
      } else if (config.rotate && enabledPages.length > 1 &&
                 (configuredPage(screenPage) !== 'media' || !playing)) {
        const index = enabledPages.findIndex(function (item) { return item.id === configuredPage(screenPage); });
        const duration = Q_ROTATE === null ? enabledPages[index].dwell * 1000 : Q_ROTATE;
        if (now - shownAt >= duration) goTo(enabledPages[(index + 1) % enabledPages.length].id);
      }
    }
    renderUsage(data);
    return true;
  };

  picker.addEventListener('change', function () {
    try { localStorage.setItem('lx04-usage-service', picker.value); } catch (_) {}
    manualPage(picker.value);
  });
  nav.addEventListener('click', function (event) {
    event.stopPropagation();
    if (event.target === aiNav) manualPage(picker.value);
    if (event.target === sysNav) manualPage('sys');
    if (event.target === mediaNav) manualPage('media');
  });
  function neighbor(direction) {
    let pages = [];
    enabledPages.forEach(function (item) { pages = pages.concat(item.id === 'media' ? mediaViews : item.id); });
    const index = pages.indexOf(screenPage);
    return index < 0 || pages.length < 2 ? null : pages[(index + direction + pages.length) % pages.length];
  }

  window.stepWindowsPage = function (direction) {
    const target = neighbor(direction);
    if (target) goTo(target, screenConfig.pin_seconds * 1000, direction);
  };
  window.dragWindowsPage = function (dx) {
    if (!screenPage || (slide && slide.settling)) return;
    const direction = dx > 0 ? -1 : 1;
    const target = neighbor(direction);
    if (!target) return;
    if (!slide) beginSlide();
    previewSlide(target, direction, Math.max(-slideWidth, Math.min(slideWidth, dx)));
  };
  window.releaseWindowsPage = function (dx, threshold) {
    if (!slide || slide.settling) return;
    const commit = Math.abs(dx) >= threshold;
    if (commit) window.dragWindowsPage(dx);
    settleSlide(commit, screenConfig.pin_seconds * 1000);
  };
  ['touchstart', 'touchmove', 'touchend'].forEach(function (name) {
    nav.addEventListener(name, function (event) { event.stopPropagation(); });
  });

  function request(path, data) {
    return fetch('/api/voice/' + path, {
      method:'POST', headers:{'Content-Type':'application/json','X-LX04-Action':'1'}, body:JSON.stringify(data)
    }).then(function (response) {
      if (response.ok && path === 'speak') return response.blob();
      return response.json().then(function (result) {
        if (!response.ok) throw new Error(result.error || '请求失败。');
        return result;
      });
    });
  }

  function notice(message, hold) {
    clearTimeout(timeout);
    status.textContent = message;
    status.title = message;
    if (!hold) timeout = setTimeout(function () { status.textContent = ''; }, 6000);
  }

  button.addEventListener('click', async function () {
    if (replay) {
      try { await audio.play(); replay = false; button.textContent = '说话'; } catch (_) {}
      return;
    }
    const voice = latest && latest.voice;
    if (!voice || !voice.ready) {
      notice('请在 Windows 的 127.0.0.1:8478 配置语音模型。');
      return;
    }
    if (voiceProvider !== voice.provider) history.length = 0;
    voiceProvider = voice.provider;
    audio.pause();
    button.disabled = true;
    notice('正在听，请对 Windows 麦克风说话…', true);
    try {
      const heard = await request('listen', {});
      if (!heard.text) { notice('没有听清，请再试一次。'); return; }
      const message = {role:'user',content:heard.text};
      notice('正在等待回复…', true);
      const result = await request('chat', {messages:history.slice(-8).concat(message)});
      history.push(message, {role:'assistant',content:result.reply.slice(0, 3000)});
      if (history.length > 8) history.splice(0, history.length - 8);
      notice(result.reply);
      if (voice.speak) {
        const blob = await request('speak', {text:result.reply.slice(0, 3000)});
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        audioUrl = URL.createObjectURL(blob);
        audio.src = audioUrl;
        try { await audio.play(); }
        catch (_) { replay = true; button.textContent = '播放回复'; }
      }
    } catch (error) {
      notice(error.message);
    } finally {
      button.disabled = false;
    }
  });
}());
