"""Package only the built Next.js dashboard, without runtime credentials or data."""
from pathlib import Path
import zipfile

root = Path('.next')
required = [root / 'BUILD_ID', root / 'server/app-paths-manifest.json', root / 'static']
if not all(path.exists() for path in required):
    raise SystemExit('Production build is incomplete')

with zipfile.ZipFile('dashboard-build.zip', 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    for path in root.rglob('*'):
        if not path.is_file():
            continue
        relative = path.relative_to(root)
        if relative.parts[0] in ('cache', 'standalone') or path.suffix in ('.map', '.pem', '.key') or '.env' in path.name:
            continue
        archive.write(path, (Path('.next') / relative).as_posix())

with zipfile.ZipFile('dashboard-build.zip') as archive:
    if archive.testzip() is not None:
        raise SystemExit('Build archive failed its integrity check')

print('Packaged build', (root / 'BUILD_ID').read_text().strip())
