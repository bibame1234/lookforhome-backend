const express = require('express');
const router = express.Router();

const { authenticate, requireRole, optionalAuth } = require('../middleware/auth');

const authCtrl = require('../controllers/authController');
const listingCtrl = require('../controllers/listingController');
const visitCtrl = require('../controllers/visitController');
const userCtrl = require('../controllers/userController');
const favCtrl = require('../controllers/favoriteController');
const settingsCtrl = require('../controllers/settingsController');
const vehicleCtrl = require('../controllers/vehicleController');
const uploadCtrl = require('../controllers/uploadController');
const upload = require('../middleware/upload');

// Debug handlers paiement
console.log('[routes] visitCtrl.initiatePayment =', typeof visitCtrl.initiatePayment);


function ensure(fn, name) {
  if (typeof fn !== 'function') {
    console.error('[ROUTES] Handler manquant:', name);
    return (req, res) => res.status(500).json({ error: 'Handler manquant: ' + name });
  }
  return fn;
}

// ========== UPLOAD ==========
router.post(
  '/upload',
  authenticate,
  upload.array('images', 10),
  ensure(uploadCtrl.uploadImages, 'uploadImages')
);

// ========== AUTH ==========
router.post('/auth/register', ensure(authCtrl.register, 'register'));
router.post('/auth/login', ensure(authCtrl.login, 'login'));
router.get('/auth/me', authenticate, ensure(authCtrl.me, 'me'));

// ========== SETTINGS ==========
router.get('/settings', ensure(settingsCtrl.getPublicSettings, 'getPublicSettings'));
router.post('/support', authenticate, ensure(settingsCtrl.contactSupport, 'contactSupport'));

// ========== LISTINGS – Bailleur ==========
router.post('/listings/submit', authenticate, requireRole('LANDLORD'), ensure(listingCtrl.submitListing, 'submitListing'));
router.get('/listings/my/submissions', authenticate, requireRole('LANDLORD'), ensure(listingCtrl.mySubmissions, 'mySubmissions'));
router.put('/listings/:id', authenticate, requireRole('LANDLORD'), ensure(listingCtrl.updateMyListing, 'updateMyListing'));
router.delete('/listings/:id', authenticate, requireRole('LANDLORD'), ensure(listingCtrl.deleteMyListing, 'deleteMyListing'));

// ========== LISTINGS – public ==========
router.get('/listings', optionalAuth, ensure(listingCtrl.getPublishedListings, 'getPublishedListings'));
router.get('/listings/:id', optionalAuth, ensure(listingCtrl.getListingById, 'getListingById'));

// ========== VISITES / PAIEMENT ==========
router.post('/visits/initiate', authenticate, requireRole('TENANT'), ensure(visitCtrl.initiatePayment, 'initiatePayment'));
router.post('/visits/start-link-payment', authenticate, requireRole('TENANT'), ensure(visitCtrl.startLinkPayment, 'startLinkPayment'));
router.post('/visits/claim-link-payment', authenticate, requireRole('TENANT'), ensure(visitCtrl.claimLinkPayment, 'claimLinkPayment'));
router.post('/visits/recover', authenticate, requireRole('TENANT'), ensure(visitCtrl.recoverMyPayments, 'recoverMyPayments'));
router.get('/visits/status/:transactionId', authenticate, requireRole('TENANT'), ensure(visitCtrl.checkPaymentStatus, 'checkPaymentStatus'));
router.post('/visits/confirm-simulation', authenticate, requireRole('TENANT'), ensure(visitCtrl.confirmSimulation, 'confirmSimulation'));
router.post('/visits/webhook', ensure(visitCtrl.campayWebhook, 'campayWebhook'));
router.post('/visits/webhook/camerpay', ensure(visitCtrl.camerpayWebhook, 'camerpayWebhook'));
router.post('/visits/unlock', authenticate, requireRole('TENANT'), ensure(visitCtrl.unlockListing, 'unlockListing'));
router.get('/visits/my-unlocks', authenticate, requireRole('TENANT'), ensure(visitCtrl.myUnlocks, 'myUnlocks'));
router.delete('/visits/unlock/:listingId', authenticate, requireRole('TENANT'), ensure(visitCtrl.removeUnlock, 'removeUnlock'));

