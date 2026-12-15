/**
 * PropertyPro - Upload Image Processing
 *
 * Sharp-based optimisation applied to images on their way into storage,
 * shared by the provider (which processes every upload) and the branding
 * upload path (which needs the resulting format to name the object).
 *
 * Server-side only.
 */

import sharp from "sharp";
import type { StorageUploadOptions } from "./types";

/**
 * Optimise an image buffer.
 *
 * Property photos are deliberately not resized — that used to introduce black
 * padding — so only an explicit "fill"/"fit" crop resizes anything. Carried
 * over unchanged from the previous R2-only implementation.
 */
export async function processImage(
  buffer: Buffer,
  options: StorageUploadOptions = {}
): Promise<{ buffer: Buffer; metadata: sharp.Metadata }> {
  let image = sharp(buffer);

  const metadata = await image.metadata();

  // Parse quality option - handle both string and number
  let qualityValue = 80; // default
  if (options.quality) {
    if (typeof options.quality === "string") {
      const parsed = parseInt(options.quality);
      qualityValue = isNaN(parsed) ? 80 : parsed;
    } else {
      qualityValue = options.quality;
    }
  }

  if (options.width || options.height) {
    // "preserve" keeps the original dimensions; anything other than an
    // explicit fill/fit crop skips resizing entirely.
    if (options.crop === "fill" || options.crop === "fit") {
      const resizeOptions: sharp.ResizeOptions = {
        fit: options.crop === "fill" ? "cover" : "inside",
      };

      if (options.width) resizeOptions.width = options.width;
      if (options.height) resizeOptions.height = options.height;

      image = image.resize(resizeOptions);
    }
  }

  // Optimize based on format
  if (metadata.format === "jpeg" || metadata.format === "jpg") {
    image = image.jpeg({ quality: qualityValue });
  } else if (metadata.format === "png") {
    image = image.png({ quality: qualityValue });
  } else if (metadata.format === "webp") {
    image = image.webp({ quality: qualityValue });
  }

  const processedBuffer = await image.toBuffer();
  const processedMetadata = await sharp(processedBuffer).metadata();

  return { buffer: processedBuffer, metadata: processedMetadata };
}

