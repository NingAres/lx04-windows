const HANDOFFS = [
    name => `好的，我去问一下${name}。`,
    name => `这题我请${name}帮你看看。`,
    name => `我一时想不到，问问${name}吧。`,
    name => `稍等，${name}正在想。`,
    name => `我没把握，先请${name}来回答。`,
    name => `让我跟${name}确认一下。`,
    name => `这个问题我交给${name}，等我一下。`,
    name => `我去听听${name}怎么说。`,
    name => `好，我请${name}想想怎么解释。`,
    name => `我来问问${name}，有答案就告诉你。`,
];

const OFFERS = [
    { mode: 'model', text: '需要我问一下 DeepSeek 吗？' },
    { mode: 'model', text: '要我帮你问问 AI 吗？' },
    { mode: 'model', text: '要不要请 DeepSeek 帮你看看？' },
    { mode: 'model', text: '想听听 DeepSeek 怎么答吗？' },
    { mode: 'model', text: '要我把这道题交给 DeepSeek 吗？' },
    { mode: 'search', text: '需要我去搜索一下吗？' },
    { mode: 'search', text: '要我帮你查一下资料吗？' },
    { mode: 'search', text: '要不要我上网找找？' },
];

const PHRASES = {
    offer: OFFERS,
    modelQuestion: [
        '好，你想问 DeepSeek 什么？',
        '可以，把你想问的问题告诉我。',
        '你想让 DeepSeek 帮你解答什么？',
        '好，你问吧，我来转给 DeepSeek。',
        '想向 DeepSeek 请教什么？',
    ],
    searchQuestion: [
        '好，你想搜索什么？',
        '想查什么？直接告诉我就行。',
        '可以，你要找哪方面的资料？',
        '好，把你想查的内容告诉我。',
    ],
    modelWait: HANDOFFS.map(phrase => phrase('DeepSeek')),
    searchWait: [
        '稍等，我用必应帮你查一下。',
        '我正在找相关资料，稍等一下。',
        '我去搜搜看，找到就告诉你。',
        '等我一下，我看看必应能搜到什么。',
    ],
    modelAnswer: [
        'DeepSeek 说，',
        'DeepSeek 的回答是，',
        '这是 DeepSeek 给出的回答。',
    ],
    searchAnswer: [
        '必应搜到一条相关结果，',
        '我在必应查到的是，',
        '必应的第一条相关结果是，',
    ],
    cancel: ['好的。', '好，这次就先到这里。', '明白，那就先不查了。'],
    modelError: ['这次没能连上 DeepSeek。', 'DeepSeek 这次没有返回回答。', '这次没拿到 DeepSeek 的回复。'],
    searchError: ['这次没能连上必应搜索。', '必应这次没有返回可用的结果。', '这次没拿到可读的搜索结果。'],
    searchEmpty: ['必应没有查到相关结果。', '这次搜索没有找到相关资料。'],
};

function createPhrasePicker(random = Math.random) {
    const last = new Map();
    return group => {
        const choices = PHRASES[group];
        const previous = last.get(group);
        let index = Math.floor(random() * (choices.length - (previous === undefined ? 0 : 1)));
        if (previous !== undefined && index >= previous) index++;
        last.set(group, index);
        return choices[index];
    };
}

const DECLINE_TEXT = /^(?:[^，。！？]{0,14})(?:难住了|问住了|答不上|回答不了|没(?:有)?想(?:清楚|明白|好)|超出.{0,5}能力范围|不会(?:回答|解答)?)(?:来)?[啊呀啦哦呢欸诶哎哈喔]*(?=$|[，。！？、!,.\s])/;

function nativeVisualInstruction(name) {
    return /^(?:Template|Video|VideoPlayer|Education)\./.test(name)
        || name === 'Application.Operate' || name === 'Launcher.LaunchApp';
}

function refusalOpening(text) {
    const clauses = String(text || '').split(/[，,。.!！?？；;]/).map(clause => clause.trim());
    return clauses.find(clause => clause.length <= 32 && DECLINE_TEXT.test(clause)) || '这个问题我暂时答不上';
}

