const mongoose = require('mongoose');

const NotificationSchema = new mongoose.Schema({
  type:   { type: String },
  text:   { type: String },
  fromId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  postId: { type: mongoose.Schema.Types.ObjectId, ref: 'Post' },
  read:   { type: Boolean, default: false },
  time:   { type: Date, default: Date.now }
});

const UserSchema = new mongoose.Schema({
  realName:        { type: String, required: true, trim: true },
  username:        { type: String, required: true, unique: true, trim: true },
  email:           { type: String, required: true, unique: true, trim: true, lowercase: true },
  matric:          { type: String, trim: true, uppercase: true, default: '' },
  password:        { type: String, required: true },
  role:            { type: String, enum: ['student', 'staff'], required: true },
  department:      { type: String, trim: true, default: '' },
  level:           { type: String, default: '' },
  avatar:          { type: String, default: '' },
  bio:             { type: String, default: '' },
  idCardUrl:       { type: String, default: null },
  idVerified:      { type: Boolean, default: false },
  idRejected:      { type: Boolean, default: false },
  rejectionReason: { type: String, default: '' },
  isAdmin:         { type: Boolean, default: false },
  friends:         [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  friendRequests:  [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  sentRequests:    [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  blockedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  notifications:   [NotificationSchema],
  otp:             { type: String },
  otpExpiry:       { type: Date },
  pushToken: { type: String, default: null },
}, { timestamps: true });

module.exports = mongoose.model('User', UserSchema);