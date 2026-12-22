import multer from "multer";

const storage = multer.memoryStorage();

const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      const error = new Error("Only JPEG, PNG, WEBP or GIF images are allowed");
      error.statusCode = 400;
      cb(error);
    }
  },
});

export default upload;
