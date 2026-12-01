#!/usr/bin/env python3
"""PROLEAD GUI: a small local web server around synth.sh and PROLEAD.

Usage:  python3 gui/server.py [--project example] [--port 8765] [--no-open]
Then open http://127.0.0.1:8765 (it opens by itself unless --no-open).

A project is a folder with targets.json, configs/<target>.json, rtl/ and synth.sh (see example/).
The scripts stay the source of truth: the GUI reads and writes the same targets.json and
configs/*.json, runs the same synth.sh and the same PROLEAD command as run.sh, and writes
results to the same results/<target>/ folders. Python standard library only. Listens on
127.0.0.1 only.

MIT License. Not affiliated with the PROLEAD authors.
"""

import argparse
import datetime as dt
import hashlib
import html
import json
import os
import queue
import re
import shutil
import subprocess
import threading
import time
import urllib.request
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

GUI = Path(__file__).resolve().parent
def default_project():
    """$PROLEAD_PROJECT, else the current folder, the folder above gui/ or ../example, whichever
    first has a targets.json."""
    if os.environ.get("PROLEAD_PROJECT"):
        return Path(os.environ["PROLEAD_PROJECT"]).resolve()
    for p in (Path.cwd(), GUI.parent, GUI.parent / "example"):
        if (p / "targets.json").exists():
            return p.resolve()
    return GUI.parent.resolve()


LAB = default_project()
PL = Path(os.environ.get("PROLEAD_HOME", Path.home() / "tools/PROLEAD"))
LIB_JSON = Path(os.environ.get("PROLEAD_LIBRARY", PL / "libs/custom.json"))
LIB_NAME = os.environ.get("PROLEAD_LIBRARY_NAME", "custom")
SCHEMA = PL / "prolead_config.schema.json"
NAME_RE = re.compile(r"^[A-Za-z0-9_]{1,64}$")
PROGRESS_RE = re.compile(
    r"\|\s*(\d+-\d\d:\d\d:\d\d)\s*\|\s*(\d+)TB\s+(\d+)GB\s+(\d+)MB\s*\|\s*(\d+)\s*/\s*(\d+)\s*\|"
    r"\s*(.*?)\s*\|\s*(inf|[\d.]+)\s*\|\s*(OKAY|LEAKAGE)\s*\|\s*$"
)
MORE_RE = re.compile(
    r"\|\s*(\d+-\d\d:\d\d:\d\d)\s*\|\s*(\d+)TB\s+(\d+)GB\s+(\d+)MB\s*\|\s*(\d+)\s*/\s*(\d+)\s*\|\s*\*+\s*More Simulations Required!")
RUN_ID_RE = re.compile(r"^\d{8}_\d{6}(_\d+)?$")
VCD_RE = re.compile(r"^simulation_\d+\.vcd$")
SIZE_RE = re.compile(r"\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*([\d.]+)\s*\|\s*$")


def prolead_bin():
    return os.environ.get("PROLEAD_BIN") or shutil.which("PROLEAD") or str(PL / "result/bin/PROLEAD")


# ----------------------------------------------------------------------------------------
# Files
# ----------------------------------------------------------------------------------------
def load_targets():
    return json.loads((LAB / "targets.json").read_text())


def save_targets(t):
    (LAB / "targets.json").write_text(json.dumps(t, indent=2) + "\n")


def check_name(name):
    if not name or not NAME_RE.match(name):
        raise ValueError(f"bad name: {name!r}")
    return name


def config_path(t):
    return LAB / "configs" / f"{check_name(t)}.json"


def elapsed_s(s):
    d, hms = s.split("-")
    h, m, sec = (int(x) for x in hms.split(":"))
    return int(d) * 86400 + h * 3600 + m * 60 + sec


