#!/usr/bin/env python3
"""Build gui/index.html and gui/report_template.html from the parts in gui/src/.

Run after editing anything in gui/src/:  python3 gui/src/build.py
Both outputs are single offline HTML files (all CSS, JS and the icon inline).
"""
import base64
import pathlib

SRC = pathlib.Path(__file__).resolve().parent
OUT = SRC.parent


def read(name):
    return (SRC / name).read_text()


def with_icon(page):
    icon = base64.b64encode(read("icon.svg").encode()).decode()
    link = f'<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,{icon}">'
    return page.replace('<meta name="viewport" content="width=device-width, initial-scale=1">',
                        '<meta name="viewport" content="width=device-width, initial-scale=1">\n' + link, 1)


base = read("base.html")

# the app
app = base.replace("<title>Page title</title>", "<title>PROLEAD GUI</title>")
app = app.replace('content="One sentence on what this page is for."',
                  'content="Local GUI for PROLEAD: run targets, edit configs, read results, schematic, compare runs, '
                  'waveforms and a sign-off report."')
app = app.replace("/* ===== page css ===== */", "/* ===== page css ===== */\n" + read("app.css"))
i = app.index("<body>") + len("<body>")
j = app.index("<script>", i)
app = app[:i] + "\n" + read("app_body.html") + app[j:]
app = app.replace("/* ===== layer js, then page scripts ===== */",
                  "\n".join(read(f) for f in ("app.js", "schematic.js", "compare.js", "waves.js")))
(OUT / "index.html").write_text(with_icon(app))

# the sign-off report template ({{...}} filled in by server.py)
rep = base.replace("<title>Page title</title>", "<title>PROLEAD sign-off</title>")
rep = rep.replace('content="One sentence on what this page is for."',
                  'content="PROLEAD results of every target, with the expected verdicts."')
rep = rep.replace('<div class="brand">Short name</div>', '<div class="brand">PROLEAD sign-off</div>')
rep = rep.replace("/* ===== page css ===== */", "/* ===== page css ===== */\n"
                  ".sub{font:12.5px var(--f-head);color:var(--muted)}\n"
                  "td.res-ok{color:var(--green);font-weight:700;white-space:nowrap}"
                  "td.res-bad{color:var(--red);font-weight:700;white-space:nowrap}\n"
                  "td code{font-size:12.5px}\n.wrap{max-width:1500px}\n.lede code,li code{overflow-wrap:anywhere}")
i = rep.index('<header class="hero">')
j = rep.index("</main>")
rep = rep[:i] + read("report_body.html") + rep[j:]
(OUT / "report_template.html").write_text(with_icon(rep))
print("built gui/index.html and gui/report_template.html")