function bingResult(feed) {
    const item = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/i.exec(feed);
    if (!item) return null;
    const entities = {'amp': '&', 'lt': '<', 'gt': '>', 'quot': '"', 'apos': "'"};
    function read(tag) {
        const field = new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>', 'i').exec(item[1]);
        if (!field) return '';
        return field[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
            .replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (entity, code) => {
                if (code[0] !== '#') return entities[code.toLowerCase()];
                const value = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
                return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
            }).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    }
    const title = read('title');
    const description = read('description');
    return title ? {title, description: description.slice(0, 145)} : null;
}

function explicitRequest(text) {
    const match = /^(?:请\s*)?(?:(?:帮我|给我|麻烦你)\s*)?(?:去\s*)?(?:(?:问(?:一?下|问)|询问(?:一下)?)\s*(AI|Deep\s*Seek)(?![a-z])|(?:搜(?:索)?|查)(?:一)?下)\s*[，,:：。]?\s*(.*)$/i.exec(text.normalize('NFKC').trim());
    return match ? {mode: match[1] ? 'model' : 'search', question: match[2].replace(/[。？！.!?\s]+$/, '')} : null;
}

// Keep explicit native-provider, video and unrelated commands with XiaoAI.
function mediaCommand(text) {
    const phrase = text.normalize('NFKC').replace(/[，,.。！？!?\s]+$/, '').trim()
        .replace(/^(?:小爱同学[，,、\s]*)?(?:请\s*)?(?:(?:帮我|给我|麻烦你)\s*)?/, '');
    // Remove conversational suffixes only for standalone commands. They can be part of a song title.
    const control = phrase.replace(/\s+/g, '').replace(/(?:一下|一会儿?|了|吧)+$/, '');
    if (/^(?:上[一1]?(?:首|曲)|换上[一1]首)(?:歌|音乐)?$/.test(phrase)) return {action:'previous'};
    if (/^(?:下[一1]?(?:首|曲)|换(?:一首|歌)|切歌)(?:歌|音乐)?$/.test(phrase)) return {action:'next'};
    if (/^(?:暂停|停止|结束)(?:播放|放歌|放音乐|听歌)?(?:音乐|歌曲|这首歌)?$/.test(control) ||
        /^(?:别|不要|不用)(?:再)?(?:播放|放)(?:音乐|歌曲|这首歌|歌)?$/.test(control)) {
        return {action:'pause'};
    }
    if (/^(?:这(?:是|首)什么歌|这首歌叫什么(?:名字)?|现在(?:在)?放什么歌|现在播放的是什么歌)$/.test(phrase)) {
        return {action:'identify'};
    }
    if (/^(?:(?:开始|继续|恢复|接着|重新开始)?播放(?:音乐|歌曲|歌|这首歌|一首歌)?|继续|(?:开始|继续|接着)听(?:歌|音乐)?|(?:开始|继续|接着)?放(?:点|个|一首|首)?(?:歌|音乐)|我想听歌|来(?:一)?首歌)$/.test(control)) {
        return {action:'play'};
    }
    const song = /^(?:(?:开始)?播放|放一首|来一首|我想听|我要听)\s*(.{1,80})$/.exec(phrase);
    if (song && !/QQ\s*音乐|网易云|咪咕|酷狗|原生|视频|电影|动画片|新闻|播客|电台|小说|相声|有声书|倒计时/i.test(song[1])) {
        return {action:'search', query:song[1].replace(/[《》]/g, '').trim()};
    }
    return null;
}

function decision(text, pending) {
    const command = explicitRequest(text);
    if (command) {
        if (!command.question && pending && pending.kind === 'consent') command.question = pending.question;
        return {...command, route: 'explicit'};
    }
    if (!pending) return null;
    const reply = text.normalize('NFKC').replace(/[，,.。！？!?\s]/g, '');
    if (/^(?:不|不用(?:了)?|不要(?:了)?|不需要|算了|取消|别(?:问|搜)(?:了)?)$/.test(reply)) {
        return {route: 'cancel'};
    }
    if (pending.kind === 'query') return {mode: pending.mode, question: text, route: 'follow-up'};
    if (/^(?:好(?:的|啊|呀|吧)?|行(?:啊|吧)?|可以(?:啊|呀)?|需要|要|是(?:的)?|嗯(?:嗯)?|请(?:问|找|搜)(?:一下)?|问(?:一)?下吧|搜(?:索)?(?:一)?下吧)$/.test(reply)) {
        return {mode: pending.mode, question: pending.question, route: 'confirmed'};
    }
    return null;
}

