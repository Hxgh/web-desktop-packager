import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const ICON_CANDIDATES = [
  "icon.png",
  "public/icon.png",
  "assets/icon.png",
  "src/assets/icon.png",
  "build/icon.png",
  "public/favicon.png",
  "icon.icns",
  "icon.ico",
  "icon.svg",
  "public/icon.svg",
];

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const lenBytes = Buffer.alloc(4);
  lenBytes.writeUInt32BE(data.length, 0);
  const crcBytes = Buffer.alloc(4);
  crcBytes.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([lenBytes, typeBytes, data, crcBytes]);
}

export function encodeRgbaPng(width, height, rgbaPixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const rowLength = 1 + width * 4;
  const raw = Buffer.alloc(rowLength * height);
  for (let y = 0; y < height; y += 1) {
    const srcOffset = y * width * 4;
    const dstOffset = y * rowLength;
    raw[dstOffset] = 0;
    rgbaPixels.copy(raw, dstOffset + 1, srcOffset, srcOffset + width * 4);
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function readPngDimensions(buffer) {
  if (
    buffer.length < 24 ||
    !buffer.subarray(0, 8).equals(PNG_SIGNATURE) ||
    buffer.subarray(12, 16).toString("ascii") !== "IHDR"
  ) {
    throw new Error("Invalid PNG image buffer");
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePngRgba(buffer) {
  const { width, height } = readPngDimensions(buffer);
  let offset = 8;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatParts = [];

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) {
      break;
    }
    const data = buffer.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 6 && colorType !== 2)) {
    return null;
  }

  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const reconstructed = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y += 1) {
    const rowIn = y * (stride + 1);
    const filter = raw[rowIn];
    const rowOut = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[rowIn + 1 + x];
      const left = x >= channels ? reconstructed[rowOut + x - channels] : 0;
      const up = y > 0 ? reconstructed[rowOut - stride + x] : 0;
      const upLeft =
        y > 0 && x >= channels
          ? reconstructed[rowOut - stride + x - channels]
          : 0;

      let out;
      if (filter === 0) out = value;
      else if (filter === 1) out = (value + left) & 0xff;
      else if (filter === 2) out = (value + up) & 0xff;
      else if (filter === 3) out = (value + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) out = (value + paethPredictor(left, up, upLeft)) & 0xff;
      else return null;

      reconstructed[rowOut + x] = out;
    }
  }

  if (channels === 4) {
    return { height, pixels: reconstructed, width };
  }

  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < reconstructed.length; i += 3, j += 4) {
    rgba[j] = reconstructed[i];
    rgba[j + 1] = reconstructed[i + 1];
    rgba[j + 2] = reconstructed[i + 2];
    rgba[j + 3] = 255;
  }
  return { height, pixels: rgba, width };
}

