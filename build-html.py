# Builds dist/AR-Volleyball.html – the whole game in one self-contained file.
import re, base64, subprocess, os
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.join(here, 'public') + '/'
subprocess.run(['npx', 'esbuild', 'public/js/main.js', '--bundle', '--format=iife', '--target=es2020',
                '--alias:three=./public/vendor/three.module.min.js', '--outfile=dist/bundle.js', '--log-level=warning'], cwd=here, check=True)
html = open(root + 'index.html').read()
css = open(root + 'css/style.css').read(); js = open(os.path.join(here, 'dist/bundle.js')).read(); peer = open(root + 'vendor/peerjs.min.js').read()
icon = base64.b64encode(open(root + 'icon.svg', 'rb').read()).decode()
esc = lambda s: re.sub(r'</(script)', r'<\\/\1', s, flags=re.I)
html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', '')
html = html.replace('<link rel="icon" href="icon.svg" type="image/svg+xml">', f'<link rel="icon" href="data:image/svg+xml;base64,{icon}">')
html = html.replace('<link rel="stylesheet" href="css/style.css">', f'<style>\n{css}\n</style>')
html = html.replace('<script type="importmap">{ "imports": { "three": "./vendor/three.module.min.js" } }</script>\n', '')
html = html.replace('<script src="vendor/peerjs.min.js" defer></script>', f'<script>\n{esc(peer)}\n</script>')
html = html.replace('<script type="module" src="js/main.js"></script>', f'<script>\n{esc(js)}\n</script>')
open(os.path.join(here, 'dist/AR-Volleyball.html'), 'w').write(html)
os.remove(os.path.join(here, 'dist/bundle.js'))
print('dist/AR-Volleyball.html', len(html) // 1024, 'KB')