// ========== FAVORIS ==========
router.post('/favorites', authenticate, requireRole('TENANT'), ensure(favCtrl.addFavorite, 'addFavorite'));
router.delete('/favorites/:listingId', authenticate, requireRole('TENANT'), ensure(favCtrl.removeFavorite, 'removeFavorite'));
router.get('/favorites', authenticate, requireRole('TENANT'), ensure(favCtrl.getFavorites, 'getFavorites'));

// ========== ADMIN ==========
router.get('/admin/stats', authenticate, requireRole('ADMIN'), ensure(userCtrl.getStats, 'getStats'));
router.get('/admin/landlords', authenticate, requireRole('ADMIN'), ensure(userCtrl.getLandlords, 'getLandlords'));
router.get('/admin/tenants', authenticate, requireRole('ADMIN'), ensure(userCtrl.getTenants, 'getTenants'));
router.delete('/admin/tenants/:id', authenticate, requireRole('ADMIN'), ensure(userCtrl.deleteTenant, 'deleteTenant'));
router.delete('/admin/landlords/:id', authenticate, requireRole('ADMIN'), ensure(userCtrl.deleteLandlord, 'deleteLandlord'));

router.get('/admin/submissions', authenticate, requireRole('ADMIN'), ensure(listingCtrl.getPendingSubmissions, 'getPendingSubmissions'));
router.patch('/admin/listings/:id/approve', authenticate, requireRole('ADMIN'), ensure(listingCtrl.approveListing, 'approveListing'));
router.patch('/admin/listings/:id/reject', authenticate, requireRole('ADMIN'), ensure(listingCtrl.rejectListing, 'rejectListing'));
router.get('/admin/listings', authenticate, requireRole('ADMIN'), ensure(listingCtrl.adminGetListings, 'adminGetListings'));
router.post('/admin/listings', authenticate, requireRole('ADMIN'), ensure(listingCtrl.createPublishedListing, 'createPublishedListing'));
router.delete('/admin/listings/:id', authenticate, requireRole('ADMIN'), ensure(listingCtrl.adminDeleteListing, 'adminDeleteListing'));

router.get('/admin/visits', authenticate, requireRole('ADMIN'), ensure(visitCtrl.adminGetVisits, 'adminGetVisits'));
router.delete('/admin/visits/:id', authenticate, requireRole('ADMIN'), ensure(visitCtrl.adminDeleteVisit, 'adminDeleteVisit'));
router.delete('/admin/visits', authenticate, requireRole('ADMIN'), ensure(visitCtrl.adminClearVisits, 'adminClearVisits'));

router.get('/admin/settings', authenticate, requireRole('ADMIN'), ensure(settingsCtrl.getAdminSettings, 'getAdminSettings'));
router.put('/admin/settings', authenticate, requireRole('ADMIN'), ensure(settingsCtrl.updateSettings, 'updateSettings'));
router.post('/admin/notifications', authenticate, requireRole('ADMIN'), ensure(settingsCtrl.sendNotifications, 'sendNotifications'));

// ========== VEHICLES (chauffeurs) ==========
router.post('/vehicles/submit', authenticate, requireRole('DRIVER'), ensure(vehicleCtrl.submit, 'vehicle.submit'));
router.get('/vehicles/my/submissions', authenticate, requireRole('DRIVER'), ensure(vehicleCtrl.mySubmissions, 'vehicle.mySubmissions'));
router.get('/vehicles', optionalAuth, ensure(vehicleCtrl.published, 'vehicle.published'));
router.get('/admin/vehicles', authenticate, requireRole('ADMIN'), ensure(vehicleCtrl.adminList, 'vehicle.adminList'));
router.patch('/admin/vehicles/:id/approve', authenticate, requireRole('ADMIN'), ensure(vehicleCtrl.approve, 'vehicle.approve'));
router.patch('/admin/vehicles/:id/reject', authenticate, requireRole('ADMIN'), ensure(vehicleCtrl.reject, 'vehicle.reject'));
router.post('/admin/vehicles', authenticate, requireRole('ADMIN'), ensure(vehicleCtrl.adminCreate, 'vehicle.adminCreate'));

module.exports = router;
