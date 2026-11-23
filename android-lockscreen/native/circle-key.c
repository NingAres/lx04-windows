#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/input.h>
#include <linux/uinput.h>
#include <poll.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include <sys/file.h>
#include <sys/ioctl.h>
#include <time.h>
#include <unistd.h>

static long long milliseconds(void) {
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return now.tv_sec * 1000LL + now.tv_nsec / 1000000;
}

static int open_buttons(void) {
    for (int index = 0; index < 64; index++) {
        char path[32];
        char name[80] = {0};
        snprintf(path, sizeof(path), "/dev/input/event%d", index);
        int buttons = open(path, O_RDONLY | O_CLOEXEC);
        if (buttons < 0) continue;
        if (ioctl(buttons, EVIOCGNAME(sizeof(name)), name) >= 0
                && strcmp(name, "mtk-pmic-keys") == 0) {
            return buttons;
        }
        close(buttons);
    }
    errno = ENODEV;
    return -1;
}

static int open_virtual_buttons(void) {
    int output = open("/dev/uinput", O_WRONLY | O_CLOEXEC);
    if (output < 0) return -1;
    struct uinput_user_dev device = {
        .name = "LX04 circle key relay", .id = {.bustype = BUS_HOST, .version = 1}
    };
    if (ioctl(output, UI_SET_EVBIT, EV_KEY) < 0
            || ioctl(output, UI_SET_KEYBIT, KEY_HOMEPAGE) < 0
            || ioctl(output, UI_SET_KEYBIT, KEY_POWER) < 0
            || ioctl(output, UI_SET_KEYBIT, KEY_VOLUMEDOWN) < 0
            || write(output, &device, sizeof(device)) != sizeof(device)
            || ioctl(output, UI_DEV_CREATE) < 0) {
        close(output);
        return -1;
    }
    return output;
}

static bool send_key(int output, unsigned short code, int value) {
    struct input_event events[] = {
        {.type = EV_KEY, .code = code, .value = value},
        {.type = EV_SYN, .code = SYN_REPORT}
    };
    return write(output, events, sizeof(events)) == sizeof(events);
}

static bool backlight_is_off(void) {
    int backlight = open("/sys/class/leds/lcd-backlight/brightness", O_RDONLY | O_CLOEXEC);
    if (backlight < 0) return false;
    char brightness;
    ssize_t size = read(backlight, &brightness, 1);
    close(backlight);
    return size == 1 && brightness == '0';
}

static int relay_buttons(int buttons, int output) {
    const int long_press_ms = 650;
    long long deadline = 0;
    bool power_forwarded = false;
    struct pollfd input = {.fd = buttons, .events = POLLIN};

    for (;;) {
        int remaining = deadline ? (int)(deadline - milliseconds()) : -1;
        if (deadline && remaining <= 0) {
            if (!send_key(output, KEY_POWER, 1)) return -1;
            power_forwarded = true;
            deadline = 0;
            continue;
        }
        int ready = poll(&input, 1, remaining);
        if (!ready || (ready < 0 && errno == EINTR)) continue;
        if (ready < 0 || !(input.revents & POLLIN)) return -1;

        struct input_event event;
        if (read(buttons, &event, sizeof(event)) != sizeof(event)) return -1;
        if (event.type != EV_KEY) continue;
        if (event.code == KEY_VOLUMEDOWN) {
            if (!send_key(output, event.code, event.value)) return -1;
        } else if (event.code == KEY_POWER && event.value == 1) {
            if (backlight_is_off()) {
                if (!send_key(output, KEY_POWER, 1)) return -1;
                power_forwarded = true;
            } else {
                deadline = milliseconds() + long_press_ms;
            }
        } else if (event.code == KEY_POWER && event.value == 0) {
            if (power_forwarded) {
                if (!send_key(output, KEY_POWER, 0)) return -1;
            } else if (deadline) {
                if (!send_key(output, KEY_HOMEPAGE, 1)
                        || !send_key(output, KEY_HOMEPAGE, 0)) return -1;
            }
            power_forwarded = false;
            deadline = 0;
        }
    }
}

int main(void) {
    int lock = open("/data/local/tmp/lx04-circle-key.lock", O_CREAT | O_RDWR | O_CLOEXEC, 0600);
    if (lock < 0 || flock(lock, LOCK_EX | LOCK_NB) < 0) {
        perror("lock circle key relay");
        return 1;
    }
    int buttons = open_buttons();
    int output = open_virtual_buttons();
    if (buttons < 0 || output < 0) {
        perror("open circle key devices");
        return 1;
    }
    // Let Android register the virtual device before taking the hardware device.
    usleep(500000);
    if (ioctl(buttons, EVIOCGRAB, 1) < 0) {
        perror("grab circle key device");
        return 1;
    }
    fprintf(stderr, "circle key relay ready\n");
    relay_buttons(buttons, output);
    perror("circle key relay stopped");
    return 1;
}
