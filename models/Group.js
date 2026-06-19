const mongoose = require('mongoose');

const GroupSchema = new mongoose.Schema({
  name:        { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  avatar:      { type: String, default: '' },
  coverColor:  { type: String, default: '#5C3317' },
  admin:       { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  moderators:  [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  members:     [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  joinRequests:[{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  isPrivate:   { type: Boolean, default: false },
  department:  { type: String, default: '' },
}, { timestamps: true });

module.exports = mongoose.model('Group', GroupSchema);