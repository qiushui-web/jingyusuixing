from pathlib import Path
from sys import argv
from zipfile import ZIP_DEFLATED, ZipFile


output, root, *entries = argv[1:]
root = Path(root)

with ZipFile(output, 'w', compression=ZIP_DEFLATED, compresslevel=6) as archive:
    for entry in entries:
        source = root / entry
        files = sorted(path for path in source.rglob('*') if path.is_file()) if source.is_dir() else [source]
        for file in files:
            archive.write(file, file.relative_to(root).as_posix())
