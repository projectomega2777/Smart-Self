import os, re, sys

base = r'D:\piyush workspace'
total = 0
results = []
for root, dirs, files in os.walk(base):
    dirs[:] = [d for d in dirs if not d.startswith('.')]
    for fname in files:
        if fname.endswith(('.tsx', '.ts', '.json', '.md', '.css', '.html', '.js')):
            fpath = os.path.join(root, fname)
            try:
                with open(fpath, 'r', errors='ignore') as fh:
                    content = fh.read()
                    matches = re.findall(r'KiranaAssist', content)
                    if matches:
                        total += len(matches)
                        rel = os.path.relpath(fpath, base)
                        results.append((rel, len(matches)))
            except:
                pass

for r, c in results:
    print(f'{c:3d}  {r}')
print(f'\nTotal: {total}')