def parse_report(text):
    """Progress lines and size table from a PROLEAD console log."""
    prog, size, error = [], None, None
    for line in text.splitlines():
        m = PROGRESS_RE.search(line)
        if m:
            el, tb, gb, mb, sims, req, probe, score, status = m.groups()
            prog.append({
                "elapsed": elapsed_s(el), "mem_mb": int(tb) * 1048576 + int(gb) * 1024 + int(mb),
                "sims": int(sims), "required": int(req), "probe": probe.strip("[]"),
                "score": None if score == "inf" else float(score), "inf": score == "inf",
                "status": status})
            continue
        m = MORE_RE.search(line)
        if m:
            el, tb, gb, mb, sims, req = m.groups()
            prog.append({"elapsed": elapsed_s(el), "mem_mb": int(tb) * 1048576 + int(gb) * 1024 + int(mb),
                         "sims": int(sims), "required": int(req), "probe": "", "score": None, "inf": False,
                         "status": "MORE SIMS"})
            continue
        m = SIZE_RE.search(line)
        if m and size is None:
            a = [int(x) for x in m.groups()[:5]]
            size = {"standard": a[0], "extended": a[1], "sets": a[2], "min": a[3], "max": a[4],
                    "avg": float(m.group(6))}
        if "what():" in line:
            error = line.split("what():")[-1].strip()
    return prog, size, error


def result_summary(t, meta):
    return summarize(LAB / "results" / t, t, meta)


def summarize(rdir, t, meta):
    rep = rdir / "report.txt"
    if not rep.exists():
        return None
    prog, size, error = parse_report(rep.read_text(errors="replace"))
    leak_files = sorted(rdir.glob("*_leakages.json"), key=lambda p: p.stat().st_mtime)
    leak = json.loads(leak_files[-1].read_text()) if leak_files else None
    last = prog[-1] if prog else None
    verdict = "ERROR" if error or not last else last["status"]
    info = json.loads((rdir / "meta.json").read_text()) if (rdir / "meta.json").exists() else {}
    s = {
        "target": t, "verdict": verdict, "expect": meta.get("expect"),
        "match": verdict == meta.get("expect"), "error": error,
        "date": info.get("date") or dt.datetime.fromtimestamp(rep.stat().st_mtime).strftime("%Y-%m-%d %H:%M"),
        "progress": prog, "size": size,
        "max_score": None if not last else ("inf" if last["inf"] else last["score"]),
        "top_probe": last and last["probe"], "sims": last and last["sims"],
        "required": last and last["required"], "elapsed": last and last["elapsed"],
        "mem_mb": max((p["mem_mb"] for p in prog), default=None),
        "notion": leak and leak.get("notion"),
        "leaking_sets": leak and int(leak.get("number_of_leaking_probing_sets", 0)),
        "total_sets": leak and int(leak.get("total_number_of_probing_sets", 0)),
        "top_sets": (leak or {}).get("most_leaking_probing_sets_in_total", []),
    }
    return s


# ----------------------------------------------------------------------------------------
# Run archive: results/<target>/runs/<YYYYmmdd_HHMMSS>/ keeps every run for comparison
# ----------------------------------------------------------------------------------------
def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()[:12] if p.exists() else None


def archive_run(t, source, when=None):
    meta = load_targets()[check_name(t)]
    rdir = LAB / "results" / t
    if not (rdir / "report.txt").exists():
        return None
    when = when or dt.datetime.now()
    rid = when.strftime("%Y%m%d_%H%M%S")
    k = 1
    while (rdir / "runs" / rid).exists():
        k += 1
        rid = when.strftime("%Y%m%d_%H%M%S") + f"_{k}"
    adir = rdir / "runs" / rid
    adir.mkdir(parents=True)
    for f in rdir.iterdir():
        if f.is_file() and (f.name == "report.txt" or f.suffix == ".json"):
            shutil.copy2(f, adir / f.name)
    cfg, nl = config_path(t), netlist_path(meta["top"])
    if cfg.exists():
        shutil.copy2(cfg, adir / "config.json")
    if nl.exists():
        shutil.copy2(nl, adir / "netlist.v")
    s = summarize(adir, t, meta) or {}
    info = {"id": rid, "target": t, "top": meta["top"], "source": source, "date": when.strftime("%Y-%m-%d %H:%M:%S"),
            "verdict": s.get("verdict"), "expect": meta.get("expect"), "match": s.get("match"),
            "max_score": s.get("max_score"), "sims": s.get("sims"), "elapsed": s.get("elapsed"),
            "mem_mb": s.get("mem_mb"), "leaking_sets": s.get("leaking_sets"), "total_sets": s.get("total_sets"),
            "notion": s.get("notion"), "netlist_sha": sha(adir / "netlist.v"), "config_sha": sha(adir / "config.json")}
    (adir / "meta.json").write_text(json.dumps(info, indent=2) + "\n")
    return info


