# RGBE .hdr -> KTX2 half-float RGBA, Zstd. three.js KTX2Loader reads this without a
# Basis transcoder. toktx 4.4 cannot encode Blender EXR / UASTC HDR (its EXR reader
# rejects the files, and UASTC in that build is 8-bit), so this is the HDR path that
# actually round-trips the sun range.
import sys, struct
import numpy as np
import zstandard

# Vulkan VK_FORMAT_R16G16B16A16_SFLOAT
VK_RGBA16F = 97
ID = bytes([0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A])


def read_rgbe(path):
    with open(path, 'rb') as f:
        magic = f.readline()
        if not magic.startswith(b'#'):
            raise SystemExit('not an RGBE header: ' + path)
        while True:
            line = f.readline()
            if line.strip() == b'':
                break
        res = f.readline().decode('ascii', 'replace').split()
        # "-Y height +X width"
        height, width = int(res[1]), int(res[3])
        img = np.zeros((height, width, 3), np.float32)
        for y in range(height):
            rgbe = _scanline(f, width)
            exp = rgbe[:, 3].astype(np.int32) - 128
            scale = np.ldexp(np.float32(1.0), exp) / np.float32(255.0)
            img[y, :, :] = rgbe[:, :3] * scale[:, None]
    # Radiance stores the first scanline as the top. Flip so glTF/Blender V=0 is the bottom.
    return np.flipud(img)


def _scanline(f, width):
    b = f.read(4)
    if len(b) < 4:
        raise SystemExit('truncated RGBE')
    if b[0] == 2 and b[1] == 2 and ((b[2] << 8) | b[3]) == width:
        out = np.zeros((width, 4), np.uint8)
        for ch in range(4):
            x = 0
            while x < width:
                code = f.read(1)[0]
                if code > 128:
                    n = code - 128
                    out[x:x + n, ch] = f.read(1)[0]
                    x += n
                else:
                    out[x:x + code, ch] = np.frombuffer(f.read(code), np.uint8)
                    x += code
        return out
    rest = f.read((width - 1) * 4)
    return np.frombuffer(b + rest, np.uint8).reshape(width, 4)


def dfd_rgba16f():
    # BASIC DFD, four FLOAT samples, BT.709 + linear. three.js uses primaries + transfer.
    samples = []
    for i, ch in enumerate((0, 1, 2, 15)):
        samples.append(struct.pack('<HBB4Bii', i * 16, 15, 0x40 | ch, 0, 0, 0, 0, 0, 1))
    # vendor, type, version, blockSize, model, primaries, transfer, flags, texel 4, bytesPlane 8
    block = struct.pack('<HHHHBBBB4B8B',
                        0, 0, 2, 24 + 16 * 4,
                        1, 1, 1, 0,
                        0, 0, 0, 0,
                        8, 0, 0, 0, 0, 0, 0, 0)
    body = block + b''.join(samples)
    return struct.pack('<I', 4 + len(body)) + body


def write_ktx2(path, rgb):
    h, w, _ = rgb.shape
    rgba = np.ones((h, w, 4), np.float32)
    rgba[:, :, :3] = np.nan_to_num(rgb, nan=0.0, posinf=65000.0, neginf=0.0)
    raw = np.ascontiguousarray(rgba.astype(np.float16)).tobytes()
    comp = zstandard.ZstdCompressor(level=10).compress(raw)
    dfd = dfd_rgba16f()
    # identifier + 68 byte header + 24 byte level index + dfd, then 8-byte align, then payload
    header_and_index = 12 + 68 + 24
    dfd_off = header_and_index
    after_dfd = dfd_off + len(dfd)
    level_off = (after_dfd + 7) & ~7
    pad = level_off - after_dfd
    out = bytearray()
    out += ID
    out += struct.pack('<9I', VK_RGBA16F, 2, w, h, 0, 0, 1, 1, 2)  # zstd = 2
    out += struct.pack('<2I', dfd_off, len(dfd))
    out += struct.pack('<2I', 0, 0)  # kvd
    out += struct.pack('<QQ', 0, 0)  # sgd
    out += struct.pack('<QQQ', level_off, len(comp), len(raw))
    out += dfd
    out += b'\x00' * pad
    out += comp
    with open(path, 'wb') as f:
        f.write(out)


def main():
    if len(sys.argv) != 3:
        raise SystemExit('usage: hdr_to_ktx2.py in.hdr out.ktx2')
    rgb = read_rgbe(sys.argv[1])
    write_ktx2(sys.argv[2], rgb)
    print('KTX2', sys.argv[2], rgb.shape[1], rgb.shape[0], 'max', float(rgb.max()))


if __name__ == '__main__':
    main()
