const prisma = require('../utils/prisma');

let campay;
try {
  campay = require('../services/campay');
} catch (e) {
  campay = { isConfigured: () => false };
}

let camerpay;
try {
  camerpay = require('../services/camerpay');
} catch (e) {
  camerpay = { isConfigured: () => false };
}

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

async function buildUnlockedPayload(listingId, unlockedAt) {
  const full = await prisma.listing.findUnique({
    where: { id: listingId },
    include: {
      landlord: { select: { id: true, name: true, whatsapp: true } },
      submittedBy: { select: { id: true, name: true, whatsapp: true } },
    },
  });
  if (!full) return null;
  const imgs = parseImages(full.images);
  const contact = full.landlord?.whatsapp || full.submittedBy?.whatsapp || null;
  const isFree = Number(full.visitPrice) <= 0;
  // Gratuit : pas d'expiration ; payant : 3 jours
  const base = unlockedAt ? new Date(unlockedAt).getTime() : Date.now();
  const until = isFree ? null : new Date(base + 3 * 24 * 60 * 60 * 1000).toISOString();
  return {
    unlockedUntil: until,
    isFree,
    listing: {
      id: full.id,
      isUnlocked: true,
      isFree,
      images: imgs,
      coverImage: imgs[0] || null,
      contactWhatsapp: contact,
      landlord: full.landlord || full.submittedBy,
      neighborhood: full.neighborhood,
      type: full.type,
      description: full.description,
      visitPrice: full.visitPrice,
    },
  };
}

async function initiatePayment(req, res) {
  try {
    const { listingId, phone, paymentMethod = 'MTN_MOMO' } = req.body || {};
    const userId = req.user.id;

    if (!listingId) return res.status(400).json({ error: 'listingId requis' });

    const listing = await prisma.listing.findFirst({
      where: { id: listingId, status: 'PUBLISHED' },
    });
    if (!listing) return res.status(404).json({ error: 'Annonce introuvable' });

    const existing = await prisma.unlockedListing.findUnique({
      where: { userId_listingId: { userId, listingId } },
    });
    const amount = Number(listing.visitPrice) || 0;
    if (existing) {
      const threeDays = 3 * 24 * 60 * 60 * 1000;
      const stillValid =
        amount <= 0 ||
        Date.now() - new Date(existing.unlockedAt).getTime() < threeDays;
      if (stillValid) {
        const payload = await buildUnlockedPayload(listingId, existing.unlockedAt);
        return res.json({
          message: 'Ce logement est déjà débloqué pour vous',
          alreadyUnlocked: true,
          unlocked: true,
          ...payload,
        });
      }
    }

    // Gratuit : pas de téléphone / paiement requis
    if (amount <= 0) {
      await prisma.unlockedListing.upsert({
        where: { userId_listingId: { userId, listingId } },
        create: { userId, listingId, unlockedAt: new Date() },
        update: { unlockedAt: new Date() },
      });
      await prisma.visit.create({
        data: {
          userId,
          listingId,
          amount: 0,
          paymentMethod: 'FREE',
          transactionId: `FREE-${Date.now()}`,
          status: 'SUCCESS',
        },
      }).catch(() => {});
      const payload = await buildUnlockedPayload(listingId, new Date());
      return res.status(201).json({
        mode: 'free',
        alreadyUnlocked: true,
        unlocked: true,
        message: 'Accès gratuit activé',
        ...payload,
      });
    }

    if (!phone) return res.status(400).json({ error: 'Numéro Mobile Money requis' });

    // 1) CamerPay (prioritaire si token présent)
    if (camerpay.isConfigured && camerpay.isConfigured()) {
      const invoiceId = `LFH-${String(userId).slice(-6)}-${String(listingId).slice(-6)}-${Date.now()}`;
      const result = await camerpay.initiatePayment({
        amount,
        phone,
        paymentMethod,
        invoiceId,
        description: `LookForHome – ${listing.neighborhood || 'visite'}`,
        // callback/return fournis par défaut dans camerpay.js (obligatoires API)
      });

      const txId = result.transaction_uuid || result.uuid || result.id || invoiceId;
      const visit = await prisma.visit.create({
        data: {
          userId,
          listingId,
          amount,
          paymentMethod,
          transactionId: String(txId),
          status: 'PENDING',
        },
      });

      return res.status(201).json({
        mode: 'camerpay',
        message: 'Paiement CamerPay initié',
        visitId: visit.id,
        transactionId: visit.transactionId,
        amount,
        payUrl: result.pay_url || result.redirect_url || null,
      });
    }

    // 2) Campay
    if (campay.isConfigured && campay.isConfigured()) {
      const externalRef = `LFH-${String(userId).slice(-6)}-${String(listingId).slice(-6)}-${Date.now()}`;
      const collect = await campay.initCollect({
        amount,
        phone,
        description: `LookForHome – visite ${listing.neighborhood}`,
        externalReference: externalRef,
      });
      const visit = await prisma.visit.create({
        data: {
          userId,
          listingId,
          amount,
          paymentMethod,
          transactionId: collect.reference || collect.trx_ref || externalRef,
          status: 'PENDING',
        },
      });
      return res.status(201).json({
        mode: 'campay',
        message: 'Paiement initié',
        visitId: visit.id,
        transactionId: visit.transactionId,
        amount,
        ussdCode: collect.ussd_code || null,
      });
    }

    // 3) Simulation
    const visit = await prisma.visit.create({
      data: {
        userId,
        listingId,
        amount,
        paymentMethod,
        transactionId: `SIM-${Date.now()}`,
        status: 'PENDING',
      },
    });
    return res.status(201).json({
      mode: 'simulation',
      message: 'Mode simulation (aucun prestataire configuré)',
      visitId: visit.id,
      transactionId: visit.transactionId,
      amount,
      ussdCode: paymentMethod === 'ORANGE_MONEY' ? '#150*50#' : '*126#',
    });
  } catch (err) {
    console.error('initiatePayment:', err);
    return res.status(500).json({
      error: err.message || 'Erreur serveur',
      detail: err.message || String(err),
    });
  }
}