def list_runs(t):
    rdir = LAB / "results" / check_name(t) / "runs"
    out = []
    if rdir.exists():
        for d in sorted(rdir.iterdir()):
            if d.is_dir() and (d / "meta.json").exists():
                out.append(json.loads((d / "meta.json").read_text()))
    return out


def run_detail(t, rid):
    if not RUN_ID_RE.match(rid):
        raise ValueError("bad run id")
    meta = load_targets()[check_name(t)]
    adir = LAB / "results" / t / "runs" / rid
    s = summarize(adir, t, meta)
    if s is None:
        raise FileNotFoundError(rid)
    info = json.loads((adir / "meta.json").read_text())
    cfg = json.loads((adir / "config.json").read_text()) if (adir / "config.json").exists() else None
    cells = {}
    if (adir / "netlist.v").exists():
        for typ in re.findall(r"^\s*(\w+)\s+(?:\\\S+ |\S+)\s*\(", (adir / "netlist.v").read_text(), re.M):
            if typ not in ("module", "input", "output", "wire"):
                cells[typ] = cells.get(typ, 0) + 1
    return {"info": info, "summary": s, "config": cfg, "cells": cells}


def migrate_archive():
    """First start: keep the results that are already there as one archived run per target."""
    for t in load_targets():
        rep = LAB / "results" / t / "report.txt"
        if rep.exists() and not list_runs(t):
            archive_run(t, "imported", dt.datetime.fromtimestamp(rep.stat().st_mtime))


def clear_results(t):
    rdir = LAB / "results" / t
    rdir.mkdir(parents=True, exist_ok=True)
    for f in rdir.iterdir():
        if f.is_file():
            f.unlink()
    return rdir


# ----------------------------------------------------------------------------------------
# Netlist: ports and fan-in cones
# ----------------------------------------------------------------------------------------
def netlist_path(top):
    return LAB / "netlist" / f"{check_name(top)}.v"


def ensure_netlist(top):
    nl = netlist_path(top)
    newest_rtl = max((p.stat().st_mtime for p in (LAB / "rtl").glob("*.sv")), default=0)
    if not nl.exists() or nl.stat().st_mtime < newest_rtl:
        r = subprocess.run([str(LAB / "synth.sh"), top], cwd=LAB, capture_output=True, text=True)
        if r.returncode:
            raise RuntimeError("synthesis failed:\n" + (r.stderr or r.stdout)[-2000:])
    return nl


def clean(n):
    n = n.strip()
    return n[1:].strip() if n.startswith("\\") else n


def parse_netlist(top):
    text = ensure_netlist(top).read_text()
    ports = []
    for m in re.finditer(r"^\s*(input|output)\s*(?:\[(\d+):(\d+)\])?\s*(\\\S+ |\S+?)\s*;", text, re.M):
        d, hi, lo, name = m.groups()
        ports.append({"dir": d, "name": clean(name), "width": abs(int(hi) - int(lo)) + 1 if hi else 1})
    lib = json.loads(LIB_JSON.read_text())
    kinds = {}
    for L in lib["libraries"]:
        for c in L["cells"]:
            for nm in [c["name"]] + c.get("aliases", []):
                kinds[nm] = c
    cells = []
    for m in re.finditer(r"^\s*(\w+)\s+(\\\S+ |\S+)\s*\((.*?)\);", text, re.M | re.S):
        typ, inst, body = m.groups()
        if typ in ("module", "input", "output", "wire"):
            continue
        pins = {p: clean(n) for p, n in re.findall(r"\.(\w+)\(\s*(\\\S+ |[^)\s]+)\s*\)", body)}
        k = kinds.get(typ, {})
        cells.append({"type": typ, "inst": clean(inst), "pins": pins, "kind": k.get("name", typ.lower()),
                      "outs": k.get("outputs", []), "ins": k.get("inputs", []),
                      "reg": k.get("type") == "register", "clock": k.get("clock")})
    for m in re.finditer(r"^\s*assign\s+(\\\S+ |[^=\s]+)\s*=\s*(\\\S+ |[^;\s]+)\s*;", text, re.M):
        dst, src = clean(m.group(1)), clean(m.group(2))
        cells.append({"type": "assign", "inst": f"assign {dst}", "pins": {"A": src, "Y": dst}, "kind": "buf",
                      "outs": ["Y"], "ins": ["A"], "reg": False, "clock": None})
    return ports, cells


