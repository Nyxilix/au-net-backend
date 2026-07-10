const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const multer = require('multer');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Storage for ID cards
const idCardStorage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder:         'aunet/id-cards',
    allowed_formats: ['jpg', 'jpeg', 'png', 'pdf'],
    resource_type:  'auto',
  },
});

// Storage for post media (images and videos)
const mediaStorage = new CloudinaryStorage({
  cloudinary,
  params: async (req, file) => {
    const isVideo = file.mimetype.startsWith('video/');
    return {
      folder:        'aunet/posts',
      resource_type: isVideo ? 'video' : 'image',
      allowed_formats: ['jpg', 'jpeg', 'png', 'gif', 'mp4', 'mov', 'avi', 'webm'],
    };
  },
});

const uploadIDCard = multer({ storage: idCardStorage });
const uploadMedia  = multer({ storage: mediaStorage });

module.exports = { cloudinary, uploadIDCard, uploadMedia };