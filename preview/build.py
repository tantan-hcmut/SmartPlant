"""Assemble GitHub Pages from the same UI files shipped with SmartPlant."""

import argparse
from base64 import b64decode
import re
from pathlib import Path
from shutil import copyfile


ROOT = Path(__file__).resolve().parents[1]
PREVIEW = ROOT / "preview"
APPS = {
    "firmware": ROOT / "firmware/data",
    "gateway": ROOT / "gateway/web",
}
NOTICE = """<aside class="preview-notice" aria-label="Chế độ xem thử">
  <a href="../">← Hai bản xem thử</a>
  <span><strong>Dữ liệu mẫu.</strong> Thao tác chỉ có hiệu lực trong trang này.</span>
</aside>"""
HEAD = """  <meta http-equiv="Content-Security-Policy"
        content="default-src 'self'; connect-src 'none'; img-src 'self' data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; form-action 'none'; base-uri 'none'">
  <link rel="icon" href="../favicon.png">
  <link rel="stylesheet" href="../preview.css">
  <script src="../demo.js"></script>
  <script src="./demo.js"></script>
"""


def patch(source, old, new, expected=1):
    if source.count(old) != expected:
        raise ValueError(f"UI preview needs updating for {old!r}")
    return source.replace(old, new)


def build(destination):
    destination.mkdir(parents=True, exist_ok=True)
    for name in ("index.html", "preview.css", "demo.js"):
        copyfile(PREVIEW / name, destination / name)
    (destination / ".nojekyll").touch()
    logo_page = (APPS["firmware"] / "index.html").read_text(encoding="utf-8")
    logo = re.search(r'src="data:image/png;base64,([^"]+)"', logo_page)
    if not logo:
        raise ValueError("Firmware logo is missing")
    (destination / "favicon.png").write_bytes(b64decode(logo[1]))
    for app, source in APPS.items():
        target = destination / app
        target.mkdir(exist_ok=True)
        for file in source.iterdir():
            if file.suffix in {".html", ".js", ".css"}:
                copyfile(file, target / file.name)
        copyfile(PREVIEW / f"{app}.js", target / "demo.js")
        html = (target / "index.html").read_text(encoding="utf-8")
        html = patch(html, "  <title>", HEAD + "  <title>")
        html = patch(html, "<main", "<main")  # Detect a missing or duplicate main landmark.
        main_end = html.index(">", html.index("<main")) + 1
        html = html[:main_end] + "\n" + NOTICE + html[main_end:]
        for attr, name in (("href", "styles.css"), ("src", "script.js")):
            root = "/web/" if app == "gateway" else "/"
            html = patch(html, f'{attr}="{root}{name}"', f'{attr}="./{name}"')
        (target / "index.html").write_text(html, encoding="utf-8")
        script = target / "script.js"
        code = script.read_text(encoding="utf-8")
        if app == "firmware":
            code = patch(code, "return onSetup || onLan;", "return onSetup || onLan || Boolean(window.SmartPlantDemo);")
            code = patch(code, 'address.href = "http://" + lanIp + "/";', 'address.removeAttribute("href");')
            code = patch(code, "new XMLHttpRequest()", "new SmartPlantDemo.Upload()")
            code = patch(code, "recordSample(readings, sampleReceivedAt);",
                         "if (!chartSamples.length) {\n"
                         "    chartSamples.push(...SmartPlantDemo.firmwareHistory);\n"
                         "    lastSampleTime = chartSamples.at(-1).time;\n"
                         "  }\n"
                         "  recordSample(readings, sampleReceivedAt);")
        else:
            code = patch(code, 'location.assign("/api/', 'SmartPlantDemo.download("/api/', 2)
        script.write_text(code, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    build(parser.parse_args().destination)