def graph(t):
    """Whole netlist for the schematic view, plus what the config says about each input."""
    meta = load_targets()[check_name(t)]
    ports, cells = parse_netlist(meta["top"])
    cfg = json.loads(config_path(t).read_text()) if config_path(t).exists() else {}
    sim = cfg.get("simulation", {})
    base = lambda n: re.sub(r"\[.*\]$", "", n)
    out = []
    for c in cells:
        out.append({"inst": c["inst"], "type": c["type"], "kind": c["kind"], "reg": c["reg"],
                    "ins": [[p, c["pins"][p]] for p in c["ins"] if p in c["pins"] and p != c["clock"]],
                    "clk": c["pins"].get(c["clock"]) if c["clock"] else None,
                    "outs": [[p, c["pins"][p]] for p in c["outs"] if p in c["pins"]]})
    return {"top": meta["top"], "ports": ports, "cells": out,
            "random": sorted({base(n) for n in sim.get("always_random_inputs", [])}),
            "clock": cfg.get("hardware", {}).get("clock_signal_name"),
            "output_shares": [base(n) for n in sim.get("output_shares", [])]}


def cone(top, wire):
    wire = clean(re.sub(r"\(\d+\)$", "", wire))
    ports, cells = parse_netlist(top)
    driver = {}
    for c in cells:
        for o in c["outs"]:
            if o in c["pins"]:
                driver[c["pins"][o]] = c
    inputs = {p["name"] for p in ports if p["dir"] == "input"}
    seen, gates, regs, prim, todo = set(), [], [], [], [wire]
    while todo:
        w = todo.pop()
        if w in seen:
            continue
        seen.add(w)
        c = driver.get(w)
        if c is None:
            prim.append(w)
            continue
        if c["reg"]:
            regs.append({"net": w, "inst": c["inst"], "type": c["type"],
                         "d": c["pins"].get("D")})
            continue
        gates.append({"inst": c["inst"], "type": c["type"], "out": w,
                      "ins": [c["pins"][i] for i in c["ins"] if i in c["pins"]]})
        for i in c["ins"]:
            n = c["pins"].get(i)
            if n and not re.match(r"^\d+'[hbd]", n):
                todo.append(n)
    return {"wire": wire, "gates": gates, "registers": regs, "inputs": sorted(set(prim))}


# ----------------------------------------------------------------------------------------
# Runner: one job at a time, events to every browser via server-sent events
# ----------------------------------------------------------------------------------------
class Hub:
    def __init__(self):
        self.clients, self.lock = [], threading.Lock()

    def add(self):
        q = queue.Queue(maxsize=2000)
        with self.lock:
            self.clients.append(q)
        return q

    def drop(self, q):
        with self.lock:
            if q in self.clients:
                self.clients.remove(q)

    def send(self, kind, data):
        msg = f"event: {kind}\ndata: {json.dumps(data)}\n\n".encode()
        with self.lock:
            for q in list(self.clients):
                try:
                    q.put_nowait(msg)
                except queue.Full:
                    pass


HUB = Hub()


