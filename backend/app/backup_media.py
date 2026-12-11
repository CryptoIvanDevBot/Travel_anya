"""Read and replace the image collection while the API is stopped."""
import os
import re
import shutil
import sys
import tarfile
import tempfile
from pathlib import Path

directory = Path(os.environ.get("UPLOAD_DIR", "/data/photos"))
filename = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?:\.thumb)?\.webp")

def export():
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as archive:
        for path in sorted(directory.iterdir()):
            if path.is_file() and not path.is_symlink() and filename.fullmatch(path.name):
                archive.add(path, arcname=path.name, recursive=False)

def consume(mode):
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        expected = set()
        with tarfile.open(fileobj=sys.stdin.buffer, mode="r|") as archive:
            for entry in archive:
                if not entry.isfile() or not filename.fullmatch(entry.name) or entry.name in expected or entry.size > 20_000_000:
                    raise ValueError("Некорректный архив фотографий")
                expected.add(entry.name)
                with archive.extractfile(entry) as source, open(Path(temp) / entry.name, "xb") as target:
                    shutil.copyfileobj(source, target)
        if mode == "restore":
            for name in expected:
                (Path(temp) / name).replace(directory / name)
            for path in directory.iterdir():
                if filename.fullmatch(path.name) and path.name not in expected:
                    path.unlink()

if __name__ == "__main__":
    mode = sys.argv[1]
    if mode == "export":
        export()
    elif mode in {"check", "restore"}:
        consume(mode)
    else:
        raise SystemExit("Используйте export, check или restore")
