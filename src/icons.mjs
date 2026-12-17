import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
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
  "public/favicon.ico",
  "favicon.ico",
  "icon.svg",
  "public/icon.svg",
  "public/favicon.svg",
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

function samplesPerPixel(colorType) {
  switch (colorType) {
    case 0:
    case 3:
      return 1;
    case 2:
      return 3;
    case 4:
      return 2;
    case 6:
      return 4;
    default:
      return 0;
  }
}

export function decodePngRgba(buffer) {
  const { width, height } = readPngDimensions(buffer);
  let offset = 8;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  let trns = null;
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
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "tRNS") {
      trns = data;
    } else if (type === "IDAT") {
      idatParts.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  const spp = samplesPerPixel(colorType);
  if (
    spp === 0 ||
    interlace !== 0 ||
    ![1, 2, 4, 8, 16].includes(bitDepth) ||
    (colorType === 3 && !palette)
  ) {
    return null;
  }

  const bpp = Math.max(1, Math.ceil((spp * bitDepth) / 8));
  const rowBytes = Math.ceil((width * spp * bitDepth) / 8);
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const reconstructed = Buffer.alloc(height * rowBytes);

  for (let y = 0; y < height; y += 1) {
    const rowIn = y * (rowBytes + 1);
    const filter = raw[rowIn];
    const rowOut = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 1) {
      const value = raw[rowIn + 1 + x];
      const left = x >= bpp ? reconstructed[rowOut + x - bpp] : 0;
      const up = y > 0 ? reconstructed[rowOut - rowBytes + x] : 0;
      const upLeft =
        y > 0 && x >= bpp ? reconstructed[rowOut - rowBytes + x - bpp] : 0;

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

  const rgba = Buffer.alloc(width * height * 4);
  const readRawSample = (rowOffset, sampleIndex) => {
    if (bitDepth === 8) {
      return reconstructed[rowOffset + sampleIndex];
    }
    if (bitDepth === 16) {
      return reconstructed[rowOffset + sampleIndex * 2];
    }
    const bitPos = sampleIndex * bitDepth;
    const byteVal = reconstructed[rowOffset + (bitPos >> 3)];
    const shift = 8 - bitDepth - (bitPos & 7);
    const mask = (1 << bitDepth) - 1;
    return (byteVal >> shift) & mask;
  };
  const readSample = (rowOffset, sampleIndex) => {
    const rawSample = readRawSample(rowOffset, sampleIndex);
    if (bitDepth >= 8 || colorType === 3) {
      return rawSample;
    }
    const mask = (1 << bitDepth) - 1;
    return Math.round((rawSample * 255) / mask);
  };

  for (let y = 0; y < height; y += 1) {
    const rowOut = y * rowBytes;
    for (let x = 0; x < width; x += 1) {
      const dst = (y * width + x) * 4;
      const baseSample = x * spp;

      if (colorType === 6) {
        rgba[dst] = readSample(rowOut, baseSample);
        rgba[dst + 1] = readSample(rowOut, baseSample + 1);
        rgba[dst + 2] = readSample(rowOut, baseSample + 2);
        rgba[dst + 3] = readSample(rowOut, baseSample + 3);
      } else if (colorType === 2) {
        const r = readSample(rowOut, baseSample);
        const g = readSample(rowOut, baseSample + 1);
        const b = readSample(rowOut, baseSample + 2);
        let a = 255;
        if (trns && trns.length >= 6) {
          const tr = trns.readUInt16BE(0) & 0xff;
          const tg = trns.readUInt16BE(2) & 0xff;
          const tb = trns.readUInt16BE(4) & 0xff;
          if (r === tr && g === tg && b === tb) {
            a = 0;
          }
        }
        rgba[dst] = r;
        rgba[dst + 1] = g;
        rgba[dst + 2] = b;
        rgba[dst + 3] = a;
      } else if (colorType === 3) {
        const idx = readSample(rowOut, baseSample);
        const pOff = idx * 3;
        rgba[dst] = pOff + 2 < palette.length ? palette[pOff] : 0;
        rgba[dst + 1] = pOff + 2 < palette.length ? palette[pOff + 1] : 0;
        rgba[dst + 2] = pOff + 2 < palette.length ? palette[pOff + 2] : 0;
        rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
      } else if (colorType === 0) {
        const rawGray = readRawSample(rowOut, baseSample);
        const gray = readSample(rowOut, baseSample);
        let a = 255;
        if (trns && trns.length >= 2) {
          const trnsVal = bitDepth === 16 ? trns.readUInt16BE(0) >> 8 : trns.readUInt16BE(0);
          if (trnsVal === rawGray) {
            a = 0;
          }
        }
        rgba[dst] = gray;
        rgba[dst + 1] = gray;
        rgba[dst + 2] = gray;
        rgba[dst + 3] = a;
      } else if (colorType === 4) {
        const gray = readSample(rowOut, baseSample);
        const a = readSample(rowOut, baseSample + 1);
        rgba[dst] = gray;
        rgba[dst + 1] = gray;
        rgba[dst + 2] = gray;
        rgba[dst + 3] = a;
      }
    }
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
      os.tmpdir(),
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
      `Icon PNG (${width}x${height}) cannot be resized automatically on this host; please provide a 256x256 or 512x512 PNG.`,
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
    width > 256 || height > 256 || width !== height
      ? resizePngBuffer(pngBuffer, Math.min(256, Math.max(width, height)))
      : pngBuffer;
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

function icnsChunk(type, payload) {
  const header = Buffer.alloc(8);
  header.write(type, 0, "ascii");
  header.writeUInt32BE(8 + payload.length, 4);
  return Buffer.concat([header, payload]);
}

export function pngToIcnsBuffer(pngBuffer) {
  const { width, height } = readPngDimensions(pngBuffer);
  const maxDim = Math.max(width, height);
  const chunks = [];

  if (maxDim >= 1024) {
    chunks.push(icnsChunk("ic10", resizePngBuffer(pngBuffer, 1024)));
  }
  if (maxDim >= 512) {
    chunks.push(icnsChunk("ic09", resizePngBuffer(pngBuffer, 512)));
    chunks.push(icnsChunk("ic08", resizePngBuffer(pngBuffer, 256)));
  } else {
    chunks.push(icnsChunk("ic08", resizePngBuffer(pngBuffer, 256)));
    chunks.push(icnsChunk("ic09", resizePngBuffer(pngBuffer, 512)));
  }

  const body = Buffer.concat(chunks);
  const fileHeader = Buffer.alloc(8);
  fileHeader.write("icns", 0, "ascii");
  fileHeader.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([fileHeader, body]);
}

export function rasterizeSvgToPng(svgPath, size = 512) {
  const tempDir = path.join(
    os.tmpdir(),
    `wdp-svg-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(tempDir, { recursive: true });
  const outPng = path.join(tempDir, "icon.png");

  try {
    if (process.platform === "darwin" && existsSync("/usr/bin/qlmanage")) {
      const res = spawnSync(
        "/usr/bin/qlmanage",
        ["-t", "-s", String(size), "-o", tempDir, svgPath],
        { stdio: "ignore" },
      );
      const qlOut = path.join(tempDir, `${path.basename(svgPath)}.png`);
      if (res.status === 0 && existsSync(qlOut)) {
        return resizePngBuffer(readFileSync(qlOut), size);
      }
    }

    const candidates = [
      ["rsvg-convert", ["-w", String(size), "-h", String(size), svgPath, "-o", outPng]],
      ["resvg", ["-w", String(size), "-h", String(size), svgPath, outPng]],
      ["magick", ["-background", "none", svgPath, "-resize", `${size}x${size}`, outPng]],
      ["inkscape", [svgPath, "--export-type=png", `-w`, String(size), `-h`, String(size), "-o", outPng]],
    ];

    for (const [cmd, args] of candidates) {
      const res = spawnSync(cmd, args, {
        shell: process.platform === "win32",
        stdio: "ignore",
      });
      if (res.status === 0 && existsSync(outPng)) {
        return resizePngBuffer(readFileSync(outPng), size);
      }
    }

    if (process.platform === "darwin" && existsSync("/usr/bin/sips")) {
      const res = spawnSync(
        "/usr/bin/sips",
        ["-s", "format", "png", "-z", String(size), String(size), svgPath, "--out", outPng],
        { stdio: "ignore" },
      );
      if (res.status === 0 && existsSync(outPng)) {
        return readFileSync(outPng);
      }
    }

    return null;
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
}

export function generateDefaultPng(size = 512) {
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

export function discoverIconPath(cwd, staticDir) {
  const roots = staticDir ? [cwd, staticDir] : [cwd];
  for (const candidate of ICON_CANDIDATES) {
    for (const root of roots) {
      const fullPath = path.join(root, candidate);
      if (existsSync(fullPath)) {
        return fullPath;
      }
    }
  }
  return undefined;
}

function buildIcnsFromPng(pngBuffer, pngFilePath, iconsDir, icnsPath) {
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
        ["-z", String(px), String(px), pngFilePath, "--out", path.join(iconsetDir, `icon_${label}.png`)],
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
      if (iconutilRes.status === 0 && existsSync(icnsPath)) {
        return;
      }
    }
  }
  writeFileSync(icnsPath, pngToIcnsBuffer(pngBuffer));
}

function prepareFromPngBuffer(pngBuffer, iconsDir) {
  const dims = readPngDimensions(pngBuffer);
  const normalizedPng =
    Math.max(dims.width, dims.height) < 256 || dims.width !== dims.height
      ? resizePngBuffer(pngBuffer, Math.max(256, Math.min(512, Math.max(dims.width, dims.height))))
      : pngBuffer;
  const linuxPngPath = path.join(iconsDir, "icon-512.png");
  writeFileSync(linuxPngPath, normalizedPng);

  const icoPath = path.join(iconsDir, "icon.ico");
  writeFileSync(icoPath, pngToIcoBuffer(normalizedPng));

  const icnsPath = path.join(iconsDir, "icon.icns");
  buildIcnsFromPng(normalizedPng, linuxPngPath, iconsDir, icnsPath);

  return {
    linux: linuxPngPath,
    macos: icnsPath,
    png: linuxPngPath,
    windows: icoPath,
  };
}

export function preparePlatformIcons({
  iconExplicit = false,
  iconPath,
  workDir,
}) {
  const iconsDir = path.join(workDir, ".icons");
  mkdirSync(iconsDir, { recursive: true });

  if (!iconPath) {
    return prepareFromPngBuffer(generateDefaultPng(512), iconsDir);
  }
  if (!existsSync(iconPath)) {
    throw new Error(`Icon file not found: ${iconPath}`);
  }

  const ext = path.extname(iconPath).toLowerCase();

  if (ext === ".ico") {
    const fallback = prepareFromPngBuffer(generateDefaultPng(512), iconsDir);
    return { ...fallback, windows: iconPath };
  }
  if (ext === ".icns") {
    const fallback = prepareFromPngBuffer(generateDefaultPng(512), iconsDir);
    return { ...fallback, macos: iconPath };
  }
  if (ext === ".svg") {
    const rasterized = rasterizeSvgToPng(iconPath, 512);
    if (rasterized) {
      const converted = prepareFromPngBuffer(rasterized, iconsDir);
      return { ...converted, linux: iconPath };
    }
    if (!iconExplicit) {
      const fallback = prepareFromPngBuffer(generateDefaultPng(512), iconsDir);
      return { ...fallback, linux: iconPath };
    }
    return { linux: iconPath, svgRasterizeFailed: true };
  }
  if (ext !== ".png") {
    throw new Error(
      `Unsupported icon format "${ext}". Use .png, .ico, .icns, or .svg.`,
    );
  }

  return prepareFromPngBuffer(readFileSync(iconPath), iconsDir);
}