export function resizePngBuffer(pngBuffer, targetSize) {
  const { width, height } = readPngDimensions(pngBuffer);
  if (width === targetSize && height === targetSize) {
    return pngBuffer;
  }

  if (process.platform === "darwin" && existsSync("/usr/bin/sips")) {
    const tempDir = path.join(
      process.env.TMPDIR || "/tmp",
      `wdp-sips-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    mkdirSync(tempDir, { recursive: true });
    try {
      const srcPath = path.join(tempDir, "src.png");
      const outPath = path.join(tempDir, "out.png");
      writeFileSync(srcPath, pngBuffer);
      const res = spawnSync(
        "/usr/bin/sips",
        ["-z", String(targetSize), String(targetSize), srcPath, "--out", outPath],
        { stdio: "ignore" },
      );
      if (res.status === 0 && existsSync(outPath)) {
        return readFileSync(outPath);
      }
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  }

  const decoded = decodePngRgba(pngBuffer);
  if (!decoded) {
    throw new Error(
      `Icon PNG (${width}x${height}) cannot be resized automatically on this host; please provide a 256x256 or 512x512 8-bit RGBA PNG.`,
    );
  }

  const out = Buffer.alloc(targetSize * targetSize * 4);
  for (let dy = 0; dy < targetSize; dy += 1) {
    const sy0 = Math.floor((dy * decoded.height) / targetSize);
    const sy1 = Math.max(
      sy0 + 1,
      Math.floor(((dy + 1) * decoded.height) / targetSize),
    );
    for (let dx = 0; dx < targetSize; dx += 1) {
      const sx0 = Math.floor((dx * decoded.width) / targetSize);
      const sx1 = Math.max(
        sx0 + 1,
        Math.floor(((dx + 1) * decoded.width) / targetSize),
      );
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        for (let sx = sx0; sx < sx1; sx += 1) {
          const idx = (sy * decoded.width + sx) * 4;
          r += decoded.pixels[idx];
          g += decoded.pixels[idx + 1];
          b += decoded.pixels[idx + 2];
          a += decoded.pixels[idx + 3];
          count += 1;
        }
      }
      const dstIdx = (dy * targetSize + dx) * 4;
      out[dstIdx] = Math.round(r / count);
      out[dstIdx + 1] = Math.round(g / count);
      out[dstIdx + 2] = Math.round(b / count);
      out[dstIdx + 3] = Math.round(a / count);
    }
  }
  return encodeRgbaPng(targetSize, targetSize, out);
}

export function pngToIcoBuffer(pngBuffer) {
  const { width, height } = readPngDimensions(pngBuffer);
  const sizedPng =
    width > 256 || height > 256 ? resizePngBuffer(pngBuffer, 256) : pngBuffer;
  const dims = readPngDimensions(sizedPng);

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);

  const entry = Buffer.alloc(16);
  entry[0] = dims.width >= 256 ? 0 : dims.width;
  entry[1] = dims.height >= 256 ? 0 : dims.height;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(sizedPng.length, 8);
  entry.writeUInt32LE(22, 12);

  return Buffer.concat([header, entry, sizedPng]);
}

export function pngToIcnsBuffer(pngBuffer) {
  const { width, height } = readPngDimensions(pngBuffer);
  let sized = pngBuffer;
  if (width < 256 || height < 256) {
    sized = resizePngBuffer(pngBuffer, 512);
  }
  const dims = readPngDimensions(sized);
  const chunkType =
    dims.width >= 1024 ? "ic10" : dims.width >= 512 ? "ic09" : "ic08";

  const chunkHeader = Buffer.alloc(8);
  chunkHeader.write(chunkType, 0, "ascii");
  chunkHeader.writeUInt32BE(8 + sized.length, 4);

  const totalLength = 8 + 8 + sized.length;
  const fileHeader = Buffer.alloc(8);
  fileHeader.write("icns", 0, "ascii");
  fileHeader.writeUInt32BE(totalLength, 4);

  return Buffer.concat([fileHeader, chunkHeader, sized]);
}

export function generateDefaultPng(size = 256) {
  const pixels = Buffer.alloc(size * size * 4);
  const margin = Math.round(size * 0.08);
  const radius = Math.round(size * 0.22);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const dx = Math.max(margin + radius - x, 0, x - (size - 1 - margin - radius));
      const dy = Math.max(margin + radius - y, 0, y - (size - 1 - margin - radius));
      const inside =
        x >= margin &&
        x < size - margin &&
        y >= margin &&
        y < size - margin &&
        dx * dx + dy * dy <= radius * radius;
      if (!inside) {
        continue;
      }

      const t = (x + y) / (2 * size);
      pixels[idx] = Math.round(24 + t * 28);
      pixels[idx + 1] = Math.round(92 + t * 70);
      pixels[idx + 2] = Math.round(210 + t * 35);
      pixels[idx + 3] = 255;

      // Minimal window glyph inside the rounded badge.
      const winLeft = Math.round(size * 0.26);
      const winRight = Math.round(size * 0.74);
      const winTop = Math.round(size * 0.30);
      const winBottom = Math.round(size * 0.70);
      const barBottom = Math.round(size * 0.39);
      if (x >= winLeft && x <= winRight && y >= winTop && y <= winBottom) {
        const border = Math.max(2, Math.round(size * 0.025));
        const onFrame =
          x < winLeft + border ||
          x > winRight - border ||
          y < barBottom ||
          y > winBottom - border;
        if (onFrame) {
          pixels[idx] = 245;
          pixels[idx + 1] = 248;
          pixels[idx + 2] = 255;
        }
      }
    }
  }

  return encodeRgbaPng(size, size, pixels);
}

export function discoverIconPath(cwd) {
  for (const candidate of ICON_CANDIDATES) {
    const fullPath = path.join(cwd, candidate);
    if (existsSync(fullPath)) {
      return fullPath;
    }
  }
  return undefined;
}

export function preparePlatformIcons({ iconPath, workDir }) {
  if (!iconPath) {
    return {};
  }
  if (!existsSync(iconPath)) {
    throw new Error(`Icon file not found: ${iconPath}`);
  }

  const iconsDir = path.join(workDir, ".icons");
  mkdirSync(iconsDir, { recursive: true });
  const ext = path.extname(iconPath).toLowerCase();

  if (ext === ".ico") {
    return { windows: iconPath };
  }
  if (ext === ".icns") {
    return { macos: iconPath };
  }
  if (ext === ".svg") {
    return { linux: iconPath };
  }
  if (ext !== ".png") {
    throw new Error(
      `Unsupported icon format "${ext}". Use .png, .ico, .icns, or .svg.`,
    );
  }

  const pngBuffer = readFileSync(iconPath);
  const dims = readPngDimensions(pngBuffer);
  const linuxPngPath = path.join(iconsDir, "icon-512.png");
  const linuxPng =
    Math.max(dims.width, dims.height) < 256
      ? resizePngBuffer(pngBuffer, 512)
      : pngBuffer;
  writeFileSync(linuxPngPath, linuxPng);

  const icoPath = path.join(iconsDir, "icon.ico");
  writeFileSync(icoPath, pngToIcoBuffer(linuxPng));

  const icnsPath = path.join(iconsDir, "icon.icns");
  if (
    process.platform === "darwin" &&
    existsSync("/usr/bin/sips") &&
    existsSync("/usr/bin/iconutil")
  ) {
    const iconsetDir = path.join(iconsDir, "app.iconset");
    mkdirSync(iconsetDir, { recursive: true });
    const sizes = [
      [16, "16x16"],
      [32, "16x16@2x"],
      [32, "32x32"],
      [64, "32x32@2x"],
      [128, "128x128"],
      [256, "128x128@2x"],
      [256, "256x256"],
      [512, "256x256@2x"],
      [512, "512x512"],
      [1024, "512x512@2x"],
    ];
    let ok = true;
    for (const [px, label] of sizes) {
      const res = spawnSync(
        "/usr/bin/sips",
        ["-z", String(px), String(px), linuxPngPath, "--out", path.join(iconsetDir, `icon_${label}.png`)],
        { stdio: "ignore" },
      );
      if (res.status !== 0) {
        ok = false;
        break;
      }
    }
    if (ok) {
      const iconutilRes = spawnSync(
        "/usr/bin/iconutil",
        ["-c", "icns", iconsetDir, "-o", icnsPath],
        { stdio: "ignore" },
      );
      if (iconutilRes.status !== 0) {
        writeFileSync(icnsPath, pngToIcnsBuffer(linuxPng));
      }
    } else {
      writeFileSync(icnsPath, pngToIcnsBuffer(linuxPng));
    }
  } else {
    writeFileSync(icnsPath, pngToIcnsBuffer(linuxPng));
  }

  return {
    linux: linuxPngPath,
    macos: icnsPath,
    png: linuxPngPath,
    windows: icoPath,
  };
}