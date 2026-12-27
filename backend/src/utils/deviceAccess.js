const Device = require('../models/Device');
const AuditLog = require('../models/AuditLog');

// Renvoie null pour un ADMIN (aucune restriction),
// sinon la liste des deviceId attribués à l'utilisateur.
async function getAllowedDeviceIds(user) {
  if (user.role === 'ADMIN') return null;
  return Device.find({ authorizedUsers: user._id }).distinct('deviceId');
}

// Enregistre le refus dans le journal d'audit puis répond 403
async function denyAccess(req, res) {
  await AuditLog.create({
    user: req.user._id,
    userEmail: req.user.email,
    action: 'ACCESS_DENIED',
    resource: req.originalUrl,
    ip: req.ip,
  });
  return res.status(403).json({ success: false, message: 'Accès interdit' });
}

// Un paramètre de filtre doit être un texte simple (pas un objet ni un tableau)
function isInvalidFilter(value) {
  return value !== undefined && typeof value !== 'string';
}

module.exports = { getAllowedDeviceIds, denyAccess, isInvalidFilter };
