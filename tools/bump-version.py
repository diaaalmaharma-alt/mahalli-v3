#!/usr/bin/env python3
"""يرفع رقم الإصدار في كل الملفات معاً. شغّله بعد أي تعديل على js أو css:  python3 tools/bump-version.py"""
import pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
html = root / 'index.html'
new = str(int(re.search(r'name="app-version" content="(\d+)"', html.read_text('utf-8')).group(1)) + 1)
def sub(path, pattern, count):
    text, n = re.subn(pattern, lambda m: m.group(1) + new + m.group(2), path.read_text('utf-8'))
    assert n == count, f'{path}: {n} != {count}'
    path.write_text(text, 'utf-8')
sub(html, r'(name="app-version" content=")\d+(")', 1)
sub(html, r'(\?v=)\d+(")', 3)
sub(root / 'js/app.js', r"(APP_VERSION = ')\d+(')", 1)
sub(root / 'js/strings.js', r"(STRINGS_VERSION = ')\d+(')", 1)
sub(root / 'css/style.css', r'(--v:")\d+(")', 1)
print('version', new)
