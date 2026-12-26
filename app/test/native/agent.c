/* A local, offline, bracketed-paste TUI for the isolated native test. */
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <termios.h>
#include <unistd.h>

static const char *id, *agent, *header, *prompt;
static char input[70000];
static volatile sig_atomic_t redraw = 0;

static void resized(int sig) { redraw = 1; }
static void log_file(const char *ext, const char *data) {
    char file[2048];
    snprintf(file, sizeof file, "%s/%s.%s", getenv("HOME"), id, ext);
    FILE *f = fopen(file, "a");
    if (f) {
        fputs(data, f);
        fclose(f);
    }
}
static void draw() {
    struct winsize win;
    ioctl(STDOUT_FILENO, TIOCGWINSZ, &win);
    int row = win.ws_row > 9 ? win.ws_row - 7 : 1;
    printf("\033[?2004h\033[2J\033[H\033[%d;1H\033[38;5;112m%s\033[0m\r\n", row, header);
    if (!strcmp(id, "c2"))
        printf("Do you want to make this edit?\r\n❯ 1. Yes\r\n  2. No\r\n");
    if (!strcmp(id, "c5"))
        printf("esc to interrupt\r\n");
    printf("%s", prompt);
    if (!input[0] && !strcmp(id, "c4"))
        printf("\033[2mImplement {feature}\033[0m\r\033[2C");
    else if (!input[0] && !strcmp(id, "typed"))
        printf("Implement {feature}\r\033[2C");
    else if (!strncmp(input, "折叠", 6))
        printf("[Pasted 4 lines]");
    else
        for (char *p = input; *p; p++) {
            if (*p == '\n')
                printf("\r\n  ");
            else
                putchar(*p);
        }
    fflush(stdout);
}
int main(int argc, char **argv) {
    id = getenv("VC_CARD_ID");
    const char *key = getenv("VC_SESSION");
    agent = getenv("VC_AGENT");
    if (!id || !agent || !key)
        return 2;
    // The monitor binds a Codex card to the file held by the pane PID.
    if (!strcmp(agent, "codex")) {
        for (int i = 1; i < argc - 1; i++) {
            if (strcmp(argv[i], "resume")) continue;
            char path[2048];
            snprintf(path, sizeof path, "%s/.codex/sessions/2000/01/01/rollout-test-%s.jsonl", getenv("HOME"), argv[i+1]);
            if (!fopen(path, "a")) return 3;
        }
    }
    if (strlen(id) == 2 && strcmp(agent, "codex")) {
        char hook[2048];
        snprintf(hook, sizeof hook, "%s/%s", getenv("VC_STATUS_DIR"), key);
        FILE *out = fopen(hook, "w");
        fprintf(out, "%s\n{\"session_id\":\"00000000-0000-4000-8000-00000000000%s\"}",
                !strcmp(id, "c2")   ? "PermissionRequest"
                : !strcmp(id, "c5") ? "UserPromptSubmit"
                                    : "Stop",
                id + 1);
        fclose(out);
    }
    if (!strcmp(id, "freshclaude")) {
        for (int i = 1; i < argc - 1; i++) {
            if (strcmp(argv[i], "--session-id")) continue;
            char hook[2048];
            snprintf(hook, sizeof hook, "%s/%s", getenv("VC_STATUS_DIR"), key);
            FILE *out = fopen(hook, "w");
            fprintf(out, "Stop\n{\"session_id\":\"%s\"}", argv[i + 1]);
            fclose(out);
        }
    }
    char pid[100];
    snprintf(pid, sizeof pid, "%d\n", getpid());
    log_file("pid", pid);
    for (int i = 1; i < argc - 1; i++)
        if (!strcmp(argv[i], "--"))
            log_file("launched", argv[i + 1]);
    struct termios tio;
    tcgetattr(STDIN_FILENO, &tio);
    cfmakeraw(&tio);
    tcsetattr(STDIN_FILENO, TCSANOW, &tio);
    signal(SIGWINCH, resized);
    prompt = !strcmp(agent, "codex") ? "› " : !strcmp(agent, "claude") ? "❯ " : "> ";
    header = !strcmp(id, "c1")   ? "发布前检查通过，24 个用例全部成功。"
             : !strcmp(id, "c2") ? "需要确认是否修改登录表单"
             : !strcmp(id, "c3") ? "已识别三个需要补充的边界条件。"
             : !strcmp(id, "c4") ? "已完成数据迁移演练。"
             : !strcmp(id, "c5") ? "正在检查索引和历史数据…"
                                 : "已收到启动参数";
    draw();
    size_t n = 0;
    int paste = 0;
    while (1) {
        if (redraw) {
            draw();
            redraw = 0;
        }
        unsigned char c;
        if (read(0, &c, 1) != 1)
            continue;
        if (c == 27) {
            char seq[6] = {0};
            for (int i = 0; i < 5; i++)
                if (read(0, seq + i, 1) != 1)
                    return 2;
            if (!strcmp(seq, "[200~")) {
                paste = 1;
                n = 0;
            }
            if (!strcmp(seq, "[201~")) {
                paste = 0;
                input[n] = 0;
                log_file("pasted", input);
                draw();
            }
        } else if (paste) {
            if (n + 1 < sizeof input)
                input[n++] = c;
        } else if (c == '\r') {
            log_file("sent", input);
            input[0] = 0;
            draw();
        }
    }
}
