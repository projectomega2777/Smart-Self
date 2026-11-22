import os, sys

base = r'D:\piyush workspace\src'
hits = []
for root, dirs, files in os.walk(base):
    dirs[:] = [d for d in dirs if not d.startswith('.')]
    for fname in files:
        if fname.endswith(('.tsx', '.ts', '.css')):
            fpath = os.path.join(root, fname)
            try:
                with open(fpath, 'r', errors='ignore') as fh:
                    content = fh.read()
                    low = content.lower()
                    if any(kw in low for kw in ['font', 'text-', 'typography']):
                        hits.append((fpath, len(content), low[:200]))
            except:
                pass

for p, s, preview in hits[:30]:
    print(f'{p} ({s} chars)')
    # print first relevant snippet
    for kw in ['font-family', 'font-size', 'font-weight', 'line-height', 'text-', 'kirana', 'color']:
        if kw in low:
            idx = low.find(kw)
            print(f'  ...{preview[max(0,idx-20):idx+80]}...')
            break
    else:
        print('  no keyword match')
    print()