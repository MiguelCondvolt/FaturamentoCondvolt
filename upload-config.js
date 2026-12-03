const configured = process.env.MAX_UPLOAD_MB;
const maxUploadMb = configured === undefined || configured === '' ? 1024 : Number(configured);
if (!Number.isInteger(maxUploadMb) || maxUploadMb < 1 || maxUploadMb > 1024) {
  throw new Error('MAX_UPLOAD_MB deve ser um número inteiro entre 1 e 1024.');
}
module.exports = { maxUploadMb, maxUploadBytes: maxUploadMb * 1024 * 1024 };
