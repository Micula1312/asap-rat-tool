# ASAP — Print PDF (local)

The older PDF export uses the browser print pipeline and special workarounds for stroked, glossy and image-filled text. Some combinations (especially multi-line and rotated text) can fall through to fragile PDF effects. **Print PDF** now renders the original screen composition with Chromium instead, at the selected physical size and pixel density, and writes one opaque image per page. It does not change the stored project.

## Windows / PowerShell

From the repository folder:

```powershell
git pull
py -m pip install -r tools/requirements-print-safe.txt
py -m playwright install chromium
```

Stop the old local web server (Ctrl+C in its terminal), then:

```powershell
py tools/print_safe.py --port 8080 --dpi 300
```

Use the **same origin** as your previous project, e.g. http://localhost:8080/calendar/editor/ (not 127.0.0.1 if you previously used localhost). Keep the server running. Hard reload Ctrl+F5. Save your project JSON before export; it is a layout backup, not a backup of IndexedDB photo pixels or local font files. Re-link the original photo folder and load local fonts again after a reload if needed. Review the composition and bleed in the editor.

Choose PRINT > HIGH RES / ORIGINALS & BLEED, set the bleed to the exact supplier requirements. Then use **EXPORT / PRINT > PRINT PDF / CURRENT PAGE** for a one-page test. When satisfied, use **PRINT PDF / ALL PAGES**. The browser downloads the finished RGB PDF directly. The HIGH RES buttons use this same safe export. BROWSER PDF / PROOF ONLY and GRAPHICS ONLY / PROOF are separate legacy previews, not press-ready PDFs. Default 300 dpi; 450 or 600 may be chosen at server startup. For a print-approved CMYK ICC file:

```powershell
py tools/print_safe.py --port 8080 --dpi 300 --icc "C:\path\to\printer-profile.icc"
```

You may also supply the PDF returned by your printer if it contains a single embedded CMYK output intent (e.g. Coated FOGRA39):

```powershell
py tools/print_safe.py --port 8080 --dpi 300 --icc "C:\path\to\supplier.pdf"
```

Only its ICC profile is read; the supplier PDF artwork is never used. This converts the composited sRGB pixels to the selected CMYK profile before PDF creation and includes that output profile. Do not apply a second rich-black or CMYK conversion blindly. Small black text in a raster CMYK export is not guaranteed to be K-only. A PDF/X certification is not asserted. Check trim/bleed requirements, total ink limit, requested profile and proofs with your printer. No rendering test replaces a physical proof.

GitHub Pages is static and cannot run the local Chromium/PDF engine. When using the online editor or a plain static server, the Print PDF buttons explicitly offer to download an intermediate **binary .asapjob**, not a PDF. Render it later:

```powershell
py tools/print_safe.py "C:\path\to\ASAP-2027-print-safe-job.asapjob" --dpi 300 --output "ASAP-2027-PRINT-SAFE.pdf"
```

Treat that print job as private: it contains the artwork, originals linked for print, and locally loaded fonts. Do not commit it or share licensed fonts. The renderer is loopback-only.

## Validation

Original assets are transferred as binary blobs in a streaming print job, eliminating the browser limit on a huge Base64 JSON string. Legacy JSON jobs are still accepted. The complete composited raster is mirrored into the requested bleed on all four sides and corners; no artwork inside the trim is changed by the reflection. The writer reopens the finished PDF and checks page count, media/trim boxes, actual image resolution, color space and exactly one image per page without alpha masks, live text commands or extended graphics states. If an image or required font fails to load, the export fails instead of producing a silently broken PDF. The Print panel displays the active local engine's DPI and color mode. Original fonts are rendered to pixels; no live fonts, masks, SVG filters or stroke interpretation are required by the PDF renderer. Inspect the completed pages visually before sending.
