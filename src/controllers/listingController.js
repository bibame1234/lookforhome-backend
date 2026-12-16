const prisma = require('../utils/prisma');

const TYPE_LABELS = {
  CHAMBRE_MODERNE: 'Chambre moderne',
  CHAMBRE_SIMPLE: 'Chambre simple',
  STUDIO_MODERNE: 'Studio moderne',
  STUDIO_SIMPLE: 'Studio simple',
  APPARTEMENT_MODERNE: 'Appartement moderne',
  APPARTEMENT_SIMPLE: 'Appartement simple',
  LOCAL_COMMERCE: 'Local commerce',
  LOCAL_AUTRE: 'Local autre',
  HOTEL: 'Hôtel',
  SALLE_FETES: 'Salle de fêtes',
};

function parseImages(images) {
  if (Array.isArray(images)) return images;
  if (typeof images === 'string') {
    try {
      const p = JSON.parse(images);
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function submitListing(req, res) {
  try {
    const {
      type, bedrooms, bathrooms, livingRooms,
      hasWater, hasElectricity, neighborhood, description, images,
      visitPrice, priceMonth, priceNight, priceDay, city,
    } = req.body;

    if (!type || !neighborhood || !description) {
      return res.status(400).json({ error: 'Champs obligatoires manquants' });
    }

    const needsRooms = ['STUDIO_MODERNE', 'STUDIO_SIMPLE', 'APPARTEMENT_MODERNE', 'APPARTEMENT_SIMPLE'].includes(type);

    const listing = await prisma.listing.create({
      data: {
        type,
        bedrooms: needsRooms ? (bedrooms || null) : null,
        bathrooms: needsRooms ? (bathrooms || null) : null,
        livingRooms: needsRooms ? (livingRooms || null) : null,
        hasWater: hasWater !== false,
        hasElectricity: hasElectricity !== false,
        neighborhood,
        city: city ? String(city).toUpperCase() : 'SANGMELIMA',
        description: String(description).slice(0, 1500),
        images: JSON.stringify(images || []),
        visitPrice: visitPrice !== undefined && visitPrice !== null && visitPrice !== '' ? Number(visitPrice) : 2000,
        priceMonth: priceMonth != null && priceMonth !== '' ? Number(priceMonth) : null,
        priceNight: priceNight != null && priceNight !== '' ? Number(priceNight) : null,
        priceDay: priceDay != null && priceDay !== '' ? Number(priceDay) : null,
        status: 'PENDING',
        submittedById: req.user.id,
        landlordId: req.user.id,
      },
    });

    res.status(201).json({
      message: 'Soumission envoyée. Elle sera examinée par un administrateur.',
      listing,
    });
  } catch (err) {
    console.error('Submit listing error:', err);
    res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
}

async function mySubmissions(req, res) {
  try {
    const listings = await prisma.listing.findMany({
      where: { submittedById: req.user.id },
      orderBy: { createdAt: 'desc' },
    });
    res.json({
      listings: listings.map((l) => ({ ...l, images: parseImages(l.images) })),
    });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}

async function updateMyListing(req, res) {
  try {
    const listing = await prisma.listing.findFirst({
      where: { id: req.params.id, submittedById: req.user.id },
    });
    if (!listing) return res.status(404).json({ error: 'Annonce introuvable' });
    if (listing.status === 'PUBLISHED') {
      return res.status(400).json({ error: 'Annonce déjà publiée, contactez l\'admin' });
    }

    const data = { ...req.body };
    if (data.images) data.images = JSON.stringify(data.images);
    if (data.city) data.city = String(data.city).toUpperCase();
    delete data.id;
    delete data.status;
    delete data.submittedById;
    delete data.landlordId;

    const updated = await prisma.listing.update({
      where: { id: listing.id },
      data,
    });
    res.json({ listing: { ...updated, images: parseImages(updated.images) } });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
}

async function deleteMyListing(req, res) {
  try {
    const listing = await prisma.listing.findFirst({
      where: { id: req.params.id, submittedById: req.user.id },
    });
    if (!listing) return res.status(404).json({ error: 'Annonce introuvable' });
    await prisma.listing.delete({ where: { id: listing.id } });
    res.json({ message: 'Soumission supprimée' });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}

async function getPublishedListings(req, res) {
  try {
    const { type, neighborhood, city, page = 1, limit = 20 } = req.query;
    const where = { status: 'PUBLISHED' };
    if (type) where.type = type;
    if (neighborhood) where.neighborhood = { contains: neighborhood };
    if (city) where.city = String(city).toUpperCase();

    const [listings, total] = await Promise.all([
      prisma.listing.findMany({
        where,
        orderBy: { publishedAt: 'desc' },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
        select: {
          id: true,
          type: true,
          bedrooms: true,
          bathrooms: true,
          livingRooms: true,
          hasWater: true,
          hasElectricity: true,
          neighborhood: true,
          city: true,
          description: true,
          visitPrice: true,
          paymentLink: true,
          priceMonth: true,
          priceNight: true,
          priceDay: true,
          images: true,
          publishedAt: true,
          landlord: { select: { id: true, name: true, whatsapp: true } },
          submittedBy: { select: { id: true, name: true, whatsapp: true } },
        },
      }),
      prisma.listing.count({ where }),
    ]);

    let unlockedIds = [];
    let unlockedUntilMap = {};
    if (req.user) {
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const unlocked = await prisma.unlockedListing.findMany({
        where: {
          userId: req.user.id,
          unlockedAt: { gte: threeDaysAgo },
        },
        select: { listingId: true, unlockedAt: true },
      });
      unlockedIds = unlocked.map((u) => u.listingId);
      unlocked.forEach((u) => {
        unlockedUntilMap[u.listingId] = new Date(u.unlockedAt.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString();
      });
    }

    const settings = await prisma.setting.findFirst().catch(() => null);
    const supportWa = settings?.supportWhatsapp || null;

    const result = listings.map((l) => {
      const allImgs = parseImages(l.images);
      const coverImage = allImgs[0] || null;
      const isFree = Number(l.visitPrice) <= 0;
      const isUnlocked = unlockedIds.includes(l.id) || isFree;
      const contact =
        (l.landlord && l.landlord.whatsapp) ||
        (l.submittedBy && l.submittedBy.whatsapp) ||
        supportWa ||
        null;
      return {
        id: l.id,
        type: l.type,
        typeLabel: TYPE_LABELS[l.type] || l.type,
        bedrooms: l.bedrooms,
        bathrooms: l.bathrooms,
        livingRooms: l.livingRooms,
        hasWater: l.hasWater,
        hasElectricity: l.hasElectricity,
        neighborhood: l.neighborhood,
        city: l.city,
        description: l.description,
        visitPrice: l.visitPrice,
        paymentLink: l.paymentLink || null,
        priceMonth: l.priceMonth,
        priceNight: l.priceNight,
        priceDay: l.priceDay,
        publishedAt: l.publishedAt,
        isFree,
        isUnlocked,
        unlockedUntil: !isFree && isUnlocked ? unlockedUntilMap[l.id] || null : null,
        coverImage,
        images: isUnlocked ? allImgs : coverImage ? [coverImage] : [],
        imagesCount: allImgs.length,
        landlord: isUnlocked ? l.landlord || l.submittedBy || null : { id: (l.landlord || l.submittedBy)?.id },
        contactWhatsapp: isUnlocked ? contact : null,
      };
    });

    res.json({ listings: result, total, page: Number(page), limit: Number(limit) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
}

async function getListingById(req, res) {
  try {
    const listing = await prisma.listing.findFirst({
      where: { id: req.params.id, status: 'PUBLISHED' },
      include: {
        landlord: { select: { id: true, name: true, whatsapp: true } },
        submittedBy: { select: { id: true, name: true, whatsapp: true } },
      },
    });
    if (!listing) return res.status(404).json({ error: 'Annonce introuvable' });

    let isUnlocked = Number(listing.visitPrice) <= 0;
    let unlockedUntil = null;
    if (req.user && !isUnlocked) {
      const unlock = await prisma.unlockedListing.findUnique({
        where: { userId_listingId: { userId: req.user.id, listingId: listing.id } },
      });
      if (unlock) {
        const until = new Date(unlock.unlockedAt.getTime() + 3 * 24 * 60 * 60 * 1000);
        if (until > new Date()) {
          isUnlocked = true;
          unlockedUntil = until.toISOString();
        }
      }
    }

    const imgs = parseImages(listing.images);
    const contact =
      listing.landlord?.whatsapp || listing.submittedBy?.whatsapp || null;

    res.json({
      listing: {
        ...listing,
        typeLabel: TYPE_LABELS[listing.type] || listing.type,
        isFree: Number(listing.visitPrice) <= 0,
        isUnlocked,
        unlockedUntil,
        images: isUnlocked ? imgs : imgs[0] ? [imgs[0]] : [],
        imagesCount: imgs.length,
        coverImage: imgs[0] || null,
        contactWhatsapp: isUnlocked ? contact : null,
      },
    });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
}

async function createPublishedListing(req, res) {
  try {
    const data = req.body;
    const validTypes = Object.keys(TYPE_LABELS);
    if (!data.type || !validTypes.includes(data.type)) {
      return res.status(400).json({ error: 'Type de logement invalide', received: data.type, valid: validTypes });
    }
    if (!data.neighborhood || !data.description) {
      return res.status(400).json({ error: 'Quartier et description obligatoires' });
    }

    const settings = await prisma.setting.findFirst();
    const visitPrice =
      data.visitPrice !== undefined && data.visitPrice !== null && data.visitPrice !== ''
        ? Number(data.visitPrice)
        : settings?.defaultVisitPrice ?? 2000;

    const imagesArr = Array.isArray(data.images) ? data.images : parseImages(data.images);

    const listing = await prisma.listing.create({
      data: {
        type: data.type,
        bedrooms: data.bedrooms != null ? Number(data.bedrooms) : null,
        bathrooms: data.bathrooms != null ? Number(data.bathrooms) : null,
        livingRooms: data.livingRooms != null ? Number(data.livingRooms) : null,
        hasWater: data.hasWater !== false,
        hasElectricity: data.hasElectricity !== false,
        neighborhood: String(data.neighborhood),
        city: String(data.city || 'SANGMELIMA').toUpperCase(),
        description: String(data.description),
        priceMonth: data.priceMonth != null && data.priceMonth !== '' ? Number(data.priceMonth) : null,
        priceNight: data.priceNight != null && data.priceNight !== '' ? Number(data.priceNight) : null,
        priceDay: data.priceDay != null && data.priceDay !== '' ? Number(data.priceDay) : null,
        images: JSON.stringify(imagesArr),
        visitPrice: Number.isFinite(visitPrice) ? visitPrice : 2000,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        landlordId: data.landlordId || null,
      },
    });

    res.status(201).json({
      message: 'Annonce publiée',
      listing: { ...listing, images: imagesArr },
    });
  } catch (err) {
    console.error('createPublishedListing:', err);
    res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
}

async function getPendingSubmissions(req, res) {
  try {
    const listings = await prisma.listing.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      include: {
        submittedBy: { select: { id: true, name: true, email: true, whatsapp: true } },
      },
    });
    res.json({
      submissions: listings.map((l) => ({ ...l, images: parseImages(l.images) })),
    });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}

async function approveListing(req, res) {
  try {
    const dataUpdate = {
      status: 'PUBLISHED',
      publishedAt: new Date(),
    };
    if (req.body.city) dataUpdate.city = String(req.body.city).toUpperCase();
    if (req.body.visitPrice !== undefined && req.body.visitPrice !== null && req.body.visitPrice !== '') {
      dataUpdate.visitPrice = Number(req.body.visitPrice);
    }
    if (req.body.paymentLink !== undefined) {
      const link = String(req.body.paymentLink || '').trim();
      dataUpdate.paymentLink = link || null;
    }
    if (req.body.coverIndex != null || req.body.images) {
      const existing = await prisma.listing.findUnique({ where: { id: req.params.id } });
      let imgs = parseImages(existing?.images);
      if (Array.isArray(req.body.images) && req.body.images.length) imgs = req.body.images;
      const ci = Number(req.body.coverIndex) || 0;
      if (imgs.length && ci >= 0 && ci < imgs.length) {
        const [picked] = imgs.splice(ci, 1);
        imgs.unshift(picked);
      }
      dataUpdate.images = JSON.stringify(imgs);
    }

    const listing = await prisma.listing.update({
      where: { id: req.params.id },
      data: dataUpdate,
      include: {
        submittedBy: { select: { id: true, name: true, whatsapp: true } },
      },
    });

    res.json({
      message: 'Annonce publiée',
      listing: { ...listing, images: parseImages(listing.images) },
    });
  } catch (err) {
    console.error('approveListing:', err);
    // Colonne paymentLink absente → créer puis réessayer une fois
    if (err.message && err.message.includes('paymentLink')) {
      try {
        await prisma.$executeRawUnsafe('ALTER TABLE "listings" ADD COLUMN IF NOT EXISTS "paymentLink" TEXT');
        const dataUpdate = {
          status: 'PUBLISHED',
          publishedAt: new Date(),
        };
        if (req.body.city) dataUpdate.city = String(req.body.city).toUpperCase();
        if (req.body.visitPrice !== undefined && req.body.visitPrice !== null && req.body.visitPrice !== '') {
          dataUpdate.visitPrice = Number(req.body.visitPrice);
        }
        if (req.body.paymentLink !== undefined) {
          dataUpdate.paymentLink = String(req.body.paymentLink || '').trim() || null;
        }
        if (req.body.coverIndex != null || req.body.images) {
          const existing = await prisma.listing.findUnique({ where: { id: req.params.id } });
          let imgs = parseImages(existing?.images);
          if (Array.isArray(req.body.images) && req.body.images.length) imgs = req.body.images;
          const ci = Number(req.body.coverIndex) || 0;
          if (imgs.length && ci >= 0 && ci < imgs.length) {
            const [picked] = imgs.splice(ci, 1);
            imgs.unshift(picked);
          }
          dataUpdate.images = JSON.stringify(imgs);
        }
        const listing = await prisma.listing.update({
          where: { id: req.params.id },
          data: dataUpdate,
          include: { submittedBy: { select: { id: true, name: true, whatsapp: true } } },
        });
        return res.json({
          message: 'Annonce publiée',
          listing: { ...listing, images: parseImages(listing.images) },
        });
      } catch (err2) {
        console.error('approveListing retry:', err2);
        return res.status(500).json({ error: 'Erreur serveur', detail: err2.message });
      }
    }
    res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
}

async function rejectListing(req, res) {
  try {
    const reason = req.body.reason || 'Non conforme';
    const listing = await prisma.listing.update({
      where: { id: req.params.id },
      data: { status: 'REJECTED' },
      include: { submittedBy: { select: { whatsapp: true, name: true } } },
    });
    res.json({ message: 'Logement refusé', listing });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}

async function adminDeleteListing(req, res) {
  try {
    await prisma.listing.delete({ where: { id: req.params.id } });
    res.json({ message: 'Annonce supprimée' });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}

async function adminGetListings(req, res) {
  try {
    const where = { status: 'PUBLISHED' };
    if (req.query.city) where.city = String(req.query.city).toUpperCase();
    const listings = await prisma.listing.findMany({
      where,
      orderBy: { publishedAt: 'desc' },
    });
    res.json({
      listings: listings.map((l) => ({ ...l, images: parseImages(l.images) })),
    });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}

module.exports = {
  submitListing,
  mySubmissions,
  updateMyListing,
  deleteMyListing,
  getPublishedListings,
  getListingById,
  createPublishedListing,
  getPendingSubmissions,
  approveListing,
  rejectListing,
  adminDeleteListing,
  adminGetListings,
  TYPE_LABELS,
};
