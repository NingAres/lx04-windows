#!/system/bin/sh

state=/data/local/tmp/lx04-night-active
prefs=/data/user/0/com.xiaomi.micolauncher/shared_prefs/com.xiaomi.micolauncher_preferences.xml

night_action() {
    if [ "$1" = true ]; then
        if [ "$2" = Awake ]; then
            if [ "$3" = no ] || [ "$4" -ge 120000 ]; then
                echo sleep
            fi
        elif [ "$2" = Asleep ] && [ "$3" = no ]; then
            echo remember
        fi
    elif [ "$1" = false ] && [ "$3" = yes ]; then
        if [ "$2" = Asleep ]; then
            echo wake
        elif [ "$2" = Awake ]; then
            echo clear
        fi
    fi
}

while :; do
    mode=$(sed -n 's/.*<boolean name="sleep_status" value="\([^"]*\)".*/\1/p' "$prefs" 2>/dev/null)
    remembered=no
    if [ -f "$state" ]; then remembered=yes; fi
    if [ "$mode" = true ] || { [ "$mode" = false ] && [ "$remembered" = yes ]; }; then
        power=$(timeout 4 dumpsys power)
        wakefulness=$(printf '%s\n' "$power" | sed -n 's/^ *mWakefulness=//p')
        idle=$(printf '%s\n' "$power" | sed -n 's/^ *mLastUserActivityTime=.*(\([0-9][0-9]*\) ms ago).*/\1/p')
        no_lights=$(printf '%s\n' "$power" | sed -n 's/^ *mLastUserActivityTimeNoChangeLights=.*(\([0-9][0-9]*\) ms ago).*/\1/p')
        if [ -n "$no_lights" ] && [ "$no_lights" -lt "${idle:-0}" ]; then idle=$no_lights; fi
        case $(night_action "$mode" "$wakefulness" "$remembered" "${idle:-0}") in
            sleep)
                if timeout 8 input keyevent 223; then touch "$state"; fi
                ;;
            remember) touch "$state" ;;
            wake)
                if timeout 8 input keyevent 224; then rm -f "$state"; fi
                ;;
            clear) rm -f "$state" ;;
        esac
    fi
    sleep 2
done