class Runner:
    """One job at a time. A job is a full run ("run") or a short waveform recording ("waves")."""

    def __init__(self):
        self.jobs, self.current, self.kind, self.phase, self.proc = [], None, None, None, None
        self.stop_flag, self.lock = False, threading.Lock()
        threading.Thread(target=self.loop, daemon=True).start()

    def state(self):
        return {"current": self.current, "kind": self.kind, "phase": self.phase,
                "queue": [j["t"] for j in self.jobs if j["kind"] == "run"],
                "waves_queue": [j["t"] for j in self.jobs if j["kind"] == "waves"]}

    def enqueue(self, names, kind="run", n=64):
        targets = load_targets()
        with self.lock:
            for t in names:
                busy = any(j["t"] == t and j["kind"] == kind for j in self.jobs) or (t == self.current and kind == self.kind)
                if t in targets and not busy:
                    self.jobs.append({"t": t, "kind": kind, "n": n})
        HUB.send("state", self.state())

    def stop(self):
        with self.lock:
            self.jobs.clear()
            self.stop_flag = True
            if self.proc and self.proc.poll() is None:
                self.proc.terminate()
        HUB.send("state", self.state())

    def loop(self):
        while True:
            with self.lock:
                job = self.jobs.pop(0) if self.jobs else None
                if job:
                    self.current, self.kind, self.stop_flag = job["t"], job["kind"], False
            if not job:
                time.sleep(0.2)
                continue
            t = job["t"]
            try:
                if job["kind"] == "waves":
                    self.waves(t, job["n"])
                else:
                    self.run(t)
            except Exception as e:  # report and keep serving
                HUB.send("log", {"t": t, "line": f"GUI error: {e}"})
            with self.lock:
                self.current, self.kind, self.phase, self.proc = None, None, None, None
            if job["kind"] == "waves":
                HUB.send("waves", {"t": t, "files": len(list_vcd(t))})
            else:
                info = None if self.stop_flag else archive_run(t, "gui")
                HUB.send("done", {"t": t, "summary": result_summary(t, load_targets().get(t, {})), "run": info})
            HUB.send("state", self.state())

    def synth(self, t):
        top = load_targets()[t]["top"]
        self.phase = "synthesis"
        HUB.send("state", self.state())
        r = subprocess.run([str(LAB / "synth.sh"), top], cwd=LAB, capture_output=True, text=True)
        if r.returncode:
            raise RuntimeError("synthesis failed: " + (r.stderr or r.stdout)[-1500:])
        return top

    def prolead(self, t, cmd, cwd, report):
        self.phase = "prolead"
        HUB.send("state", self.state())
        HUB.send("log", {"t": t, "line": "$ " + " ".join(cmd)})
        with report.open("w") as rep:
            self.proc = subprocess.Popen(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                         text=True, bufsize=1, errors="replace")
            for line in self.proc.stdout:
                rep.write(line)
                rep.flush()
                line = line.rstrip("\n")
                prog, size, _ = parse_report(line)
                if prog and self.kind == "run":
                    HUB.send("progress", {"t": t, **prog[0]})
                elif size and self.kind == "run":
                    HUB.send("size", {"t": t, **size})
                elif "| " not in line:
                    HUB.send("log", {"t": t, "line": line})
            self.proc.wait()
        if self.stop_flag:
            HUB.send("log", {"t": t, "line": "stopped by user"})

    def run(self, t):
        top = self.synth(t)
        if self.stop_flag:
            return
        rdir = clear_results(t)
        cmd = [prolead_bin(), "-l", str(LIB_JSON), "-n", LIB_NAME, "-d", f"netlist/{top}.v",
               "-m", top, "-c", f"configs/{t}.json", "-r", f"results/{t}"]
        self.prolead(t, cmd, LAB, rdir / "report.txt")

    def waves(self, t, n):
        """Short run with waveform_simulation on. PROLEAD writes simulation_<i>.vcd into its working
        directory, so it runs inside results/<target>/waves/."""
        top = self.synth(t)
        if self.stop_flag:
            return
        wdir = LAB / "results" / t / "waves"
        shutil.rmtree(wdir, ignore_errors=True)
        wdir.mkdir(parents=True)
        cfg = json.loads(config_path(t).read_text())
        sim = cfg.setdefault("simulation", {})
        sim.update({"waveform_simulation": True, "number_of_simulations": n,
                    "number_of_simulations_per_step": n, "number_of_simulations_per_write": n})
        (wdir / "config.json").write_text(json.dumps(cfg, indent=2) + "\n")
        cmd = [prolead_bin(), "-l", str(LIB_JSON), "-n", LIB_NAME, "-d", str(LAB / "netlist" / f"{top}.v"),
               "-m", top, "-c", "config.json", "-r", "out"]
        self.prolead(t, cmd, wdir, wdir / "report.txt")
        (wdir / "meta.json").write_text(json.dumps({"date": dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                                                    "n": n, "top": top}) + "\n")