async function completeUnlock(visit) {
  if (!visit) return;
  await prisma.visit.update({
    where: { id: visit.id },
    data: { status: 'SUCCESS' },
  }).catch(() => {});
  await prisma.unlockedListing.upsert({
    where: { userId_listingId: { userId: visit.userId, listingId: visit.listingId } },
    create: { userId: visit.userId, listingId: visit.listingId, unlockedAt: new Date() },
    update: { unlockedAt: new Date() },
  });
}

async function confirmSimulation(req, res) {
  try {
    const { transactionId, listingId } = req.body || {};
    const userId = req.user.id;
    let visit = null;

    if (transactionId) {
      visit = await prisma.visit.findFirst({ where: { transactionId, userId } });
    }
    if (!visit && listingId) {
      const listing = await prisma.listing.findFirst({
        where: { id: listingId, status: 'PUBLISHED' },
      });
      if (!listing) return res.status(404).json({ error: 'Annonce introuvable' });
      visit = await prisma.visit.create({
        data: {
          userId,
          listingId,
          amount: listing.visitPrice,
          paymentMethod: 'SIMULATION',
          transactionId: `SIM-${Date.now()}`,
          status: 'PENDING',
        },
      });
    }
    if (!visit) return res.status(404).json({ error: 'Transaction introuvable' });

    await completeUnlock(visit);
    const payload = await buildUnlockedPayload(visit.listingId, new Date());
    return res.json({
      message: 'Paiement confirmé. Photos débloquées 3 jours.',
      unlocked: true,
      ...payload,
    });
  } catch (err) {
    console.error('confirmSimulation:', err);
    return res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
}

async function unlockListing(req, res) {
  try {
    const { listingId, paymentMethod = 'MTN_MOMO', transactionId } = req.body || {};
    const userId = req.user.id;
    if (!listingId) return res.status(400).json({ error: 'listingId requis' });

    const listing = await prisma.listing.findFirst({
      where: { id: listingId, status: 'PUBLISHED' },
    });
    if (!listing) return res.status(404).json({ error: 'Annonce introuvable' });

    const existing = await prisma.unlockedListing.findUnique({
      where: { userId_listingId: { userId, listingId } },
    });
    if (existing) {
      const listingPrice = Number((await prisma.listing.findUnique({ where: { id: listingId }, select: { visitPrice: true } }))?.visitPrice || 0);
      const stillValid =
        listingPrice <= 0 ||
        Date.now() - new Date(existing.unlockedAt).getTime() < 3 * 24 * 60 * 60 * 1000;
      if (stillValid) {
        const payload = await buildUnlockedPayload(listingId, existing.unlockedAt);
        return res.json({
          message: 'Ce logement est déjà débloqué pour vous',
          alreadyUnlocked: true,
          unlocked: true,
          ...payload,
        });
      }
    }

    await prisma.unlockedListing.upsert({
      where: { userId_listingId: { userId, listingId } },
      create: { userId, listingId, unlockedAt: new Date() },
      update: { unlockedAt: new Date() },
    });
    await prisma.visit.create({
      data: {
        userId,
        listingId,
        amount: listing.visitPrice,
        paymentMethod,
        transactionId: transactionId || `SIM-${Date.now()}`,
        status: 'SUCCESS',
      },
    });

    const payload = await buildUnlockedPayload(listingId, new Date());
    return res.status(201).json({
      message: 'Visite payée. Photos accessibles 3 jours.',
      unlocked: true,
      ...payload,
    });
  } catch (err) {
    console.error('unlockListing:', err);
    return res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
}

async function checkPaymentStatus(req, res) {
  try {
    const { transactionId } = req.params;
    const visit = await prisma.visit.findFirst({
      where: { transactionId, userId: req.user.id },
    });
    if (!visit) return res.status(404).json({ error: 'Transaction introuvable' });

    if (visit.status === 'SUCCESS') {
      const payload = await buildUnlockedPayload(visit.listingId, new Date());
      return res.json({ status: 'SUCCESSFUL', unlocked: true, ...payload });
    }

    if (String(transactionId).startsWith('SIM-')) {
      return res.json({ status: visit.status || 'PENDING', unlocked: false });
    }

    // CamerPay status
    if (camerpay.isConfigured && camerpay.isConfigured()) {
      try {
        const st = await camerpay.getStatus(transactionId);
        const status = String(st.status || st.transaction_status || '').toLowerCase();
        if (['completed', 'successful', 'success', 'paid'].includes(status)) {
          await completeUnlock(visit);
          const payload = await buildUnlockedPayload(visit.listingId, new Date());
          return res.json({ status: 'SUCCESSFUL', unlocked: true, ...payload });
        }
        if (['failed', 'failure', 'cancelled', 'canceled'].includes(status)) {
          await prisma.visit.update({ where: { id: visit.id }, data: { status: 'FAILED' } });
          return res.json({ status: 'FAILED', unlocked: false });
        }
        return res.json({ status: status.toUpperCase() || 'PENDING', unlocked: false });
      } catch (e) {
        console.warn('camerpay status', e.message);
      }
    }

    // Campay status
    if (campay.isConfigured && campay.isConfigured()) {
      try {
        const st = await campay.getStatus(transactionId);
        const status = String(st.status || st.transaction_status || '').toUpperCase();
        if (status === 'SUCCESSFUL' || status === 'SUCCESS') {
          await completeUnlock(visit);
          const payload = await buildUnlockedPayload(visit.listingId, new Date());
          return res.json({ status: 'SUCCESSFUL', unlocked: true, ...payload });
        }
        if (status === 'FAILED' || status === 'FAILURE') {
          await prisma.visit.update({ where: { id: visit.id }, data: { status: 'FAILED' } });
          return res.json({ status: 'FAILED', unlocked: false });
        }
        return res.json({ status: status || 'PENDING', unlocked: false });
      } catch (e) {
        console.warn('campay status', e.message);
      }
    }

    return res.json({ status: visit.status || 'PENDING', unlocked: false });
  } catch (err) {
    console.error('checkPaymentStatus', err);
    return res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
}

async function campayWebhook(req, res) {
  try {
    const body = req.body || {};
    const ref = body.reference || body.external_reference || body.trx_ref;
    const status = String(body.status || '').toUpperCase();
    if (!ref) return res.status(400).json({ error: 'reference manquante' });
    const visit = await prisma.visit.findFirst({ where: { transactionId: ref } });
    if (!visit) return res.status(404).json({ error: 'visite introuvable' });
    if (status === 'SUCCESSFUL' || status === 'SUCCESS') {
      await completeUnlock(visit);
      return res.json({ ok: true, unlocked: true });
    }
    if (status === 'FAILED') {
      await prisma.visit.update({ where: { id: visit.id }, data: { status: 'FAILED' } });
    }
    return res.json({ ok: true, status });
  } catch (err) {
    return res.status(500).json({ error: 'Erreur serveur' });
  }
}

async function myUnlocks(req, res) {
  try {
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    // Payants : max 3 jours ; gratuits : restent visibles sans expiration
    const unlocks = await prisma.unlockedListing.findMany({
      where: {
        userId: req.user.id,
        OR: [
          { unlockedAt: { gte: threeDaysAgo } },
          { listing: { visitPrice: { lte: 0 } } },
        ],
      },
      include: {
        listing: {
          select: {
            id: true, type: true, neighborhood: true, images: true, visitPrice: true, status: true,
            description: true,
          },
        },
      },
      orderBy: { unlockedAt: 'desc' },
    });
    res.json({
      unlocks: unlocks.map((u) => {
        const isFree = Number(u.listing?.visitPrice || 0) <= 0;
        return {
          ...u,
          isFree,
          // gratuit : pas de date de fin
          expiresAt: isFree
            ? null
            : new Date(new Date(u.unlockedAt).getTime() + 3 * 24 * 60 * 60 * 1000).toISOString(),
          listing: u.listing
            ? { ...u.listing, images: parseImages(u.listing.images), isFree }
            : null,
        };
      }),
    });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}

async function adminGetVisits(req, res) {
  try {
    const visits = await prisma.visit.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, email: true, whatsapp: true } },
        listing: { select: { id: true, type: true, neighborhood: true } },
      },
    });
    res.json({ visits });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}

