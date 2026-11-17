#!/usr/bin/env python3
"""
在 Linux 桌面上，用系统凭证库（Secret Service / GNOME Keyring）里 zhihu-cli 保存的 Access Secret
临时运行一个命令：密钥只放进子进程的环境变量 ZHIHU_ACCESS_SECRET，不打印、不写文件、不进命令行参数。

用法：python3 scripts/with-keyring-secret.py -- <命令> [参数...]
例：  python3 scripts/with-keyring-secret.py -- env KANSHAN_MODE=live node dist/index.js

- 只读取属性为 service=zhihu-cli、username=access-secret 的那一项（zhihu-cli auth set 写入的位置）；
- 凭证库被锁定时不尝试解锁，直接退出并提示（需要用户在桌面会话里解锁）；
- 依赖系统自带的 PyGObject（python3-gi，Gio）；同一条 D-Bus 连接上完成 OpenSession + GetSecrets；
- 只适合开发机联调。部署环境请用 Secret Manager / 仅本人可读的环境文件注入 ZHIHU_ACCESS_SECRET。
"""
import os
import sys

DEST = "org.freedesktop.secrets"
SERVICE_PATH = "/org/freedesktop/secrets"
SERVICE_IFACE = "org.freedesktop.Secret.Service"


def read_secret() -> str:
    try:
        from gi.repository import Gio, GLib
    except ImportError:
        raise SystemExit("需要 PyGObject（python3-gi）才能读取系统凭证库") from None

    try:
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)

        def call(method: str, params, reply: str):
            return bus.call_sync(DEST, SERVICE_PATH, SERVICE_IFACE, method, params, GLib.VariantType.new(reply), Gio.DBusCallFlags.NONE, 10_000, None)

        unlocked, locked = call("SearchItems", GLib.Variant("(a{ss})", ({"service": "zhihu-cli", "username": "access-secret"},)), "(aoao)").unpack()
        if not unlocked:
            if locked:
                raise SystemExit("凭证库已锁定：请在桌面会话中解锁“登录”密钥环（例如打开“密码和密钥”应用），再重试")
            raise SystemExit("凭证库里没有 zhihu-cli 的 Access Secret：请先运行 zhihu-cli auth set --secret-stdin")
        _, session = call("OpenSession", GLib.Variant("(sv)", ("plain", GLib.Variant("s", ""))), "(vo)").unpack()
        secrets = call("GetSecrets", GLib.Variant("(aoo)", ([unlocked[0]], session)), "(a{o(oayays)})").unpack()[0]
        _, _, value, _ = secrets[unlocked[0]]
        text = bytes(value).rstrip(b"\x00").decode("utf-8").strip()
    except GLib.Error as e:
        # 只输出错误域与代码，不输出任何返回内容
        raise SystemExit(f"Secret Service 调用失败：{GLib.quark_to_string(e.domain)}:{e.code}") from None
    except UnicodeDecodeError:
        raise SystemExit("无法解析凭证内容（不显示原文）") from None
    if not text:
        raise SystemExit("凭证为空")
    return text


def main() -> None:
    argv = sys.argv[1:]
    if argv and argv[0] == "--":
        argv = argv[1:]
    if not argv:
        raise SystemExit(__doc__)
    env = dict(os.environ)
    env["ZHIHU_ACCESS_SECRET"] = read_secret()
    os.execvpe(argv[0], argv, env)


if __name__ == "__main__":
    main()
