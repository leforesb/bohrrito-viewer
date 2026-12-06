# Bohrrito viewer for PowerPoint

A PowerPoint content add-in that shows one Bohrrito scene, live and rotatable, inside a slide: atoms and bonds as
Bohrrito draws them, surfaces, QTAIM critical points and bond paths with their values, atom labels, and distances,
angles and torsions between picked atoms. It works in the edit view and in the slide show.

The add-in is this web site: <https://leforesb.github.io/bohrrito-viewer/>. Opened in a browser, the same page is a
plain viewer for `.bohrview` files.

Source published for transparency; all rights reserved.

## What it does with your data

- The scene comes from a `.bohrview` file written by Bohrrito (File ▸ Export ▸ Live 3D view for PowerPoint…). The
  add-in keeps that file inside the slide, so the presentation is all that has to be carried around.
- The page loads its own files from this site and Microsoft's Office script (`office.js` and the files it asks
  for). It sends nothing anywhere: no structure, no file name, no statistics.
- "Open in a window" hands the structure to the window on this computer only: through the browser storage of this
  site (deleted as soon as the window has read it or is closed; a copy left behind by a crash is deleted at the next
  opening) or through PowerPoint's messages between the viewer and its window.
- After one start with a network connection the viewer keeps an offline copy of itself, so a slide also works
  without a connection.

## Installing the add-in

The add-in is described by one small file, the manifest:
<https://leforesb.github.io/bohrrito-viewer/install/bohrrito-viewer.xml>

1. Save the manifest in a shared network folder (a folder that PowerPoint reaches by a network address).
2. In PowerPoint: File ▸ Options ▸ Trust Center ▸ Trust Center Settings… ▸ Trusted Add-in Catalogs. Enter the
   network address of that folder as Catalog Url, press Add catalog, tick Show in Menu, confirm and restart
   PowerPoint.
3. Insert ▸ Add-ins ▸ My Add-ins ▸ Shared Folder ▸ Bohrrito viewer.

Each computer that shows the presentation needs steps 2 and 3 once, and one start of the viewer while online. On
a computer without the add-in the slide shows a still picture only.

## Using it

- **Open…** takes a `.bohrview` file and stores it in the slide. Save the presentation to keep it.
- Drag to rotate, right-drag to pan, wheel to zoom. **Spin** (or the key R, once the viewer has been clicked) turns
  the view slowly; so does the small round button in the bottom-right corner. The **+** and **−** buttons above it
  zoom (hold one down to keep zooming): use them in the slide show, where the wheel changes slide.
- The slide show starts still from the saved view and begins to turn after a second.
- Click a critical point for its values; click two, three or four atoms for a distance, an angle or a torsion, shown
  in a bubble in the bottom-left corner (⋯ ▸ Measurement: small, medium or large).
- The round button in the top-right corner shows or hides the toolbar. A slide show starts without it; the round
  buttons appear only when the pointer comes near them.
- **Labels** switches the atom labels: off, heavy atoms, all atoms.
- **Picture** places a sharp picture of the current view on the slide (for PDF export and printing). PowerPoint
  compresses pictures when it saves: for full sharpness switch on File ▸ Options ▸ Advanced ▸ "Do not compress
  images in file". During a talk the picture can be hidden with Home ▸ Arrange ▸ Selection Pane.
- The round button in the top-left corner, or ⋯ ▸ **Open in a window**, shows the structure in a large window (⋯ ▸
  Window: 60, 80 or 100 % of the screen), sharp and smooth in the slide show too. Close or Esc closes it; in the
  slide show the slide keys close it and change slide. Nothing done in the window is kept in the slide. In a plain
  browser it is a new browser window.
- ⋯ ▸ **Show as a vignette** (edit view, where the window works) shrinks the viewer to a small icon; a click on it
  opens the window. Nothing is drawn while the slide shows the icon. At the icon's size there is no ⋯: the window
  has **Show on the slide** (the viewer gets its size back) and the icon (B, logo, View, xyz) and background (dark
  or white) buttons. Dragging the box larger brings ⋯ back with the same choices.
- The **Text** icon (1.3.0) is a label of your own: ⋯ ▸ **Edit label…** (in the window, or in a large box) sets up
  to 8 lines with simple marks for formulas (`Pd(PPh_3)_4`, `[Cu(NH_3)_4]^2+`, `^{13}C`, `*t*Bu`, `**bold**`; the
  Formula button adds the subscripts), a symbol palette, the font, size (2–96 pt), bold / italic / underline /
  strikethrough, alignment, spacing, margin, colour and background, with a live preview. The box is measured once
  and kept, so the text stays inside it on another PC. ⋯ ▸ **Place as PowerPoint text** puts a real PowerPoint text
  box like the label over it, sharp in a PDF; hide it for the talk in the Selection Pane.
- A view changed during a slide show is not saved: the slide comes back as it was in the edit view.

## How this site is made

Every file here is written by a build script of Bohrrito from an allow-list: the renderer, the file format, the
add-in's own modules, the element table, the icons and this page. The script removes whole-line comments from the
JavaScript files, refuses anything that is not on the list, and scans the result for names, addresses and paths
before it writes it. Nothing is edited by hand in this repository.

To publish a new build, in a clone of this repository:

    git config user.name "<account>"
    git config user.email "<id>+<account>@users.noreply.github.com"

(once: the author of a commit is public, so it is the account name and GitHub's `noreply` address, never a personal
name or address), then in Bohrrito's repository

    python tools/build_pptviewer.py --out <folder of the clone>

and, back in the clone, `git add -A`, `git commit`, `git push`. The build stops when the clone's commit identity
is not a `noreply` address. An installed viewer updates itself at its next start with a connection.

## Third-party notices

**xyzrender.** The renderer contains colour tables, radii and colour formulae ported from xyzrender (the flat
"xyzrender" drawing style, its CPK palette, its lighten / darken / fog colour mathematics). xyzrender is distributed
under the MIT License:

> MIT License
>
> Copyright (c) 2026 Alister S. Goodfellow
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation
> the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
> to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of
> the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO
> THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
> CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
> IN THE SOFTWARE.

**Element data** (`data/elements.json`), with its sources:

- atomic masses: IUPAC / CIAAW standard atomic weights (2021, with the 2024 revisions); isotope masses: AME2020;
  natural abundances: CIAAW;
- covalent radii: Cordero et al., Dalton Trans. 2008, 2832; Pyykkö and Atsumi, Chem. Eur. J. 2009, 15, 186;
- van der Waals radii: Alvarez, Dalton Trans. 2013, 42, 8617; Mantina et al., J. Phys. Chem. A 2009, 113, 5806;
  the radii of the xyzrender style: Charry and Tkatchenko, J. Chem. Theory Comput. 2024;
- element colours: the Jmol palette, and the CPK palette of xyzrender 0.3.

**Office.** `office.js` is Microsoft's Office JavaScript library; it is loaded from Microsoft's servers and is not
part of this repository.
