const path = require('path');
const fs = require('fs');

let sharp = null;
try {
  sharp = require('sharp');
} catch (e) {
  console.warn('[LFH] sharp non installé — filigrane désactivé jusqu\'à npm install sharp');
}

/**
 * Ajoute le filigrane www.lookforhome.site en bas à droite
 */
async function applyWatermark(filePath) {
  if (!sharp) return;
  try {
    const meta = await sharp(filePath).metadata();
    const w = meta.width || 800;
    const h = meta.height || 600;
    const fontSize = Math.max(14, Math.round(Math.min(w, h) * 0.035));
    const pad = Math.max(8, Math.round(fontSize * 0.5));
    const text = 'www.lookforhome.site';
    // SVG overlay
    const svg = Buffer.from(
      `<svg width="${w}" height="${h}">` +
      `<style>.wm{font-family:Arial,Helvetica,sans-serif;font-size:${fontSize}px;font-weight:600;}` +
      `</style>` +
      `<text x="${w - pad}" y="${h - pad}" text-anchor="end" class="wm" ` +
      `fill="rgba(255,255,255,0.85)" stroke="rgba(10,25,49,0.45)" stroke-width="1">${text}</text>` +
      `</svg>`
    );
    const out = await sharp(filePath)
      .composite([{ input: svg, top: 0, left: 0 }])
      .jpeg({ quality: 88 })
      .toBuffer();
    // keep original extension if png
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.png') {
      const png = await sharp(out).png().toBuffer();
      fs.writeFileSync(filePath, png);
    } else {
      fs.writeFileSync(filePath, out);
    }
  } catch (e) {
    console.warn('[LFH] filigrane:', e.message);
  }
}

/**
 * POST /api/upload
 * Upload jusqu'à 10 images + filigrane
 */
async function uploadImages(req, res) {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Aucune image envoyée' });
    }

    if (req.files.length > 10) {
      req.files.forEach(f => {
        try { fs.unlinkSync(f.path); } catch (e) {}
      });
      return res.status(400).json({ error: 'Maximum 10 images autorisées' });
    }

    for (const f of req.files) {
      await applyWatermark(f.path);
    }

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const urls = req.files.map(f => `${baseUrl}/uploads/${f.filename}`);

    res.status(201).json({
      message: `${urls.length} image(s) uploadée(s)`,
      images: urls,
    });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: 'Erreur lors de l\'upload' });
  }
}

module.exports = { uploadImages };