def list_vcd(t):
    wdir = LAB / "results" / check_name(t) / "waves"
    fs = [f for f in wdir.glob("simulation_*.vcd")] if wdir.exists() else []
    return sorted(fs, key=lambda f: int(re.findall(r"\d+", f.name)[0]))


RUNNER = Runner()


# ----------------------------------------------------------------------------------------
# Sign-off report
# ----------------------------------------------------------------------------------------
def export_report():
    targets = load_targets()
    rows, ok = [], 0
    for t, meta in targets.items():
        s = result_summary(t, meta)
        cfg = json.loads(config_path(t).read_text()) if config_path(t).exists() else {}
        sca = cfg.get("side_channel_analysis", {})
        if s and s["match"]:
            ok += 1
        rows.append((t, meta, s, sca))
    now = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    e = html.escape

    def fmt_score(s):
        return "–" if not s or s["max_score"] is None else (s["max_score"] if s["max_score"] == "inf" else f"{s['max_score']:.2f}")

    body = []
    for t, meta, s, sca in rows:
        v = s["verdict"] if s else "not run"
        cls = "res-ok" if s and s["match"] else "res-bad"
        model = []
        model.append(f"order {sca.get('order', 1)}")
        model.append("transitions" if sca.get("transitional_leakage") else "no transitions")
        if sca.get("extension_routes"):
            model.append("glitch extension limited")
        sims_txt = "" if not s or s["sims"] is None else f"{s['sims']:,}"
        sets_txt = "" if not s or s["leaking_sets"] is None else f"{s['leaking_sets']} / {s['total_sets']}"
        body.append(
            f"<tr><td><code>{e(t)}</code><div class='sub'>{e(meta.get('note', ''))}</div></td>"
            f"<td><code>{e(meta['top'])}</code></td><td>{e((s or {}).get('notion') or sca.get('notion', 'ps'))}<div class='sub'>{e(', '.join(model))}</div></td>"
            f"<td>{e(meta.get('expect', ''))}</td><td class='{cls}'>{e(v)}</td>"
            f"<td class='n'>{fmt_score(s)}</td>"
            f"<td class='n'>{sims_txt}</td><td class='n'>{sets_txt}</td>"
            f"<td>{e((s or {}).get('top_probe') or '')}</td><td>{e((s or {}).get('date') or '')}</td></tr>")
    page = (GUI / "report_template.html").read_text()
    page = page.replace("{{DATE}}", now).replace("{{OK}}", str(ok)).replace("{{N}}", str(len(rows)))
    page = page.replace("{{ROWS}}", "\n".join(body))
    page = page.replace("{{PROLEAD}}", e(prolead_version())).replace("{{LAB}}", e(str(LAB)))
    out = LAB / "reports"
    out.mkdir(exist_ok=True)
    name = f"signoff_{dt.datetime.now().strftime('%Y%m%d_%H%M')}.html"
    (out / name).write_text(page)
    return name


def prolead_version():
    try:
        r = subprocess.run(["git", "-C", str(PL), "log", "-1", "--format=%h %cd", "--date=short"],
                           capture_output=True, text=True)
        return "PROLEAD master " + r.stdout.strip()
    except OSError:
        return "PROLEAD"


def machine():
    mem = 0
    try:
        for line in open("/proc/meminfo"):
            if line.startswith("MemTotal"):
                mem = int(line.split()[1]) // 1048576
    except OSError:
        pass
    cpu = ""
    try:
        for line in open("/proc/cpuinfo"):
            if line.startswith("model name"):
                cpu = line.split(":", 1)[1].strip()
                break
    except OSError:
        pass
    return {"cores": os.cpu_count(), "ram_gb": mem, "cpu": cpu, "prolead": prolead_version(),
            "lab": str(LAB)}


