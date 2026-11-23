#!/system/bin/sh

home=/data/local/tmp/lx04-ai
if [ "$(id -u)" != "0" ]; then
    echo root-unavailable
    exit 1
fi
if [ ! -x "$home/frida-inject" ] || [ ! -s "$home/device-voice.sh" ] || [ ! -s "$home/program.js" ]; then
    echo not-installed
    exit 0
fi

umask 077
(
    if ! flock -n 9; then
        echo startup-pending
        exit 0
    fi
    if [ ! -f "$home/enabled" ]; then
        echo disabled
        exit 0
    fi
    if [ -s "$home/supervisor.pid" ]; then
        pid=$(cat "$home/supervisor.pid")
        if grep -a -q "$home/device-voice.sh" "/proc/$pid/cmdline" 2>/dev/null; then
            echo already-running
            exit 0
        fi
        rm -f "$home/supervisor.pid"
    fi
    nohup setsid /system/bin/sh "$home/device-voice.sh" </dev/null >"$home/supervisor.log" 2>&1 9>&- &
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
        if [ -s "$home/supervisor.pid" ]; then
            echo started
            exit 0
        fi
        sleep 0.2
    done
    echo start-failed
    exit 1
) 9>"$home/start.lock"
