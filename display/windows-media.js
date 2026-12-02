(function () {
  const page = document.getElementById('windows-media');
  const app = page.querySelector('.media-app');
  const appIcon = page.querySelector('.media-app-icon');
  const title = page.querySelector('h1');
  const detail = page.querySelector('.media-sub');
  const coverImage = page.querySelector('.media-cover');
  const backdrop = page.querySelector('.media-backdrop img');
  const progress = page.querySelector('.media-line span');
  const seek = page.querySelector('.media-seek');
  const times = page.querySelectorAll('.media-timing span');
  const state = page.querySelector('.media-state');
  const toggle = page.querySelector('.media-source-toggle');
  const player = page.querySelector('.media-player');
  const sources = page.querySelector('.media-sources');
  const lyrics = page.querySelector('.media-lyrics');
  const lines = page.querySelector('.media-lines');
  const lyricReturn = page.querySelector('.media-lyric-return');
  const lyricsStatus = page.querySelector('.media-lyrics-status');
  const lyricChooser = page.querySelector('.media-lyric-chooser');
  const lyricCatalog = page.querySelector('.media-lyric-catalog');
  const lyricOptions = page.querySelector('.media-lyric-options');
  const lyricChooserStatus = page.querySelector('.media-lyric-chooser-status');
  const lyricDetailSource = page.querySelector('.media-lyric-detail-source');
  const lyricDetails = page.querySelectorAll('[data-lyric-detail]');
  const lyricConfirm = page.querySelector('.media-lyric-confirm');
  const lyricAdjust = page.querySelector('.media-lyric-adjust');
  const lyricOffsetStatus = page.querySelector('.media-lyric-offset');
  const lyricAdjustButtons = Array.from(lyricAdjust.querySelectorAll('button'));
  const controls = Array.from(page.querySelectorAll('.media-controls button'));
  const tabs = Array.from(page.querySelectorAll('[data-media-view]'));
  let sessions = [], selected, current, updated = 0, sourceKey, pending;
  let seekDraft;
  let offline = false, message = '';
  let coverKey, coverRequest, coverUrl, iconLoaded = false;
  let visibleLyrics = false, lyricKey, lyricView, lyricRequest, timedLyrics;
  let lyricTimer, lyricFrame, lyricRetry, lyricResolved;
  let lyricBrowseCenter = null, lyricResumeTimer, lyricDrag, displayedLyricCenter = 0;
  const lyricLineHeight = 55;
  let lyricClock;
  const lyricCorrectionRate = .2;
  const lyricHoldLag = .8;
  const lyricSeekThreshold = 1.5;
  const defaultLyricOffset = 1;
  let lyricTrackKey, lyricSource = '', lyricOffset = defaultLyricOffset;
  let lyricChooserOpen = false, lyricCandidate = '', lyricChoices = [], activeLyricSource = '';
  let lyricSourcesRequest, lyricSourcesRetry, lyricSourcesResolved, lyricOptionsKey;
  const lyricSourceNames = {local:'本机 LRC', kugou:'酷狗音乐', qq:'QQ 音乐',
    lrclib:'LRCLIB', netease:'网易云音乐', soda:'汽水音乐'};
  const lyricNodes = new Map();
  const lineMeasure = document.createElement('canvas').getContext('2d');
  const lyricFont = getComputedStyle(lines).fontFamily;
  const reducedLyricMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const lyricScrollLead = 0.1;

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
    const elapsed = row.status === 'Playing' ? Math.max(0, performance.now() - updated) / 1000 : 0;
    return Math.min(row.duration, row.position + elapsed);
  }

  function lyricClockPosition(clock, now) {
    if (clock.status !== 'Playing') return clock.position;
    const elapsed = Math.max(0, now - clock.at) / 1000;
    const correction = Math.sign(clock.correction) *
      Math.min(Math.abs(clock.correction), elapsed * clock.correctionRate);
    return Math.min(clock.duration, clock.position + (elapsed + correction));
  }

  // Keep the rendered clock continuous while absorbing ordinary SMTC/network jitter.
  function syncLyricClock(row, now) {
    const previous = lyricClock;
    if (!apple(row)) {
      if (previous) previous.interrupted = true;
      return;
    }
    let position = row.position;
    let correction = 0;
    let pendingBackwardSeek = false;
    if (previous && previous.id === row.id && previous.revision === row.revision &&
        previous.status === 'Playing' && row.status === 'Playing') {
      const elapsed = Math.max(0, now - previous.at) / 1000;
      const expected = Math.min(row.duration, previous.sample + elapsed);
      const deviation = row.position - expected;
      const rendered = lyricClockPosition(previous, now);
      const backwardSeek = !previous.interrupted && previous.pendingBackwardSeek &&
        Math.abs(deviation) < lyricSeekThreshold;
      const forwardSeek = !previous.interrupted && !previous.pendingBackwardSeek &&
        deviation >= lyricSeekThreshold && row.position - rendered >= lyricSeekThreshold;
      if (!backwardSeek && !forwardSeek) {
        position = rendered;
        correction = row.position - rendered;
        pendingBackwardSeek = !previous.interrupted && previous.sample - row.position >= lyricSeekThreshold;
      }
    }
    lyricClock = {id:row.id, revision:row.revision, status:row.status, duration:row.duration,
      at:now, sample:row.position, position:position, correction:correction, pendingBackwardSeek:pendingBackwardSeek,
      correctionRate:correction < -lyricHoldLag ? 1 : lyricCorrectionRate};
  }

  // Map a lyric-clock distance back to wall time, including where the slew ends.
  function lyricCueDelay(clock, now, distance) {
    if (!clock || !clock.correction) return distance;
    const elapsed = Math.max(0, now - clock.at) / 1000;
    const seconds = Math.max(0, Math.abs(clock.correction) / clock.correctionRate - elapsed);
    const rate = 1 + Math.sign(clock.correction) * clock.correctionRate;
    const adjustedDistance = seconds * rate;
    return rate > 0 && distance <= adjustedDistance ? distance / rate : seconds + distance - adjustedDistance;
  }

  function paintProgress() {
    const duration = current && current.duration;
    const key = current && mediaQuery(current);
    if (seekDraft && seekDraft.key !== key) seekDraft = null;
    const pendingSeek = pending && pending.action === 'seek' && pending.key === key;
    const position = duration && (seekDraft ? seekDraft.position : pendingSeek ? pending.target : playbackPosition(current));
    seek.disabled = !duration || !current.actions.seek || !!pending;
    if (Number(seek.max) !== (duration || 1)) seek.max = duration || 1;
    if (!seekDraft) seek.value = position || 0;
    seek.setAttribute('aria-valuetext', duration ? clock(position) + ' / ' + clock(duration) : '');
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
    renderLyricOffset();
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
    if (job.action === 'seek') {
      if (!row || row.revision !== job.revision) finish(job);
      else if (updated >= job.acceptedAt) {
        const elapsed = row.status === 'Playing' ? Math.max(0, updated - job.acceptedAt) / 1000 : 0;
        if (row.position >= job.target - 1 && row.position <= job.target + elapsed + 1) {
          lyricClock = null;
          finish(job);
        }
      }
      return;
    }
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
    const scale = 1 - .17 * Math.min(1, distance);
    element.style.transform = 'translate3d(0,' + lyricLineHeight * offset + 'px,0) scale(' + scale + ')';
    const opacity = active ? 1 : distance <= 1 ? .63 : .63 - .25 * (distance - 1);
    element.style.opacity = distance > 2 ? String(Math.max(0, opacity * (3 - distance))) : String(opacity);
  }

  function resetLyricBrowse() {
    clearTimeout(lyricResumeTimer);
    lyricBrowseCenter = null;
    lyricDrag = null;
    lines.classList.remove('lyric-dragging');
    lyricReturn.hidden = true;
  }

  function browseLyrics(center) {
    lyricBrowseCenter = Math.min(timedLyrics.length - 1, Math.max(0, center));
    lyricReturn.hidden = false;
    paintTimedLyrics();
  }

  function scheduleLyricFollow() {
    clearTimeout(lyricResumeTimer);
    lyricResumeTimer = setTimeout(function () {
      resetLyricBrowse();
      paintTimedLyrics();
    }, 4500);
  }

  function clearLyrics(status) {
    resetLyricBrowse();
    displayedLyricCenter = 0;
    lyricsStatus.hidden = false;
    putText(lyricsStatus, status || '此曲目没有可用的滚动歌词');
    lyricView = undefined;
    lyricNodes.clear();
    lines.textContent = '';
  }

  function textLyric(element, row) {
    const line = row[1];
    if (row[2]) {
      const text = document.createElement('span');
      text.className = 'media-lyric-text';
      row[2].forEach(function (word) {
        const span = document.createElement('span');
        span.textContent = word[2];
        text.appendChild(span);
      });
      const fill = text.cloneNode(true);
      fill.className = 'media-lyric-fill';
      fill.setAttribute('aria-hidden', 'true');
      element.appendChild(text);
      element.appendChild(fill);
      element.lyricText = text;
      element.lyricFill = fill;
    } else element.textContent = line;
    if (!lineMeasure) return;
    lineMeasure.font = '500 37px ' + lyricFont;
    const width = lineMeasure.measureText(line).width;
    element.style.fontSize = Math.min(37, Math.max(24, 37 * 680 / width)) + 'px';
  }

  function showLyrics(first, center, active) {
    const key = [first, center, active].join(':');
    if (lyricView === key) return;
    lyricView = key;
    displayedLyricCenter = center;
    lyricsStatus.hidden = true;
    const visible = new Set();
    timedLyrics.slice(first, Math.round(center) + 4).forEach(function (row, index) {
      const id = first + index;
      if (Math.abs(id - center) > 3 || !row[1]) return;
      visible.add(id);
      let element = lyricNodes.get(id);
      if (!element) {
        element = document.createElement('p');
        element.className = 'media-lyric-line';
        textLyric(element, row);
        positionLyric(element, id - center, id === active);
        lyricNodes.set(id, element);
        lines.appendChild(element);
      }
    });
    lyricNodes.forEach(function (element, id) {
      positionLyric(element, id - center, id === active);
      element.classList.toggle('is-current', id === active);
      if (!visible.has(id)) {
        lyricNodes.delete(id);
        if (lyricDrag && lyricDrag.vertical) element.remove();
        else setTimeout(function () { element.remove(); }, 440);
      }
    });
  }

  // Return the last cue at or before the position, or -1 during the intro.
  function timedLineAt(position) {
    let low = 0, high = timedLyrics.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (timedLyrics[mid][0] <= position) low = mid + 1;
      else high = mid;
    }
    return low - 1;
  }

  // Sweep one overlay across the current line. Return now while a word is advancing.
  function paintLyricWords(active, position) {
    const element = lyricNodes.get(active);
    const row = timedLyrics[active];
    if (!element || !element.lyricFill) return Infinity;
    if (!element.lyricGeometry) {
      element.lyricGeometry = {
        width: element.clientWidth,
        words: Array.from(element.lyricText.children, function (word) {
          return [word.offsetLeft, word.offsetLeft + word.offsetWidth];
        })
      };
    }
    const geometry = element.lyricGeometry;
    let edge = 0;
    let next = Infinity;
    for (let index = 0; index < row[2].length; index++) {
      const word = row[2][index];
      if (position < word[0]) {
        next = word[0];
        break;
      }
      const bounds = geometry.words[index];
      if (position < word[1] && !reducedLyricMotion.matches) {
        edge = bounds[0] + (bounds[1] - bounds[0]) * (position - word[0]) / (word[1] - word[0]);
        next = position;
        break;
      }
      edge = bounds[1];
    }
    const right = Math.round(Math.max(0, geometry.width - edge) * 10) / 10;
    if (element.lyricClip !== right) {
      element.lyricClip = right;
      element.lyricFill.style.clipPath = 'inset(0 ' + right + 'px 0 0)';
    }
    return next;
  }

  function stopLyricAnimation() {
    clearTimeout(lyricTimer);
    cancelAnimationFrame(lyricFrame);
  }

  function renderLyricAdjustment() {
    lyricAdjust.hidden = lyrics.hidden || lyricChooserOpen;
    lyricAdjustButtons.forEach(function (button) { button.disabled = !timedLyrics; });
    renderLyricOffset();
  }

  function renderLyricOffset() {
    const adjusted = !!activeLyricSource && lyricOffset !== 0 && apple(current) && lyricTrackKey === mediaQuery(current);
    lyricOffsetStatus.hidden = !adjusted;
    const direction = lyricOffset > 0 ? '提前' : '延后';
    putText(lyricOffsetStatus, adjusted ? '歌词' + direction + ' ' + Math.abs(lyricOffset).toFixed(1) + ' 秒' : '');
  }

  function playLyricAdjustFeedback(button) {
    if (button.classList.contains('lyric-adjust-hit')) {
      button.classList.remove('lyric-adjust-hit');
      void button.offsetWidth; // Restart the press animation on consecutive taps.
    }
    button.classList.add('lyric-adjust-hit');
  }

  function paintTimedLyrics() {
    stopLyricAnimation();
    if (!timedLyrics || !current || !visibleLyrics || lyricChooserOpen ||
        document.hidden || !page.classList.contains('active')) return;
    const now = performance.now();
    const clock = lyricClock && lyricClock.id === current.id && lyricClock.revision === current.revision ? lyricClock : null;
    const playPosition = clock ? lyricClockPosition(clock, now) : playbackPosition(current);
    const position = playPosition + lyricOffset;
    const playing = current.status === 'Playing';
    const active = timedLineAt(position);
    // Give the row movement a head start while the highlight stays on the lyric clock.
    const following = lyricBrowseCenter === null;
    const center = following ? Math.max(0, playing && active >= 0 ? timedLineAt(position + lyricScrollLead) : active) :
      lyricBrowseCenter;
    const start = Math.max(0, Math.round(center) - 3);
    showLyrics(start, center, active);
    const nextWord = paintLyricWords(active, position);
    if (!playing) return;
    const nextRow = timedLyrics[active + 1];
    const nextHighlight = nextRow ? nextRow[0] : Infinity;
    const nextScroll = following && active >= 0 && center === active ? nextHighlight - lyricScrollLead : nextHighlight;
    const nextCue = Math.min(nextScroll, nextWord);
    const delay = nextCue - position;
    const remaining = current.duration - playPosition;
    if (remaining > 0 && delay <= remaining) {
      const wait = lyricCueDelay(clock, now, Math.max(0, delay));
      if (wait > 0) lyricTimer = setTimeout(paintTimedLyrics, Math.max(10, Math.ceil(1000 * wait)));
      else lyricFrame = requestAnimationFrame(paintTimedLyrics);
    }
  }

  function cancelLyricRequest() {
    clearTimeout(lyricRetry);
    lyricRetry = null;
    if (lyricRequest) lyricRequest.abort();
  }

  function stopLyricSourceSearch() {
    clearTimeout(lyricSourcesRetry);
    lyricSourcesRetry = null;
    if (lyricSourcesRequest) lyricSourcesRequest.abort();
    lyricSourcesResolved = false;
  }

  function lyricSourceLabel(option) {
    return option.label || lyricSourceNames[option.id] || option.source;
  }

  function paintLyricCandidate() {
    const option = lyricChoices.find(function (item) { return item.id === lyricCandidate; });
    const track = !lyricCandidate && lyricKey && current ? {
      title:current.title, artist:(current.artist || '').split(' — ')[0], duration:current.duration
    } : (option && option.track) || {};
    const details = {title:track.title, artist:track.artist,
      duration:track.duration > 0 ? clock(Math.round(track.duration)) : ''};
    const label = option && lyricSourceLabel(option);
    putText(lyricDetailSource, label || '歌词信息');
    lyricDetails.forEach(function (field) {
      const value = details[field.dataset.lyricDetail];
      putText(field, value || '—');
      field.title = value || '';
    });
    lyricConfirm.disabled = !lyricChooserOpen || !lyricKey || !option;
    Array.from(lyricOptions.children).forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.lyricSource === lyricCandidate));
      button.tabIndex = lyricChooserOpen ? 0 : -1;
    });
  }

  function renderLyricOptions(sources, status) {
    lyricChoices = [{id:'', label:'自动选择'}].concat(sources);
    putText(lyricChooserStatus, status);
    lyricChooserStatus.hidden = !status;
    const key = JSON.stringify([sources, lyricSource, activeLyricSource]);
    if (lyricOptionsKey !== key) {
      lyricOptionsKey = key;
      const focused = lyricOptions.contains(document.activeElement) ? document.activeElement.dataset.lyricSource : null;
      lyricOptions.textContent = '';
      lyricChoices.forEach(function (option) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'media-source';
        button.dataset.lyricSource = option.id;
        const name = document.createElement('span');
        name.textContent = lyricSourceLabel(option);
        button.appendChild(name);
        const detail = document.createElement('small');
        const timing = option.id ? (option.word_timed ? '逐字歌词' : '逐行歌词') : '';
        const activeName = lyricSourceNames[activeLyricSource.split('-')[0]];
        const active = option.id === lyricSource;
        detail.textContent = timing + (active ? (timing ? ' · 使用中' :
          '使用中' + (activeName ? ' - ' + activeName : '')) : '');
        if (detail.textContent) button.appendChild(detail);
        lyricOptions.appendChild(button);
        if (option.id === focused) button.focus();
      });
    }
    paintLyricCandidate();
  }

  function refreshLyricSources() {
    if (!lyricChooserOpen || !lyricKey || lyricSourcesResolved || lyricSourcesRequest || lyricSourcesRetry) return;
    const key = lyricKey;
    const request = new XMLHttpRequest();
    lyricSourcesRequest = request;
    request.open('GET', '/api/media/lyrics' + key + '&list=1');
    request.timeout = 3300;
    request.onloadend = function () {
      if (lyricSourcesRequest !== request) return;
      lyricSourcesRequest = null;
      if (!lyricChooserOpen || lyricKey !== key) return;
      try {
        if (request.status !== 200) throw Error();
        const result = JSON.parse(request.responseText);
        const options = result.sources || [];
        lyricSourcesResolved = !result.looking_up && !result.stale;
        let status = options.length ? '' : '此曲目暂无可用的歌词源';
        if (result.stale) status = '正在同步当前曲目…';
        else if (result.looking_up) status = '正在搜索歌词源…';
        renderLyricOptions(options, status);
        if (!lyricSourcesResolved) lyricSourcesRetry = setTimeout(function () {
          lyricSourcesRetry = null;
          refreshLyricSources();
        }, 650);
      } catch (_) {
        lyricSourcesResolved = true;
        putText(lyricChooserStatus, '暂时无法读取歌词源，请关闭后重试');
        lyricChooserStatus.hidden = false;
      }
    };
    request.send();
  }

  function setLyricChooser(open) {
    if (lyricChooserOpen === open) return;
    lyricChooserOpen = open;
    lyrics.classList.toggle('choosing', open);
    lyricChooser.setAttribute('aria-hidden', String(!open));
    lines.setAttribute('aria-hidden', String(open));
    lyricsStatus.setAttribute('aria-hidden', String(open));
    renderLyricAdjustment();
    if (!lyrics.hidden) {
      toggle.textContent = open ? '收起歌词源' : '选择歌词源';
      toggle.setAttribute('aria-expanded', String(open));
    }
    if (open) {
      resetLyricBrowse();
      lyricCandidate = lyricSource;
      lyricCatalog.scrollTop = 0;
      stopLyricAnimation();
      renderLyricOptions([], lyricKey ? '正在搜索歌词源…' : '当前没有可搜索的曲目');
      refreshLyricSources();
    } else {
      stopLyricSourceSearch();
      paintLyricCandidate();
      paintTimedLyrics();
    }
  }

  function refreshLyrics() {
    if (!visibleLyrics || document.hidden || !page.classList.contains('active')) return;
    const key = apple(current) ? mediaQuery(current) : '';
    if (lyricKey !== key) {
      lyricKey = key;
      if (key && lyricTrackKey !== key) {
        lyricTrackKey = key;
        lyricSource = '';
        lyricCandidate = '';
        activeLyricSource = '';
        lyricOffset = defaultLyricOffset;
      }
      lyricResolved = false;
      timedLyrics = null;
      renderLyricAdjustment();
      stopLyricAnimation();
      cancelLyricRequest();
      stopLyricSourceSearch();
      if (lyricChooserOpen) renderLyricOptions([], key ? '正在搜索歌词源…' : '当前没有可搜索的曲目');
      clearLyrics(key ? '正在读取时间轴歌词…' : (offline ? 'Windows 已离线' : '此来源未提供歌词'));
    }
    refreshLyricSources();
    if (!key || lyricRequest || lyricRetry || lyricResolved) return;
    const request = new XMLHttpRequest();
    lyricRequest = request;
    request.open('GET', '/api/media/lyrics' + key + (lyricSource ? '&source=' + encodeURIComponent(lyricSource) : ''));
    request.timeout = 3300;
    request.onload = function () {
      if (lyricRequest !== request || lyricKey !== key || !visibleLyrics) return;
      try {
        if (request.status !== 200) throw Error();
        const data = JSON.parse(request.responseText);
        if (data.looking_up) {
          lyricRetry = setTimeout(function () {
            lyricRetry = null;
            refreshLyrics();
          }, 400);
          return;
        }
        lyricResolved = true;
        const rows = (data.timed || []).filter(function (row) { return row[1]; });
        activeLyricSource = rows.length && data.source ? data.source : '';
        if (lyricChooserOpen) renderLyricOptions(lyricChoices.slice(1), lyricChooserStatus.textContent);
        if (!rows.length) {
          timedLyrics = null;
          clearLyrics('此曲目暂无可用的时间轴歌词');
        }
        else {
          clearLyrics();
          timedLyrics = rows;
          paintTimedLyrics();
        }
        renderLyricAdjustment();
      } catch (_) {
        clearLyrics('暂时无法读取歌词');
      }
    };
    request.onloadend = function () {
      if (lyricRequest === request) lyricRequest = null;
    };
    request.send();
  }

  window.updateWindowsMedia = function (rows, disconnected) {
    sessions = rows || [];
    offline = !!disconnected;
    if (selected && !sessions.some(function (row) { return row.id === selected; })) selected = null;
    updated = performance.now();
    confirmAction();
    paint();
    syncLyricClock(current, updated);
    refreshLyrics();
    paintTimedLyrics();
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
    lyricReturn.hidden = lyrics.hidden || lyricBrowseCenter === null || lyricChooserOpen;
    renderLyricAdjustment();
    if (id === 'media-lyrics') {
      toggle.textContent = lyricChooserOpen ? '收起歌词源' : '选择歌词源';
      toggle.setAttribute('aria-expanded', String(lyricChooserOpen));
      toggle.setAttribute('aria-controls', 'media-lyric-chooser');
    } else {
      toggle.textContent = id === 'media' ? '播放来源' : '返回播放';
      toggle.removeAttribute('aria-expanded');
      toggle.removeAttribute('aria-controls');
    }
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
      resetLyricBrowse();
      stopLyricAnimation();
      cancelLyricRequest();
      setLyricChooser(false);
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
  toggle.addEventListener('click', function () {
    if (!lyrics.hidden) setLyricChooser(!lyricChooserOpen);
    else window.openWindowsMediaView(player.hidden ? 'media' : 'media-sources');
  });
  lyricOptions.addEventListener('click', function (event) {
    const button = event.target.closest('[data-lyric-source]');
    if (!button || !lyricChooserOpen) return;
    lyricCandidate = button.dataset.lyricSource;
    paintLyricCandidate();
  });
  lyricConfirm.addEventListener('click', function () {
    if (!lyricChooserOpen || lyricConfirm.disabled) return;
    const source = lyricCandidate;
    toggle.focus();
    setLyricChooser(false);
    if (source === lyricSource) return;
    lyricSource = source;
    lyricResolved = false;
    cancelLyricRequest();
    refreshLyrics();
  });
  lyricAdjustButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      if (!timedLyrics || !visibleLyrics || lyrics.hidden || lyricChooserOpen) return;
      const step = Number(button.dataset.lyricAdjust);
      lyricOffset += step;
      playLyricAdjustFeedback(button);
      renderLyricAdjustment();
      paintTimedLyrics();
    });
    button.addEventListener('animationend', function () { button.classList.remove('lyric-adjust-hit'); });
  });
  page.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || !lyricChooserOpen) return;
    toggle.focus();
    setLyricChooser(false);
  });
  tabs.forEach(function (button) {
    button.addEventListener('click', function () { window.openWindowsMediaView(button.dataset.mediaView); });
  });
  page.addEventListener('click', function (event) { event.stopPropagation(); });
  page.addEventListener('touchstart', function (event) {
    if (pending && event.target.closest('.media-controls')) pending.keepUntil = Date.now() + 850;
  }, true);
  setInterval(function () { if (page.classList.contains('active') && !document.hidden) paintProgress(); }, 500);

  lyricReturn.addEventListener('click', function () {
    resetLyricBrowse();
    paintTimedLyrics();
  });
  lines.addEventListener('pointerdown', function (event) {
    if (!timedLyrics || lyricChooserOpen || !event.isPrimary || event.button !== 0) return;
    const height = lines.getBoundingClientRect().height;
    lyricDrag = {id:event.pointerId, x:event.clientX, y:event.clientY, center:displayedLyricCenter,
      scale:height > 0 ? lines.offsetHeight / height : 1, vertical:false};
  });
  lines.addEventListener('pointermove', function (event) {
    if (!lyricDrag || lyricDrag.id !== event.pointerId || !timedLyrics) return;
    const x = event.clientX - lyricDrag.x;
    const y = event.clientY - lyricDrag.y;
    if (!lyricDrag.vertical) {
      if (Math.abs(x) > 9 && Math.abs(x) >= Math.abs(y)) { lyricDrag = null; return; }
      if (Math.abs(y) < 9 || Math.abs(y) <= Math.abs(x)) return;
      lyricDrag.vertical = true;
      clearTimeout(lyricResumeTimer);
      lines.classList.add('lyric-dragging');
      if (lines.setPointerCapture) lines.setPointerCapture(event.pointerId);
    }
    browseLyrics(lyricDrag.center - y * lyricDrag.scale / lyricLineHeight);
  });
  function finishLyricDrag(event) {
    if (!lyricDrag || lyricDrag.id !== event.pointerId) return;
    const vertical = lyricDrag.vertical;
    lyricDrag = null;
    if (!vertical) return;
    lines.classList.remove('lyric-dragging');
    if (timedLyrics && lyricBrowseCenter !== null) {
      browseLyrics(Math.round(lyricBrowseCenter));
      scheduleLyricFollow();
    }
  }
  lines.addEventListener('pointerup', finishLyricDrag);
  lines.addEventListener('pointercancel', finishLyricDrag);
  lines.addEventListener('lostpointercapture', finishLyricDrag);
  lines.addEventListener('wheel', function (event) {
    if (!timedLyrics || lyricChooserOpen || !event.deltaY) return;
    event.preventDefault();
    const rows = Math.max(1, Math.round(Math.abs(event.deltaY) / lyricLineHeight));
    browseLyrics(Math.round(displayedLyricCenter) + Math.sign(event.deltaY) * rows);
    scheduleLyricFollow();
  }, {passive:false});

  function sendMediaAction(job) {
    const request = new XMLHttpRequest();
    request.open('POST', '/api/media/action', true);
    request.timeout = 3500;
    request.setRequestHeader('Content-Type', 'application/json');
    request.setRequestHeader('X-LX04-Action', '1');
    request.onloadend = function () {
      if (pending !== job) return;
      if (request.status !== 200) finish(job, '操作未完成，请重试');
      else {
        job.accepted = true;
        job.acceptedAt = performance.now();
        confirmAction();
      }
      tick();
    };
    pending = job;
    job.deadline = setTimeout(function () { finish(job, 'Windows 尚未确认操作'); tick(); }, 5100);
    message = '';
    paint();
    const body = {action:job.action, id:job.id, revision:job.revision};
    if (job.action === 'seek') body.position = job.target;
    request.send(JSON.stringify(body));
  }

  seek.addEventListener('input', function () {
    if (!current || seek.disabled) return;
    seekDraft = {key:mediaQuery(current), position:Number(seek.value)};
    paintProgress();
  });
  seek.addEventListener('change', function () {
    const draft = seekDraft;
    seekDraft = null;
    if (!draft || !current || seek.disabled || draft.key !== mediaQuery(current)) { paintProgress(); return; }
    sendMediaAction({action:'seek', id:current.id, revision:current.revision, key:draft.key, target:draft.position});
  });
  seek.addEventListener('pointercancel', function () {
    seekDraft = null;
    paintProgress();
  });

  controls.forEach(function (button) {
    button.addEventListener('click', function () {
      const action = button.dataset.action;
      if (!current || pending || !current.actions[action]) return;
      button.classList.add('media-hit');
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { button.classList.remove('media-hit'); });
      });
      sendMediaAction({action:action, id:current.id, revision:current.revision,
        position:current.position, keepUntil:Date.now() + 850});
    });
  });
}());