# ----------------------------------------------------------------------------------------
# HTTP
# ----------------------------------------------------------------------------------------
class Handler(BaseHTTPRequestHandler):
    server_version = "ProleadGUI/1"

    def log_message(self, fmt, *args):
        pass

    def send_json(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def send_file(self, path, ctype):
        b = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        try:
            if u.path in ("/", "/index.html"):
                return self.send_file(GUI / "index.html", "text/html; charset=utf-8")
            if u.path == "/api/state":
                targets = load_targets()
                out = []
                for t, meta in targets.items():
                    s = result_summary(t, meta)
                    if s:
                        s = {k: v for k, v in s.items() if k not in ("progress", "top_sets")}
                    out.append({"name": t, **meta, "has_config": config_path(t).exists(), "last": s})
                return self.send_json({"targets": out, "runner": RUNNER.state(), "machine": machine()})
            if u.path == "/api/schema":
                return self.send_file(SCHEMA, "application/json")
            if u.path == "/api/config":
                return self.send_json(json.loads(config_path(q["t"]).read_text()))
            if u.path == "/api/ports":
                top = load_targets()[check_name(q["t"])]["top"]
                ports, _ = parse_netlist(top)
                return self.send_json(ports)
            if u.path == "/api/result":
                t = check_name(q["t"])
                s = result_summary(t, load_targets()[t])
                return self.send_json({"summary": s, "history": list_runs(t)})
            if u.path == "/api/runs":
                return self.send_json({t: list_runs(t) for t in load_targets()})
            if u.path == "/api/run_detail":
                return self.send_json(run_detail(q["t"], q["id"]))
            if u.path == "/api/waves":
                t = check_name(q["t"])
                wdir = LAB / "results" / t / "waves"
                m = json.loads((wdir / "meta.json").read_text()) if (wdir / "meta.json").exists() else None
                cfg = json.loads((wdir / "config.json").read_text()) if (wdir / "config.json").exists() else None
                _, _, err = parse_report((wdir / "report.txt").read_text(errors="replace")) if (wdir / "report.txt").exists() else (0, 0, None)
                return self.send_json({"files": [f.name for f in list_vcd(t)], "meta": m, "config": cfg, "error": err,
                                       "dir": str(wdir.relative_to(LAB))})
            if u.path == "/api/vcd":
                t, f = check_name(q["t"]), q["f"]
                if not VCD_RE.match(f):
                    raise ValueError("bad file name")
                return self.send_file(LAB / "results" / t / "waves" / f, "text/plain; charset=utf-8")
            if u.path == "/api/graph":
                return self.send_json(graph(q["t"]))
            if u.path == "/api/cone":
                top = load_targets()[check_name(q["t"])]["top"]
                return self.send_json(cone(top, q["wire"]))
            if u.path.startswith("/reports/"):
                name = u.path.split("/")[-1]
                if not re.match(r"^signoff_\d{8}_\d{4}\.html$", name):
                    raise ValueError("bad report name")
                return self.send_file(LAB / "reports" / name, "text/html; charset=utf-8")
            if u.path == "/api/events":
                return self.events()
            self.send_json({"error": "not found"}, 404)
        except (KeyError, ValueError, FileNotFoundError, RuntimeError, json.JSONDecodeError) as e:
            self.send_json({"error": str(e)}, 400)

    def do_POST(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        try:
            if u.path == "/api/config":
                cfg = self.body()
                if not isinstance(cfg, dict):
                    raise ValueError("config must be a JSON object")
                p = config_path(q["t"])
                if p.exists():
                    shutil.copy(p, p.with_suffix(".json.bak"))
                p.write_text(json.dumps(cfg, indent=2) + "\n")
                return self.send_json({"saved": str(p.relative_to(LAB))})
            if u.path == "/api/run":
                names = [check_name(n) for n in self.body().get("targets", [])]
                RUNNER.enqueue(names)
                return self.send_json(RUNNER.state())
            if u.path == "/api/waves":
                n = int(q.get("n", 64))
                if n not in (64, 128, 256, 512):
                    raise ValueError("n must be 64, 128, 256 or 512")
                RUNNER.enqueue([check_name(q["t"])], "waves", n)
                return self.send_json(RUNNER.state())
            if u.path == "/api/stop":
                RUNNER.stop()
                return self.send_json(RUNNER.state())
            if u.path == "/api/target":
                b = self.body()
                name, top = check_name(b["name"]), check_name(b["top"])
                targets = load_targets()
                if name in targets:
                    raise ValueError(f"target {name} exists")
                src = b.get("copy_from")
                if src:
                    shutil.copy(config_path(src), config_path(name))
                elif not config_path(name).exists():
                    config_path(name).write_text(json.dumps({
                        "performance": {"max_number_of_threads": "all", "minimize_probing_sets": "trivial"},
                        "simulation": {"groups": [], "number_of_clock_cycles": 4, "input_sequence": [{"signals": []}],
                                       "number_of_simulations": 1024000, "number_of_simulations_per_step": 128000},
                        "hardware": {"clock_signal_name": "clk"},
                        "side_channel_analysis": {"order": 1, "transitional_leakage": True}}, indent=2) + "\n")
                targets[name] = {"top": top, "expect": b.get("expect", "OKAY"), "note": b.get("note", "")}
                save_targets(targets)
                return self.send_json({"created": name})
            if u.path == "/api/meta":
                b = self.body()
                targets = load_targets()
                t = check_name(b["name"])
                for k in ("expect", "note"):
                    if k in b:
                        targets[t][k] = b[k]
                save_targets(targets)
                return self.send_json(targets[t])
            if u.path == "/api/quit":
                RUNNER.stop()
                self.send_json({"bye": True})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return
            if u.path == "/api/export":
                return self.send_json({"file": export_report()})
            self.send_json({"error": "not found"}, 404)
        except (KeyError, ValueError, FileNotFoundError, json.JSONDecodeError) as e:
            self.send_json({"error": str(e)}, 400)

    def events(self):
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        q = HUB.add()
        try:
            self.wfile.write(f"event: state\ndata: {json.dumps(RUNNER.state())}\n\n".encode())
            self.wfile.flush()
            while True:
                try:
                    msg = q.get(timeout=15)
                except queue.Empty:
                    msg = b": ping\n\n"
                self.wfile.write(msg)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            HUB.drop(q)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-open", action="store_true")
    ap.add_argument("--project", help="project folder with targets.json, configs/, rtl/, synth.sh "
                    "(default: $PROLEAD_PROJECT, the folder above gui/, or ../example)")
    ap.add_argument("--archive", metavar="TARGET", help="archive the current results of TARGET and exit "
                    "(run.sh calls this after each run)")
    ap.add_argument("--source", default="run.sh", help="label stored with --archive")
    a = ap.parse_args()
    global LAB
    if a.project:
        LAB = Path(a.project).resolve()
    if not (LAB / "targets.json").exists():
        raise SystemExit(f"no targets.json in {LAB}; pass --project <folder>")
    if a.archive:
        info = archive_run(a.archive, a.source)
        print(f"archived results/{a.archive}/runs/{info['id']}" if info else f"nothing to archive for {a.archive}")
        return
    migrate_archive()
    srv = None
    for port in range(a.port, a.port + 20):
        url = f"http://127.0.0.1:{port}/"
        try:  # already running for this project? then just open it
            with urllib.request.urlopen(url + "api/state", timeout=0.5) as r:
                if json.loads(r.read()).get("machine", {}).get("lab") == str(LAB):
                    print(f"PROLEAD GUI already running on {url}")
                    if not a.no_open:
                        webbrowser.open(url)
                    return
            continue  # another program or project uses this port
        except OSError:
            pass
        try:
            srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            break
        except OSError:
            continue
    if srv is None:
        raise SystemExit(f"no free port between {a.port} and {a.port + 19}")
    srv.daemon_threads = True
    print(f"PROLEAD GUI on {url}  (project {LAB}; Quit button or Ctrl+C to stop)", flush=True)
    if not a.no_open:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
