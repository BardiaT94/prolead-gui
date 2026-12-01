# PROLEAD GUI

A local web interface for [PROLEAD](https://github.com/ChairImpSec/PROLEAD), the probing-based
leakage checker for masked hardware. PROLEAD itself is a command-line tool: you write a JSON
config, run it, and read a console table and some JSON files. This GUI keeps that workflow and adds
what is hard to do in a terminal: editing configs with checks, watching the score live, seeing a
leaking wire on a schematic, comparing two runs, and stepping through the simulated waveforms.

It is one Python file using only the standard library, plus one offline HTML page. There is nothing
to install besides PROLEAD and Yosys.

![Schematic of a leaking probe](docs/schematic.png)

## What it does

| Tab | What you get |
| :--- | :--- |
| Run | Synthesis and PROLEAD for one target, with a live chart of the highest −log10(p) against the number of simulations, the threshold of 5, memory, time and the console log. Several targets queue. |
| Config | Edits the PROLEAD config: a form that reads the netlist's ports (clock, random inputs, output shares, the input sequence, auto-mapping of `*_sh0`/`*_sh1` ports), every PROLEAD setting with its help text from PROLEAD's own schema, and raw JSON. It checks the config against the schema and against rules PROLEAD only enforces at run time. |
| Results | The verdict against the expected one, the highest-scoring probing sets with what each probe sees, and the history of the target. |
| Compare | Any two archived runs side by side, from one target (before and after a change) or from two (a check and its negative control): scores, probing sets, time and memory, both score curves on one chart, every config setting that differs, and netlist cell counts. |
| Schematic | The gate netlist drawn as a schematic. Trace a leaking probe to see the gates a glitch can reach from it, with what PROLEAD says the probe sees highlighted. Expand registers to walk back one stage at a time. Wires are coloured by the input shares they depend on. |
| Waveforms | Records a short run with `waveform_simulation` on and shows the VCD files one value per clock cycle, numbered like PROLEAD's `wire(cycle)` probes, with the secret rebuilt from the shares. |
| Sign-off | Every target with its expected and actual verdict, and an HTML report to hand to someone else. |

| Run | Compare | Waveforms |
| :---: | :---: | :---: |
| ![Run tab](docs/run.png) | ![Compare tab](docs/compare.png) | ![Waveforms tab](docs/waveforms.png) |
| **Config** | **Sign-off** | |
| ![Config tab](docs/config.png) | ![Sign-off tab](docs/signoff.png) | |

## Quick start

You need PROLEAD built from source, Yosys (with `read_verilog -sv`), Python 3.8 or newer and a
browser. It was developed on Linux.

```bash
git clone https://github.com/BardiaT94/prolead-gui.git
cd prolead-gui
./install_prolead.sh        # only if PROLEAD is not installed yet (needs Nix, see below)
./install_gui.sh            # adds the prolead-gui command and an app-menu entry
prolead-gui                 # opens the GUI in your browser
```

Press **Run all targets**. After about ten seconds every target of the example should show the
verdict it expects. **Quit GUI** in the sidebar stops it (or Ctrl+C in the terminal).

- `prolead-gui` inside a project folder (one with a `targets.json`) opens that project; anywhere
  else it opens the example.
- `./install_gui.sh path/to/project` adds an app-menu entry for that project, so it opens with one
  click and no terminal.
- Starting it again while it runs just reopens the browser tab. A second project gets the next free
  port by itself.
- Without installing anything: `python3 gui/server.py` from the repo folder.

`install_prolead.sh` clones PROLEAD into `~/tools/PROLEAD`, builds it with Nix (the first build
compiles Boost with Python support, which can take half an hour) and links the binary to
`~/.local/bin/PROLEAD`. If you built PROLEAD another way, point the GUI at it with the variables
below.

## The example project

`example/` holds two textbook first-order masked AND gadgets with two shares, and eight targets that
show what PROLEAD can and cannot see.

| Target | Gadget | Expected | What it shows |
| :--- | :--- | :--- | :--- |
| `t1_dom_and` | DOM AND | OKAY | DOM is fine with independent inputs. |
| `t2_hpc2_and` | HPC2 AND | OKAY | So is HPC2. |
| `t3_hpc2_r0` | HPC2 AND, random bit tied to 0 | LEAKAGE | Negative control: proves the setup can see a flaw. |
| `t4_dom_dep` | DOM AND with b = a | LEAKAGE | DOM breaks when both inputs come from the same shares. |
| `t4b_dom_dep_noglitch` | same, glitches and transitions off | OKAY | That leak only shows up when glitches are modelled. |
| `t5_hpc2_dep` | HPC2 AND with b = a | OKAY | HPC2 does not break. |
| `t6_hpc2_pini` | HPC2 AND | OKAY | PROLEAD's PINI check passes. |
| `t7_dom_pini` | DOM AND | LEAKAGE | DOM fails PINI, which is why it broke in `t4`. |

The scripts work without the GUI: `cd example && ./run.sh` runs every target and prints whether
each verdict matches.

## Using it on your own design

A project is a folder like `example/`:

| Path | What |
| :--- | :--- |
| `targets.json` | one entry per target: `{"top": "<module>", "expect": "OKAY" or "LEAKAGE", "note": "..."}` |
| `configs/<target>.json` | the PROLEAD config of that target |
| `rtl/*.sv` | your RTL |
| `synth.sh <top>` | writes the gate netlist to `netlist/<top>.v`; the example uses Yosys and PROLEAD's `custom` cell library |
| `run.sh` | optional, runs targets from the terminal |

Start the GUI on it with `prolead-gui` from inside that folder, or `prolead-gui --project path/to/project`. New targets can also
be created from the sidebar. Results go to `results/<target>/`, and every run is archived in
`results/<target>/runs/<date_time>/` with the config and netlist it used, so you can always compare
later.

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `PROLEAD_PROJECT` | `example/` | project folder (same as `--project`) |
| `PROLEAD_HOME` | `~/tools/PROLEAD` | PROLEAD checkout: cell libraries, Yosys files, config schema |
| `PROLEAD_BIN` | `PROLEAD` on the PATH | the PROLEAD binary |
| `PROLEAD_LIBRARY`, `PROLEAD_LIBRARY_NAME` | `libs/custom.json`, `custom` | the cell library passed to PROLEAD (`-l`, `-n`) |

The server listens on 127.0.0.1 only. To use it from another machine, tunnel the port:
`ssh -L 8765:127.0.0.1:8765 <host>`.

## Good to know

- **Colours are structural.** In the schematic, "share 0 and share 1" means a wire depends on inputs
  of both share indices somewhere back through the registers. That is normal inside a masked AND,
  so it marks where to look, not a leak. PROLEAD's verdict decides.
- **PINI and the other composability notions** do not take `groups` or `expected_output`; PROLEAD
  chooses the inputs itself and stops with an error if groups are given. The config checks warn
  about this. The `notion` setting is in PROLEAD's source but not yet on its wiki.
- **Waveforms:** PROLEAD writes one `simulation_<i>.vcd` per simulation into its working directory,
  so the GUI records them in `results/<target>/waves/`. The k-th rising clock edge in the file is
  PROLEAD's cycle k. PROLEAD's simulation has no gate delays, so the files show one value per cycle,
  not glitches.
- **Probing sets in Compare:** PROLEAD lists only its top entries per run
  (`number_of_entries_in_report`), so a probe "not listed" in one run is below that list, not zero.
- Tested with PROLEAD master `2c8c848` (2026-11-11).

## How it is built

`gui/server.py` is the whole backend: it runs `synth.sh` and PROLEAD, parses the console output
and JSON files, streams progress to the browser with server-sent events, and parses the netlist for
the schematic. `gui/index.html` is the whole frontend, built from the parts in `gui/src/` with
`python3 gui/src/build.py`. The page has no external scripts, fonts or CDNs and works offline.

## Credits

PROLEAD is by Nicolai Müller and Amir Moradi at the Chair for Security Engineering, Ruhr University
Bochum, under the BSD-3-Clause license: N. Müller, A. Moradi, "PROLEAD: A Probing-Based Hardware
Leakage Detection Tool", IACR TCHES 2022(4). This project is independent and not affiliated with
them. The example gadgets follow H. Groß, S. Mangard, T. Korak, "Domain-Oriented Masking" (2016)
and G. Cassiers, B. Grégoire, I. Levi, F.-X. Standaert, "Hardware Private Circuits" (IEEE
Transactions on Computers, 2021).

## License

MIT, see [LICENSE](LICENSE).
