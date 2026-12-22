"""Download the webcam photos the site's demo is computed from.

They come from the "Database of Webcam Photos Recorded in Videoconference-like
Settings" by Schmitz, Sloan and Einhäuser (CC BY 4.0,
https://doi.org/10.5281/zenodo.6045494). The whole set is 9.8 GB, so this reads
single pictures out of the remote zip files: day one, head positions 0 to 4,
all 21 dots, for each of the eight people.

    python demo/get_photos.py [person ...]

If Python reports CERTIFICATE_VERIFY_FAILED on a Mac, put
SSL_CERT_FILE=/etc/ssl/cert.pem before the command.
"""

import http.client
import io
import struct
import sys
import time
import urllib.request
import zipfile
import zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HOME = Path(__file__).resolve().parent.parent / "datasets/webcam-photos"
URL = "https://zenodo.org/api/records/6045494/files/P{}.zip/content"
HEADS, DOTS = range(5), range(21)


def fetch(url, start, end):
    """Bytes start to end (not included), asking again when the line drops."""
    for wait in (1, 3, 9, 27, 0):
        try:
            ask = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end - 1}"})
            with urllib.request.urlopen(ask, timeout=60) as reply:
                if reply.status != 206:
                    raise OSError("the server ignored the range")
                data = reply.read()
                if len(data) != end - start:
                    raise OSError("the reply was cut short")
                return data, int(reply.headers["Content-Range"].split("/")[1])
        except (OSError, http.client.HTTPException) as error:
            if not wait:
                raise
            print("  again:", error, file=sys.stderr)
            time.sleep(wait)


def contents(url):
    """The zip's list of files, read from its end."""
    size = fetch(url, 0, 1)[1]
    end = fetch(url, size - 200_000, size)[0]
    listing = zipfile.ZipFile(io.BytesIO(end))
    # The listing thinks the file starts where our piece does.
    shift = size - 200_000
    return {item.filename: (item.header_offset + shift, item.compress_size, item.compress_type) for item in listing.infolist()}


def save(url, start, size, packed, path):
    data = fetch(url, start, start + 30 + 500 + size)[0]
    name, extra = struct.unpack("<HH", data[26:30])
    picture = data[30 + name + extra:][:size]
    if packed:
        picture = zlib.decompress(picture, -15)
    if not picture.startswith(b"\x89PNG") or not picture.endswith(b"IEND\xaeB`\x82"):
        raise ValueError(f"{path.name} did not arrive whole")
    part = path.with_suffix(".part")  # so that stopping halfway cannot leave half a picture
    part.write_bytes(picture)
    part.rename(path)


def main(people):
    with ThreadPoolExecutor(8) as pool:
        for person in people:
            url, folder = URL.format(person), HOME / str(person)
            folder.mkdir(parents=True, exist_ok=True)
            names = [f"{person}_{head}_{dot}.png" for head in HEADS for dot in DOTS]
            missing = [name for name in names if not (folder / name).exists()]
            if missing:
                listing = contents(url)
                jobs = [pool.submit(save, url, *listing[f"P{person}/T1/{name}"], folder / name)
                        for name in missing]
                for job in jobs:
                    job.result()
            print(f"person {person}: {len(names)} photos", flush=True)


if __name__ == "__main__":
    main([int(word) for word in sys.argv[1:]] or range(1, 9))
