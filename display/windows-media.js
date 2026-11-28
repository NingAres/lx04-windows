(function () {
  const page = document.getElementById('windows-media');
  const app = page.querySelector('.media-app');
  const appIcon = page.querySelector('.media-app-icon');
  const title = page.querySelector('h1');
  const detail = page.querySelector('.media-sub');
  const coverImage = page.querySelector('.media-cover');
  const backdrop = page.querySelector('.media-backdrop img');
  const progress = page.querySelector('.media-line span');
  const times = page.querySelectorAll('.media-timing span');
  const state = page.querySelector('.media-state');
  const toggle = page.querySelector('.media-source-toggle');
  const player = page.querySelector('.media-player');
  const sources = page.querySelector('.media-sources');
  const lyrics = page.querySelector('.media-lyrics');
  const lines = page.querySelector('.media-lines');
  const lyricsStatus = page.querySelector('.media-lyrics-status');
  const controls = Array.from(page.querySelectorAll('.media-controls button'));
  const tabs = Array.from(page.querySelectorAll('[data-media-view]'));
  let sessions = [], selected, current, updated = 0, sourceKey, pending;
  let offline = false, message = '';
  let coverKey, coverRequest, coverUrl, iconLoaded = false;
  let visibleLyrics = false, lyricKey, lyricView, lyricAttempted, lyricRequest, timedLyrics;
  let lastLyricPoll = 0, lyricCenter;
  const lyricNodes = new Map();
  const lineMeasure = document.createElement('canvas').getContext('2d');

  function apple(row) {
    return row && row.source.indexOf('AppleInc.AppleMusicWin_') === 0;
  }

  function sourceName(source) {
    if (apple({source:source})) return 'Apple Music';
    if (source === 'com.bilibili.bilibiliPC') return '哔哩哔哩';
    if (/^msedge(?:\.exe|$)/i.test(source)) return 'Microsoft Edge';
    if (/^chrome(?:\.exe|$)/i.test(source)) return 'Google Chrome';
    if (/Spotify/i.test(source)) return 'Spotify';
    if (source === 'WeChatAppEx.exe') return '微信';
    return source.split('!')[0].split('_')[0].replace(/\.exe$/i, '');
  }

  function clock(seconds) {
    const total = Math.floor(seconds);
    return Math.floor(total / 60) + ':' + ('0' + total % 60).slice(-2);
  }

  function mediaQuery(row) {
    return '?id=' + encodeURIComponent(row.id) + '&revision=' + encodeURIComponent(row.revision);
  }

  function putText(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function playbackPosition(row) {
    const elapsed = row.status === 'Playing' ? Math.max(0, Date.now() - updated) / 1000 : 0;
    return Math.min(row.duration, row.position + elapsed);
  }

  function paintProgress() {
    const duration = current && current.duration;
    const position = duration && playbackPosition(current);
    progress.style.transform = 'scaleX(' + (duration ? position / duration : 0) + ')';
    putText(times[0], duration ? clock(position) : '–:––');
    putText(times[1], duration ? clock(duration) : '–:––');
  }

  function paintCover() {
    const key = current && current.artwork ? mediaQuery(current) : '';
    if (coverKey === key) return;
    coverKey = key;
    coverImage.hidden = backdrop.hidden = true;
    if (coverRequest) coverRequest.abort();
    if (coverUrl) {
      coverImage.removeAttribute('src');
      backdrop.removeAttribute('src');
      URL.revokeObjectURL(coverUrl);
      coverUrl = null;
    }
    if (!key) return;
    const request = new XMLHttpRequest();
    coverRequest = request;
    request.open('GET', '/api/media/cover' + key);
    request.responseType = 'blob';
    request.timeout = 3500;
    request.onload = function () {
      if (coverKey !== key || request.status !== 200 || !request.response) return;
      coverUrl = URL.createObjectURL(request.response);
      coverImage.src = coverUrl;
    };
    request.onloadend = function () {
      if (coverRequest === request) coverRequest = null;
    };
    request.send();
  }

  function paintSources() {
    const key = JSON.stringify([selected, sessions.map(function (row) { return [row.id, row.title, row.status]; })]);
    if (key === sourceKey) return;
    sourceKey = key;
    sources.textContent = '';
    [{id:null, title:'跟随 Windows'}].concat(sessions).forEach(function (row) {
      const button = document.createElement('button');
      const label = document.createElement('span');
      button.className = 'media-source';
      button.type = 'button';
      button.setAttribute('aria-pressed', String((selected || null) === row.id));
      label.textContent = row.title || (row.source && sourceName(row.source));
      button.appendChild(label);
      if (row.source) {
        const description = document.createElement('small');
        description.textContent = sourceName(row.source) + (row.status === 'Playing' ? ' · 播放中' : '');
        button.appendChild(description);
      }
      button.addEventListener('click', function () {
        selected = row.id;
        message = '';
        paint();
        window.openWindowsMediaView('media');
      });
      sources.appendChild(button);
    });
  }

  function paint() {
    current = sessions.find(function (row) { return row.id === selected; }) || sessions[0];
    putText(app, current ? sourceName(current.source) : 'Windows');
    if (apple(current) && !iconLoaded) {
      iconLoaded = true;
      appIcon.src = '/api/media/apple-icon';
    }
    appIcon.hidden = !apple(current) || !appIcon.naturalWidth;
    putText(title, current ? current.title || '未知标题' : '暂无播放');
    putText(detail, current ? [current.artist, current.album].filter(Boolean).join(' · ') : '');
    paintCover();
    const playing = current && current.status === 'Playing';
    const primary = controls[1];
    primary.dataset.action = playing ? 'pause' : 'play';
    primary.title = playing ? '暂停' : '播放';
    primary.setAttribute('aria-label', primary.title);
    primary.querySelector('[data-state="play"]').hidden = playing;
    primary.querySelector('[data-state="pause"]').hidden = !playing;
    controls.forEach(function (button) {
      button.disabled = !!pending || !current || !current.actions[button.dataset.action];
    });
    page.classList.toggle('media-busy', !!pending);
    const status = message || (offline ? 'Windows 已离线' : pending ? '正在同步…' : current ?
      (playing ? '播放中' : current.status === 'Paused' ? '已暂停' : '已停止') : '请在 Windows 上开始播放');
    if (state.textContent !== status) state.textContent = status;
    paintProgress();
    paintSources();
  }

  function finish(job, error) {
    if (pending !== job) return;
    clearTimeout(job.deadline);
    clearTimeout(job.cooldown);
    pending = null;
    message = error || '';
    paint();
  }

  function confirmAction() {
    const job = pending;
    if (!job || !job.accepted || job.cooldown) return;
    const row = sessions.find(function (item) { return item.id === job.id; });
    const confirmed = !row || row.revision !== job.revision ||
      (job.action === 'play' && row.status === 'Playing') ||
      (job.action === 'pause' && row.status !== 'Playing') ||
      (job.action === 'previous' && row.position + 1 < job.position);
    if (!confirmed) return;
    function releaseAfterQuiet() {
      const remaining = job.keepUntil - Date.now();
      if (remaining > 0) job.cooldown = setTimeout(releaseAfterQuiet, remaining);
      else finish(job);
    }
    job.cooldown = setTimeout(releaseAfterQuiet, Math.max(0, job.keepUntil - Date.now()));
  }

  function positionLyric(element, offset, active) {
    const distance = Math.abs(offset);
    element.style.transform = 'translate3d(0,' + 55 * offset + 'px,0) scale(' + (active ? 1 : .83) + ')';
    element.style.opacity = distance > 2 ? '0' : active ? '1' : distance === 2 ? '.38' : '.63';
  }

  function clearLyrics(status) {
    lyricsStatus.hidden = false;
    putText(lyricsStatus, status || '此曲目没有可用的滚动歌词');
    lyricView = lyricCenter = undefined;
    lyricNodes.clear();
    lines.textContent = '';
  }

  function textLyric(element, line) {
    if (element.textContent === line) return;
    element.textContent = line;
    if (!lineMeasure) return;
    lineMeasure.font = '500 37px ' + getComputedStyle(element).fontFamily;
    const width = lineMeasure.measureText(line).width;
    element.style.fontSize = Math.min(37, Math.max(24, 37 * 680 / width)) + 'px';
  }

  function showLyrics(rows, first, center, active) {
    if (!rows.length) return;
    const key = JSON.stringify([rows, first, center, active]);
    if (lyricView === key) return;
    lyricView = key;
    lyricsStatus.hidden = true;
    const visible = new Set();
    const inserted = [];
    rows.forEach(function (line, index) {
      const id = first + index;
      if (Math.abs(id - center) > 3 || !line) return;
      visible.add(id);
      let element = lyricNodes.get(id);
      if (!element) {
        element = document.createElement('p');
        element.className = 'media-lyric-line';
        positionLyric(element, id - (lyricCenter === undefined ? center : lyricCenter), false);
        lyricNodes.set(id, element);
        lines.appendChild(element);
        inserted.push(element);
      }
      textLyric(element, line);
    });
    if (inserted.length && lyricCenter !== undefined) lines.getBoundingClientRect();
    lyricNodes.forEach(function (element, id) {
      positionLyric(element, id - center, id === active);
      if (!visible.has(id)) {
        lyricNodes.delete(id);
        setTimeout(function () { element.remove(); }, 440);
      }
    });
    lyricCenter = center;
  }

  function paintTimedLyrics() {
    if (!timedLyrics || !current || !visibleLyrics || document.hidden || !page.classList.contains('active')) return;
    const position = playbackPosition(current);
    let low = 0, high = timedLyrics.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (timedLyrics[mid][0] <= position) low = mid + 1;
      else high = mid;
    }
    const center = Math.max(0, low - 1);
    const start = Math.max(0, center - 3);
    showLyrics(timedLyrics.slice(start, center + 4).map(function (row) { return row[1]; }), start, center, low ? center : -1);
  }

  function refreshLyrics() {
    if (!visibleLyrics || document.hidden || !page.classList.contains('active')) return;
    const key = apple(current) ? mediaQuery(current) : '';
    if (lyricKey !== key) {
      lyricKey = key;
      lyricAttempted = false;
      timedLyrics = null;
      lastLyricPoll = 0;
      if (lyricRequest) lyricRequest.abort();
      clearLyrics(key ? '正在读取歌词…' : (offline ? 'Windows 已离线' : '此来源未提供歌词'));
    }
    if (!key || lyricRequest || timedLyrics || Date.now() - lastLyricPoll < 420) return;
    lastLyricPoll = Date.now();
    const opening = !lyricAttempted;
    lyricAttempted = true;
    const request = new XMLHttpRequest();
    lyricRequest = request;
    request.open(opening ? 'POST' : 'GET', '/api/media/lyrics' + (opening ? '' : key));
    request.timeout = 3300;
    if (opening) {
      request.setRequestHeader('Content-Type', 'application/json');
      request.setRequestHeader('X-LX04-Action', '1');
    }
    request.onload = function () {
      if (lyricKey !== key || !visibleLyrics) return;
      try {
        if (request.status !== 200) throw Error();
        const data = JSON.parse(request.responseText);
        if (data.timed && data.timed.length) {
          timedLyrics = data.timed.filter(function (row) { return row[1]; });
          paintTimedLyrics();
        } else if (data.lines && data.lines.length) {
          const active = Number.isFinite(data.active) ? data.active : null;
          const fallbackAnchor = Number.isFinite(data.anchor) ? data.anchor : data.first + (data.offset || 0);
          const anchor = lyricCenter !== undefined && lyricCenter >= data.first && lyricCenter < data.first + data.lines.length
            ? lyricCenter : fallbackAnchor;
          showLyrics(data.lines, data.first, active === null ? anchor : active, active === null ? anchor : active);
        } else if (data.looking_up) {
          lyricAttempted = false;
        } else {
          clearLyrics(data.loading ? '正在读取 Apple Music 歌词…' : data.closed ? 'Apple Music 歌词面板已关闭' : '');
        }
      } catch (_) {
        clearLyrics('暂时无法读取歌词');
      }
    };
    request.onloadend = function () {
      if (lyricRequest === request) lyricRequest = null;
    };
    request.send(opening ? JSON.stringify({action:'lyrics', id:current.id, revision:current.revision}) : null);
  }

  window.updateWindowsMedia = function (rows, disconnected) {
    sessions = rows || [];
    offline = !!disconnected;
    if (selected && !sessions.some(function (row) { return row.id === selected; })) selected = null;
    updated = Date.now();
    confirmAction();
    paint();
    refreshLyrics();
  };

  window.followWindowsPlayback = function (id) {
    selected = id;
    message = '';
    paint();
  };

  window.showWindowsMediaView = function (id) {
    sources.hidden = id !== 'media-sources';
    player.hidden = id !== 'media';
    lyrics.hidden = id !== 'media-lyrics';
    toggle.textContent = id === 'media' ? '播放来源' : '返回播放';
    tabs.forEach(function (button) {
      if (button.dataset.mediaView === id) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  };

  window.commitWindowsMediaView = function (id) {
    visibleLyrics = id === 'media-lyrics';
    lyricKey = undefined;
    if (visibleLyrics) refreshLyrics();
    else {
      timedLyrics = null;
      if (lyricRequest) lyricRequest.abort();
    }
  };

  appIcon.addEventListener('load', function () { appIcon.hidden = !apple(current); });
  coverImage.addEventListener('load', function () {
    if (coverImage.src !== coverUrl) return;
    coverImage.hidden = false;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 9;
    const context = canvas.getContext('2d');
    if (context) {
      context.drawImage(coverImage, 0, 0, 9, 9);
      const smooth = document.createElement('canvas');
      smooth.width = 160;
      smooth.height = 96;
      const filter = smooth.getContext('2d');
      if (filter) {
        filter.imageSmoothingQuality = 'high';
        filter.drawImage(canvas, 0, 0, smooth.width, smooth.height);
        backdrop.src = smooth.toDataURL('image/png');
        backdrop.hidden = false;
      }
    }
  });
  toggle.addEventListener('click', function () { window.openWindowsMediaView(player.hidden ? 'media' : 'media-sources'); });
  tabs.forEach(function (button) {
    button.addEventListener('click', function () { window.openWindowsMediaView(button.dataset.mediaView); });
  });
  page.addEventListener('click', function (event) { event.stopPropagation(); });
  page.addEventListener('touchstart', function (event) {
    if (pending && event.target.closest('.media-controls')) pending.keepUntil = Date.now() + 850;
  }, true);
  setInterval(function () { if (page.classList.contains('active') && !document.hidden) paintProgress(); }, 500);
  setInterval(function () {
    if (timedLyrics) paintTimedLyrics();
    else refreshLyrics();
  }, 150);

  controls.forEach(function (button) {
    button.addEventListener('click', function () {
      const action = button.dataset.action;
      if (!current || pending || !current.actions[action]) return;
      const job = {action:action, id:current.id, revision:current.revision, position:current.position, keepUntil:Date.now() + 850};
      const request = new XMLHttpRequest();
      request.open('POST', '/api/media/action', true);
      request.timeout = 3500;
      request.setRequestHeader('Content-Type', 'application/json');
      request.setRequestHeader('X-LX04-Action', '1');
      request.onloadend = function () {
        if (pending !== job) return;
        if (request.status !== 200) {
          finish(job, '操作未完成，请重试');
        } else {
          job.accepted = true;
          confirmAction();
        }
        tick();
      };
      pending = job;
      job.deadline = setTimeout(function () { finish(job, 'Windows 尚未确认操作'); tick(); }, 5100);
      message = '';
      button.classList.add('media-hit');
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { button.classList.remove('media-hit'); });
      });
      paint();
      request.send(JSON.stringify({action:action, id:job.id, revision:job.revision}));
    });
  });
}());