async function adminDeleteVisit(req, res) {
  try {
    await prisma.visit.delete({ where: { id: req.params.id } });
    res.json({ message: 'Visite supprimée' });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}

async function adminClearVisits(req, res) {
  try {
    await prisma.visit.deleteMany({});
    res.json({ message: 'Historique vidé' });
  } catch (err) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
}


async function removeUnlock(req, res) {
  try {
    const listingId = req.params.listingId || (req.body && req.body.listingId);
    if (!listingId) return res.status(400).json({ error: 'listingId requis' });
    await prisma.unlockedListing.deleteMany({
      where: { userId: req.user.id, listingId },
    });
    return res.json({ message: 'Logement retires de vos debloques', listingId });
  } catch (err) {
    console.error('removeUnlock:', err);
    return res.status(500).json({ error: 'Erreur serveur', detail: err.message });
  }
}

async function camerpayWebhook(req, res) {
  try {
    const body = req.body || {};
    // form-urlencoded ou JSON
    const uuid = body.uuid || body.transaction_uuid || body.transactionId;
    const status = String(body.status || '').toLowerCase();
    const invoiceId = body.invoice_id || body.merchant_invoice_id;
    if (!uuid && !invoiceId) return res.status(400).json({ error: 'uuid manquant' });

    let visit = null;
    if (uuid) visit = await prisma.visit.findFirst({ where: { transactionId: String(uuid) } });
    if (!visit && invoiceId) visit = await prisma.visit.findFirst({ where: { transactionId: String(invoiceId) } });
    if (!visit) return res.status(404).json({ error: 'visite introuvable' });

    if (['completed', 'successful', 'success', 'paid'].includes(status)) {
      await completeUnlock(visit);
      return res.json({ ok: true, unlocked: true });
    }
    if (['failed', 'failure', 'cancelled', 'canceled'].includes(status)) {
      await prisma.visit.update({ where: { id: visit.id }, data: { status: 'FAILED' } });
    }
    return res.json({ ok: true, status });
  } catch (err) {
    console.error('camerpayWebhook', err);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
}

module.exports = {
  initiatePayment,
  camerpayWebhook,
  checkPaymentStatus,
  confirmSimulation,
  campayWebhook,
  unlockListing,
  myUnlocks,
  adminGetVisits,
  adminDeleteVisit,
  adminClearVisits,
  removeUnlock,
};
