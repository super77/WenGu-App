#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
改数据仓的登录密码。

    python tools/set-pin.py 8317          # 改成 8317
    python tools/set-pin.py               # 不加参数：随机生成一个
    python tools/set-pin.py --check 8317  # 只校验，不改

改完所有设备上已登录的令牌都会失效，得重新输一次密码。
数据目录默认是项目里的 data/，也可以用 WENGU_DATA_DIR 指到别处。
"""

import importlib.util
import os
import re
import secrets
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

# 复用服务里的哈希与存储逻辑，别另写一套
# （导入时先把 argv 藏起来：wengu-hub.py 顶层会读 sys.argv[1] 当端口）
_argv = sys.argv
sys.argv = [_argv[0]]
spec = importlib.util.spec_from_file_location('wengu_hub', os.path.join(HERE, 'wengu-hub.py'))
hub = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hub)
sys.argv = _argv


def main():
    args = [a for a in sys.argv[1:]]
    if args and args[0] == '--check':
        pin = (args[1] if len(args) > 1 else '').strip()
        ok = hub.check_pin(pin)
        print('密码正确' if ok else '密码不对')
        return 0 if ok else 1

    pin = (args[0] if args else '').strip()
    if not pin:
        pin = ''.join(secrets.choice('0123456789') for _ in range(6))
        print('随机生成了一个：%s' % pin)
    if not re.fullmatch(r'\d{%d,%d}' % (hub.PIN_MIN, hub.PIN_MAX), pin):
        print('密码要是 %d-%d 位数字' % (hub.PIN_MIN, hub.PIN_MAX))
        return 2

    hub.set_pin(pin)
    try:
        with open(hub.PIN_FILE, 'w', encoding='utf-8') as f:
            f.write(pin + '\n')
    except Exception:
        pass
    print('已改成：%s' % pin)
    print('库：%s' % hub.DB_FILE)
    print('旧令牌已全部作废，各设备要重新输一次密码。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