var configuration = typeof DEVICE_CONFIGURATION === 'undefined' ? null : DEVICE_CONFIGURATION;
rpc.exports = {
    configure: function (key, model) {
        configuration = {key: key, model: model};
        return true;
    }
};
Java.perform(function () {
    const pickPhrase = createPhrasePicker();
    const AndroidLog = Java.use('android.util.Log');
    function trace(event) {
        AndroidLog.i('LX04AI', JSON.stringify(event));
        send(event);
    }

    const ActivityThread = Java.use('android.app.ActivityThread');
    const app = ActivityThread.currentApplication();
    if (String(app.getPackageName()) === 'com.xiaomi.micolauncher') {
        try {
            // Returning to the stock home screen force-stops the previous app.
            // Keep only our dashboard task available for the next Home press.
            const activityManager = Java.use('android.app.IActivityManager$Stub$Proxy');
            const forceStop = activityManager.forceStopPackage.overload('java.lang.String', 'int');
            forceStop.implementation = function (packageName, userId) {
                if (String(packageName) === 'local.lx04.statusscreen') return;
                return forceStop.call(this, packageName, userId);
            };
            trace({event: 'status_screen_resume_ready'});
        } catch (_) {
            trace({event: 'status_screen_resume_unavailable'});
        }
    }
    const appFiles = app.getFilesDir();
    const File = Java.use('java.io.File');
    const file = File.createTempFile('lx04-model-probe-', '.dex', app.getCodeCacheDir());
    const output = Java.use('java.io.FileOutputStream').$new(file);
    output.write(Java.use('android.util.Base64').decode.overload('java.lang.String','int').call(
        Java.use('android.util.Base64'), DEX_BYTES, 0));
    output.close();
    Java.openClassFile(String(file.getAbsolutePath())).load();
    const Direct = Java.use('lx04.probe.DirectRequest');
    file.delete();
    function syncHistory() {
        const lan = configuration && configuration.lan;
        if (lan) Direct.syncHistory(appFiles, lan.host, lan.token);
    }
    setInterval(() => Java.perform(syncHistory), 12000);
    syncHistory();

    const Instruction = Java.use('com.xiaomi.micolauncher.common.speech.capability.InstructionCapabilityImpl');
    const Audio = Java.use('com.xiaomi.micolauncher.common.speech.capability.SpeechSynthesizerCapabilityImpl');
    const Speech = Java.use('com.xiaomi.micolauncher.common.speech.SpeechManager');
    const SpeechHandler = Java.use('com.xiaomi.micolauncher.common.speech.SpeechManager$a');
    const TtsPayload = Java.use('com.xiaomi.micolauncher.common.player.TtsPlayer$TtsPayload');
    const Mic = Java.use('com.xiaomi.micolauncher.module.setting.utils.Mic');
    const process = Instruction.process.overload('com.xiaomi.ai.api.common.Instruction');
    const handleMessage = SpeechHandler.handleMessage.overload('android.os.Message');
    const streamStart = Audio.onPlayStart.overload('int', 'java.lang.String');
    const legacyStreamStart = Audio.onPlayStart.overload('int');
    const streamFinish = Audio.onPlayFinish.overload();
    const pcm = Audio.onPcmData.overload('[B');
    const nativeSpeak = Speech.ttsRequest.overload('java.lang.String','boolean');
    const declineTask = '2424b468fff5dfa723ab2b4862f48cfd';
    let matched = null;
    let active = null;
    let followUp = null;
    const replaced = new Set();
    const windowsMedia = new Set();
    let audioStream = null;
    let latestSpeakDialog = null;
    let requestingNativeSpeech = false;
    let startingNativeStream = false;

    function say(text) {
        requestingNativeSpeech = true;
        latestSpeakDialog = null;
        nativeSpeak.call(Speech.getInstance(), text, false);
    }

    function callStreamStart(method, receiver, args) {
        startingNativeStream = true;
        try {
            return method.call(receiver, ...args);
        } finally {
            startingNativeStream = false;
        }
    }

    function discardAudio(stream) {
        if (stream.receiver) stream.receiver.$dispose();
        stream.receiver = null;
        stream.chunks = [];
    }

    function releaseAudio(stream) {
        if (audioStream !== stream || stream.status !== 'hold') return;
        stream.status = 'pass';
        try {
            callStreamStart(stream.start, stream.receiver, stream.args);
            for (const chunk of stream.chunks) pcm.call(stream.receiver, chunk);
            if (stream.finished) {
                streamFinish.call(stream.receiver);
                audioStream = null;
            }
        } finally {
            discardAudio(stream);
        }
    }

    function startAudio(method, receiver, args, dialog) {
        if (startingNativeStream) return method.call(receiver, ...args);
        if (audioStream && audioStream.status === 'hold') discardAudio(audioStream);
        const stream = {dialog, status: 'pass'};
        audioStream = stream;
        if (replaced.has(dialog)) {
            stream.status = 'drop';
            trace({event: 'device_reply_audio_suppressed'});
            return;
        }
        if (matched && matched.dialog === dialog && !matched.classified && Date.now() - matched.at < 10000) {
            Object.assign(stream, {status: 'hold', start: method, receiver: Java.retain(receiver),
                args, chunks: [], bytes: 0, finished: false});
            setTimeout(() => Java.perform(() => releaseAudio(stream)), 900);
            return;
        }
        return callStreamStart(method, receiver, args);
    }

    function askForSpeech(request) {
        followUp = {...request, promptDialog: null, expires: 0};
        const waiting = followUp;
        say(waiting.prompt);
        setTimeout(function () {
            if (followUp === waiting && waiting.expires === 0) followUp = null;
        }, 12000);
    }

    function requestAnswer(turn) {
        if (active !== turn) return;
        if (turn.route === 'cancel') {
            say(pickPhrase('cancel'));
            return;
        }
        if (turn.route === 'offer') {
            askForSpeech({kind: 'consent', mode: turn.mode, question: turn.question, prompt: turn.prompt});
            return;
        }
        if (!turn.question) {
            const prompt = pickPhrase(turn.mode === 'search' ? 'searchQuestion' : 'modelQuestion');
            askForSpeech({kind: 'query', mode: turn.mode, prompt});
            return;
        }
        const model = configuration.model;
        const payload = {model: model, max_tokens: 220,
            messages: [
                {role: 'system', content: '你是语音助手。请用不超过两句可直接朗读的中文回答，不要读出模型名称。'},
                {role: 'user', content: turn.question}]};
        const searching = turn.mode === 'search';
        const errorPhrase = searching ? 'searchError' : 'modelError';
        const request = Java.retain(searching ? Direct.search(turn.question) : Direct.start(JSON.stringify(payload), configuration.key));
        const lan = configuration.lan;
        if (!searching && lan) Direct.reportModelRequest(lan.host, lan.token);
        trace({event: 'device_request_started', route: turn.route, mode: turn.mode});
        const started = Date.now();
        let waitUntil = null;
        const timer = setInterval(function () {
            Java.perform(function () {
                if (active !== turn) {
                    clearInterval(timer);
                    request.$dispose();
                    return;
                }
                if (!request.finished.value) {
                    if (waitUntil === null && Date.now() - started >= 2200) {
                        say(pickPhrase(searching ? 'searchWait' : 'modelWait'));
                        waitUntil = Date.now() + 4400;
                        trace({event: 'waiting_prompt'});
                    }
                    return;
                }
                if (waitUntil !== null && Date.now() < waitUntil) return;
                clearInterval(timer);
                try {
                    const status = request.status.value;
                    trace({event: 'device_http_result', status: status, error: request.error.value ? String(request.error.value) : null});
                    if (status !== 200) {
                        say(pickPhrase(errorPhrase));
                        return;
                    }
                    if (searching) {
                        const hit = bingResult(String(request.response.value));
                        say(hit ? [pickPhrase('searchAnswer') + hit.title, hit.description].filter(Boolean).join('。') : pickPhrase('searchEmpty'));
                    } else {
                        const json = JSON.parse(String(request.response.value));
                        const reply = json.choices[0].message.content.trim();
                        const id = String(Direct.exchangeId());
                        const at = Date.now();
                        try {
                            Direct.saveExchange(appFiles, at, id, JSON.stringify({
                                id: 'lx04-' + id, at: at / 1000, provider: 'deepseek', model: model,
                                question: turn.question.slice(0, 3000), reply: reply.slice(0, 6000), usage: json.usage,
                            }));
                            syncHistory();
                        } catch (_) {
                            trace({event: 'device_history_write_failed'});
                        }
                        say(pickPhrase('modelAnswer') + reply.replace(/[*#]/g, ''));
                    }
                    trace({event: 'native_answer_requested', route: turn.route});
                } catch (_) {
                    say(pickPhrase(errorPhrase));
                } finally {
                    request.$dispose();
                }
            });
        }, 100);
    }

    function replaceReply(dialog, action) {
        if (replaced.has(dialog)) return;
        replaced.add(dialog);
        if (audioStream && audioStream.dialog === dialog && audioStream.status === 'hold') {
            discardAudio(audioStream);
            audioStream.status = 'drop';
            trace({event: 'device_reply_audio_suppressed'});
        }
        const turn = {dialog, ...action};
        active = turn;
        trace({event: 'device_reply_replaced', route: turn.route});
        setTimeout(function () { replaced.delete(dialog); }, 35000);
        setTimeout(function () {
            Java.perform(function () { requestAnswer(turn); });
        }, 450);
    }

    function offerHelp(dialog, text) {
        const offer = pickPhrase('offer');
        replaceReply(dialog, {route: 'offer', mode: offer.mode, question: matched.text,
            prompt: refusalOpening(text) + '，' + offer.text});
    }

    function routeMedia(dialog, command) {
        const lan = configuration && configuration.lan;
        if (!lan) return false;
        try {
            const reply = Direct.routeMedia(lan.host, lan.token, JSON.stringify(command), command.action === 'search' ? 5800 : 2000);
            const result = reply && JSON.parse(String(reply));
            const accepted = !!(result && result.ok);
            trace({event: 'device_media_route', action: command.action, target: accepted ? 'windows' : 'native',
                status: result && result.status, failure: result && result.failure});
            if (!accepted) return false;
            windowsMedia.add(dialog);
            replaced.add(dialog);
            setTimeout(function () { windowsMedia.delete(dialog); replaced.delete(dialog); }, 35000);
            if (command.action === 'identify') {
                setTimeout(() => Java.perform(() => say('Windows 的 Apple Music 正在播放《' + result.title + '》')), 250);
            }
            return true;
        } catch (_) {
            return false;
        }
    }

    process.implementation = function (instruction) {
        const name = String(instruction.getFullName());
        const visual = replaced.size > 0 && nativeVisualInstruction(name);
        const media = windowsMedia.size > 0 && /^(?:AudioPlayer\.Play|PlaybackController\.)/.test(name);
        if (!visual && !media && name !== 'SpeechRecognizer.RecognizeResult' && name !== 'Template.Toast' && name !== 'SpeechSynthesizer.Speak') {
            return process.call(this, instruction);
        }
        let event;
        try { event = JSON.parse(String(instruction.toString())); }
        catch (error) { return process.call(this, instruction); }
        const header = event.header, payload = event.payload;
        const dialog = header.dialog_id;
        if (media && windowsMedia.has(dialog)) return true;
        if (visual && replaced.has(dialog)) {
            trace({event: 'device_native_visual_suppressed', instruction: name});
            return true;
        }
        if (name === 'SpeechSynthesizer.Speak' && followUp && payload.text === followUp.prompt) {
            followUp.promptDialog = dialog;
        }
        if (name === 'SpeechRecognizer.RecognizeResult' && payload.is_final && dialog && payload.results.length) {
            const text = payload.results[0].text;
            if (text && (!matched || matched.dialog !== dialog)) {
                active = null;
                matched = {dialog, text, at: Date.now(), classified: false};
                latestSpeakDialog = null;
                requestingNativeSpeech = false;
                const pending = followUp && followUp.expires > Date.now() ? followUp : null;
                followUp = null;
                const command = !pending && mediaCommand(text);
                const routed = command && routeMedia(dialog, command);
                const action = !command && configuration && decision(text, pending);
                if (routed) matched.classified = true;
                else if (action) replaceReply(dialog, action);
                else if (command) matched.nativeMedia = true;
            }
        }
        if (name === 'Template.Toast' && configuration && matched && !matched.nativeMedia && matched.dialog === dialog && matched.text === payload.query) {
            const display = payload.display || {};
            const task = (display.full_screen || {}).task;
            if (task === declineTask || DECLINE_TEXT.test(payload.text || '')) {
                offerHelp(dialog, payload.text);
                return true;
            }
        }
        if (name === 'SpeechSynthesizer.Speak') {
            if (configuration && matched && !matched.nativeMedia && !windowsMedia.has(dialog) &&
                dialog === matched.dialog && DECLINE_TEXT.test(payload.text || '')) {
                offerHelp(dialog, payload.text);
            }
            if (replaced.has(dialog)) {
                trace({event: 'device_reply_instruction_suppressed'});
                return true;
            }
            latestSpeakDialog = dialog;
            if (matched && matched.dialog === dialog) matched.classified = true;
            else requestingNativeSpeech = false;
            if (audioStream && audioStream.dialog === dialog) releaseAudio(audioStream);
        }
        return process.call(this, instruction);
    };
    handleMessage.implementation = function (message) {
        const pending = followUp;
        let completedPrompt = false;
        if (pending && pending.expires === 0 && message.what.value === 1002) {
            const data = message.obj.value;
            if (data && TtsPayload.class.isInstance(data)) {
                const tts = Java.cast(data, TtsPayload);
                completedPrompt = !tts.interrupt.value && (String(tts.content.value) === pending.prompt ||
                    (pending.promptDialog && String(tts.id.value) === pending.promptDialog));
            }
        }
        handleMessage.call(this, message);
        if (completedPrompt && followUp === pending && !Mic.getInstance().isMicMute()) {
            pending.expires = Date.now() + 12000;
            Speech.getInstance().setWakeup();
            trace({event: 'follow_up_microphone_opened'});
        }
    };
    streamStart.implementation = function (format, dialog) {
        const recent = matched && Date.now() - matched.at < 10000 ? matched.dialog : null;
        const speechDialog = dialog === null ? latestSpeakDialog || (!requestingNativeSpeech && recent) || null : String(dialog);
        return startAudio(streamStart, this, [format, dialog], speechDialog);
    };
    legacyStreamStart.implementation = function (format) {
        const recent = matched && Date.now() - matched.at < 10000 ? matched.dialog : null;
        const dialog = latestSpeakDialog || (!requestingNativeSpeech && recent) || null;
        return startAudio(legacyStreamStart, this, [format], dialog);
    };
    pcm.implementation = function (bytes) {
        const stream = audioStream;
        if (stream && stream.status === 'drop') return;
        if (stream && stream.status === 'hold') {
            stream.bytes += bytes.length;
            if (stream.bytes <= 96000) {
                stream.chunks.push(Java.array('byte', Array.from(bytes)));
                return;
            }
            releaseAudio(stream);
        }
        return pcm.call(this, bytes);
    };
    streamFinish.implementation = function () {
        if (audioStream && audioStream.status === 'hold') {
            audioStream.finished = true;
            return;
        }
        const dropped = audioStream && audioStream.status === 'drop';
        audioStream = null;
        if (dropped) return;
        return streamFinish.call(this);
    };
    trace({event: 'device_hook_ready', installation: configuration && configuration.installation});
});
