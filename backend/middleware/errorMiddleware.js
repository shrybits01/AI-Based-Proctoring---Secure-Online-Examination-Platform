const notFound = (req, res, next) => {
  const error = new Error(`Not Found - ${req.originalUrl}`);
  res.status(404);
  next(error);
};

const errorHandler = (err, req, res, next) => {
  let statusCode = res.statusCode === 200 ? 500 : res.statusCode;
  // Errors that carry their own HTTP status (e.g. upload filter) or Multer limit errors.
  if (err.statusCode && statusCode === 500) statusCode = err.statusCode;
  if (err.name === "MulterError") statusCode = 400;
  let message = err.message;
  // Unique-index violations: never echo Mongo's raw text (collection, index and the duplicate value).
  if (err.code === 11000) {
    statusCode = 400;
    message = "A record with these details already exists";
  }
  res.status(statusCode);
  res.json({
    message,
    // Machine-readable reason set by a controller (e.g. THIRD_EYE_REQUIRED). Never an auth code.
    ...(typeof err.apiCode === "string" ? { code: err.apiCode } : {}),
    // The stack's first line repeats the raw message, so it is dropped for duplicate-key errors too.
    stack: process.env.NODE_ENV === "production" || err.code === 11000 ? null : err.stack,
  });
};

export { notFound, errorHandler };
